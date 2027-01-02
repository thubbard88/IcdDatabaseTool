import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { compareFiles, isOfAnother, MANIFEST, pathsOf, readManifest, type About, type BlockFiles, type Comparison, type Manifest } from '../core/blocks/generate/files';
import { CASES_FOLDER } from '../core/blocks/generate/harness';
import { GENERATED, ONLY_GENERATED } from '../core/blocks/sources';
import type { Project } from '../core/model/types';
import { patiently } from './patiently';

/**
 * The folder of generated files on disk, for `blocks generate` and for the editor alike (#435, #436), so that both compare and
 * write the same way.
 */

/** What is wrong with the folder, for the person. `invalid`: what is in it cannot be used. */
export class FolderRefusal extends Error {
  constructor(readonly kind: 'usage' | 'invalid', message: string) { super(message); }
}

/** What icd.source says of a working copy. No time, no person and no path: the same design gives the same bytes. */
export const workingSource = (p: Project): string => `working copy on baseline ${p.baseline || 'none'}`;

/** Where a path really leads: links are followed as far as it exists. */
export async function realPlace(at: string): Promise<string> {
  try {
    return await fs.realpath(at);
  } catch (e) {
    const up = path.dirname(at);
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || up === at) throw e;
    // A link to a place that is not there yet leads there all the same: it can be made at any moment.
    const to = await fs.readlink(at).catch(() => undefined);
    if (to !== undefined) return realPlace(path.resolve(await realPlace(up), to));
    return path.join(await realPlace(up), path.basename(at));
  }
}
export const within = (folder: string, at: string) => { const way = path.relative(folder, at); return way !== '..' && !way.startsWith(`..${path.sep}`) && !path.isAbsolute(way); };

const exists = (at: string) => fs.lstat(at).then(() => true, () => false);

/** The Git repository that holds the project folder, and without Git the project folder itself. A real path. */
export async function rootOfFiles(projectFolder: string): Promise<{ root: string; git: boolean }> {
  const project = await realPlace(path.resolve(projectFolder));
  for (let at = project; ; at = path.dirname(at)) {
    // A folder, or the file of a worktree or a submodule.
    if (await exists(path.join(at, '.git'))) return { root: at, git: true };
    if (path.dirname(at) === at) return { root: project, git: false };
  }
}

/** Whether a real place is a folder of Git or lies in one. */
export const inGit = (real: string): boolean => real.split(path.sep).some((part) => part.toLowerCase() === '.git');

/**
 * Where a setting of the project leads, or why it is not used. It need not be there. `real`: after the links.
 *
 * THE ONE PLACE that decides which folders the two settings of the blocks may lead into (#436): the Git repository that holds
 * the project folder, and without Git the project folder itself. Also a folder that the person has opened in the editor:
 * `open` lists those, and the host gives none in a workspace that is not trusted. Absent: the command line, which has none.
 */
export async function settingPlace(projectFolder: string, setting: string, open?: readonly string[]): Promise<{ at: string; real: string } | { why: string }> {
  const { root, git } = await rootOfFiles(projectFolder);
  const physical = path.resolve(await realPlace(path.resolve(projectFolder)), setting);
  const real = await realPlace(physical);
  const opened = await Promise.all((open ?? []).map((folder) => realPlace(path.resolve(folder))));
  if (![root, ...opened].some((folder) => within(folder, real))) {
    const outside = git ? 'leads outside the Git repository that holds the project folder' : 'leads outside the project folder, which is in no Git repository';
    return { why: `${setting} ${outside}${open ? ', and outside the folders open in this window. Open the folder of the code in this window, or keep it in that repository' : ''}. Nothing there is read or written.` };
  }
  if (inGit(real)) return { why: `${setting} leads into the folder of Git. Nothing there is read or written.` };
  // The path as the person knows it, where it is the same place: a file that is open already is then found.
  const known = path.resolve(projectFolder, setting);
  return { at: await realPlace(known) === real ? known : physical, real };
}

/**
 * Why generated files are never written to this place, however it was named. One rule for `--out` and for the setting. Both
 * are real paths. Without cases, as two systems do not tell them apart.
 */
export function refusedPlace(projectFolder: string, place: string): string | undefined {
  const [project, at] = [projectFolder.toLowerCase(), place.toLowerCase()];
  if (project === at) return 'it is the project folder itself, which holds the data';
  if (within(at, project)) return 'it holds the project folder, and the data in it';
  if (at.split(path.sep).includes('.git')) return 'it is in the folder of Git';
  if (within(project, at) && path.relative(project, at).split(path.sep)[0] !== GENERATED) return ONLY_GENERATED;
  return undefined;
}

/** Files that a file manager makes by itself, and what an interrupted run left: they are nobody's files. */
const OF_NOBODY = /^(\.DS_Store|Thumbs\.db|desktop\.ini)$|\.icd-part$/;
/** The names that apply() gives its new texts and copies. A run that was killed leaves them behind. */
const OUR_PART = /^\.[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-\d+\.icd-part$/;
/**
 * What to say of them. They are named and not removed: a second run could be writing them now, and after a run that could
 * not put a file back, one of them holds its old text. So the person looks before they go.
 */
export const leftLine = (left: readonly string[]): string[] => (left.length ? [`Another run is writing now, or one was stopped and left these files in the folder: ${left.join(', ')}. One can hold the old text of a file that you changed. Look at them, and when no run is at work, remove them.`] : []);
const gone = (e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return undefined; throw e; };

/**
 * A folder of generated files. Paths are below it, with "/". Nothing outside it is read or written, also not through a link
 * inside it. The folder itself can be a link. `projects` are data folders: see refusedPlace.
 */
export class GeneratedFolder {
  /**
   * `root`: where the folder really is, when the caller has judged that place already. Else it is what the first check finds.
   * From then on only this place is read and written, so a link that is changed afterwards leads nowhere else.
   */
  constructor(private readonly folder: string, private readonly projects: string[], private readonly choose = 'with --out', private root?: string) {}

  private at(name: string): string { return path.join(this.root ?? this.folder, ...name.split('/')); }
  private refuse(text: string): FolderRefusal { return new FolderRefusal('usage', text); }

  /** Refuses a place inside a data folder, a link that leads out, and a folder or a file where the other is needed. */
  async check(names: readonly string[]): Promise<void> {
    const root = await realPlace(path.resolve(this.folder)).catch(() => { throw this.refuse(`${this.folder} cannot be used as a folder. Choose another place ${this.choose}.`); });
    this.root ??= root;
    if (root !== this.root) throw this.refuse(this.moved());
    if ((await fs.stat(root).catch(gone))?.isFile()) throw this.refuse(`${this.folder} is a file. Name a folder ${this.choose}.`);
    const held = await Promise.all(this.projects.map((p) => realPlace(path.resolve(p))));
    for (const name of ['', ...names]) {
      const parts = name.split('/').filter(Boolean);
      // A name of a block never leads out, and this holds also if one ever did.
      if (parts.includes('..') || parts.includes('.')) throw this.refuse(`${name} is not a name of a generated file.`);
      let at = root;
      for (const [i, part] of parts.entries()) {
        at = path.join(at, part);
        const found = await fs.lstat(at).catch(gone);
        if (!found) break;
        const last = i === parts.length - 1;
        if (found.isSymbolicLink()) {
          const to = await fs.realpath(at).catch(gone);
          if (to === undefined || !within(root, to) || last) throw this.refuse(`${this.at(parts.slice(0, i + 1).join('/'))} is a link${to !== undefined && within(root, to) ? '' : ' that leads out of the folder'}. It is not followed. Remove it.`);
          at = to;
        } else if (last ? found.isDirectory() : !found.isDirectory()) throw this.refuse(`${this.at(parts.slice(0, i + 1).join('/'))} is a ${found.isDirectory() ? 'folder' : 'file'}, where a ${found.isDirectory() ? 'file' : 'folder'} is to be written.`);
      }
      const end = path.join(root, ...parts);
      const why = held.map((p) => refusedPlace(p, end)).find(Boolean);
      if (why) throw this.refuse(`Nothing is written to ${name ? this.at(name) : this.folder}: ${why}. Choose another place ${this.choose}.`);
    }
  }

  private moved(): string { return `${this.folder} leads to another place than a moment ago. Look at it, and try again.`; }

  /** Once more, right before a file is changed: whether its folder is still in this place, with the links as they are now. */
  private async still(name: string): Promise<void> {
    const [root, folder] = [await realPlace(this.at('')), await realPlace(path.dirname(this.at(name)))];
    if (root !== this.root || !within(root, folder)) throw new Error(this.moved());
  }

  /** The text of each of these files that is there. */
  async read(names: readonly string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    for (const name of names) {
      const text = await patiently(() => fs.readFile(this.at(name), 'utf8')).catch((e: NodeJS.ErrnoException) => (e.code === 'ENOTDIR' ? undefined : gone(e)));
      if (text !== undefined) found.set(name, text);
    }
    return found;
  }

  /** All headers below this folder, by their path from the folder itself. A link is not followed. */
  async headers(below: string): Promise<string[]> {
    const found: string[] = [];
    const left = (await fs.lstat(this.at(below)).catch(gone))?.isDirectory() ? [below] : [];
    for (let at = left.pop(); at !== undefined; at = left.pop()) {
      for (const x of (await fs.readdir(this.at(at), { withFileTypes: true }).catch(gone)) ?? []) {
        if (x.isDirectory()) left.push(`${at}/${x.name}`);
        else if (x.isFile() && x.name.endsWith('.hpp')) found.push(`${at}/${x.name}`);
      }
    }
    return found.sort();
  }

  /** Whether there is anything in the folder that somebody put there. */
  async holdsFiles(): Promise<boolean> {
    return ((await fs.readdir(this.at('')).catch(gone)) ?? []).some((name) => !OF_NOBODY.test(name));
  }

  /** What a stopped run left in the folder, by name. */
  async leftParts(): Promise<string[]> {
    return ((await fs.readdir(this.at('')).catch(gone)) ?? []).filter((name) => OUR_PART.test(name)).sort();
  }

  /** Of these files that are there, those whose name on the disk differs in case: by the given name, the one on the disk. */
  async spelled(names: readonly string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    const root = await realPlace(path.resolve(this.at('')));
    for (const name of names) {
      const way = path.relative(root, await realPlace(this.at(name))).split(path.sep).join('/');
      if (way !== name && way.toLowerCase() === name.toLowerCase()) found.set(name, way);
    }
    return found;
  }

  private async move(part: string, name: string): Promise<void> {
    await this.still(name);
    await fs.mkdir(path.dirname(this.at(name)), { recursive: true });
    await patiently(() => fs.rename(part, this.at(name)));
  }

  private async take(name: string): Promise<void> {
    await this.still(name);
    await patiently(() => fs.rm(this.at(name), { force: true }));
    // The folders that it leaves empty go too, but never the folder itself.
    for (let up = path.posix.dirname(name); up !== '.'; up = path.posix.dirname(up)) {
      try { await fs.rmdir(this.at(up)); } catch { return; }
    }
  }

  /** What of these files may not be written, or the nearest folder of one that takes no new file. */
  private async closed(names: readonly string[]): Promise<string[]> {
    const no = new Set<string>();
    const may = async (at: string): Promise<boolean> => fs.access(at, fs.constants.W_OK).then(() => true, (e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') no.add(at); return e.code !== 'ENOENT'; });
    for (const name of names) {
      await may(this.at(name));
      for (let up = path.posix.dirname(name); !(await may(this.at(up))) && up !== '.';) up = path.posix.dirname(up);
    }
    return [...no];
  }

  /**
   * Takes away and writes, all or nothing. All new text, and a copy of each file that changes, is on the disk before the first
   * file is touched, so a full disk changes nothing. From then on files are only moved and removed, and when that fails, the
   * copies are moved back. `first` is written before the others, and stays only with them.
   */
  async apply(write: readonly { path: string; text: string }[], remove: readonly string[], first?: { path: string; text: string }): Promise<void> {
    const touched = [...new Set([...(first ? [first.path] : []), ...remove, ...write.map((f) => f.path)])];
    // The place is judged again: it can have been changed since it was compared.
    this.root ??= await realPlace(path.resolve(this.folder));
    for (const name of touched) await this.still(name);
    const closed = await this.closed(touched);
    if (closed.length) throw new Error(`Nothing was changed. These files or folders may not be written: ${closed.join(', ')}.`);

    // The first folder that is made here, so that a run that fails leaves none behind.
    const made = await fs.mkdir(this.at(''), { recursive: true });
    const run = randomUUID();
    const parts: string[] = [];
    const part = (): string => { const at = path.join(this.at(''), `.${run}-${parts.length}.icd-part`); parts.push(at); return at; };
    const copies = new Map<string, string>();
    const texts = new Map<{ path: string; text: string }, string>();
    const done = new Set<string>();
    const stuck: string[] = [];
    try {
      for (const name of touched) {
        const copy = part();
        if (await patiently(() => fs.copyFile(this.at(name), copy, fs.constants.COPYFILE_EXCL)).then(() => true, gone)) copies.set(name, copy);
      }
      for (const file of [...(first ? [first] : []), ...write]) {
        const at = part();
        await fs.writeFile(at, file.text, { flag: 'wx' });
        texts.set(file, at);
      }
      if (first) { done.add(first.path); await this.move(texts.get(first)!, first.path); }
      // Before the new ones: a block that was renamed only in case has the same file on some systems.
      for (const name of remove) { done.add(name); await this.take(name); }
      for (const file of write) { done.add(file.path); await this.move(texts.get(file)!, file.path); }
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      for (const name of [...done].reverse()) {
        const copy = copies.get(name);
        await (copy === undefined ? this.take(name) : this.move(copy, name)).catch(() => { stuck.push(copy === undefined ? this.at(name) : `${this.at(name)} (its old text is in ${copy})`); });
      }
      throw new Error(stuck.length ? `The run stopped in the middle. ${why} These files could not be put back: ${stuck.join(', ')}.` : `Nothing was changed. ${why}`);
    } finally {
      for (const at of parts) if (!stuck.some((x) => x.includes(at))) await patiently(() => fs.rm(at, { force: true })).catch(() => undefined);
      // Only folders that this run made, and only while they are empty. Windows can name the made one in its long form, \\?\.
      if (made !== undefined) for (let at = path.resolve(this.at('')); within(path.toNamespacedPath(path.resolve(made)), path.toNamespacedPath(at)); at = path.dirname(at)) if (!(await fs.rmdir(at).then(() => true, () => false))) break;
    }
  }
}

/** What generated.json in the folder says of the run before. Refused when it cannot be used, or is of another project. */
export async function lastRun(folder: GeneratedFolder, made: BlockFiles, name: string): Promise<Manifest | undefined> {
  await folder.check([MANIFEST]);
  const list = (await folder.read([MANIFEST])).get(MANIFEST);
  let last: Manifest | undefined;
  if (list !== undefined) {
    const read = readManifest(list);
    if ('why' in read) throw new FolderRefusal('invalid', `${MANIFEST} in ${name} cannot be used. ${read.why}`);
    last = read;
  }
  if (isOfAnother(made, last)) throw new FolderRefusal('usage', `${name} holds the generated files of another project: this one has none of their root blocks. Give each project a folder of its own. If they are old files of this project, remove them yourself.`);
  return last;
}

/** How the folder stands against what would be written, and what is on the disk now. Writes nothing. */
export async function compareFolder(folder: GeneratedFolder, made: BlockFiles, last: Manifest | undefined, about: About): Promise<Comparison & { disk: ReadonlyMap<string, string>; left: string[] }> {
  // All files of the team, also those that no list names: one side of a Git merge can have lost them from generated.json.
  const names = [...new Set([...pathsOf(made, last), ...await folder.headers(CASES_FOLDER.slice(0, -1))])];
  await folder.check(names);
  const disk = await folder.read(names);
  return { ...compareFiles(made, disk, last, about, await folder.spelled([...disk.keys()])), disk, left: await folder.leftParts() };
}

/** Brings the folder to what compareFolder found. The caller has refused foreign files already. */
export async function writeFolder(folder: GeneratedFolder, made: BlockFiles, last: Manifest | undefined, { differences, write, remove, manifest }: Comparison): Promise<void> {
  const listed = new Set(last?.files.map((f) => f.path));
  // A run that is stopped in the middle must know its new files as its own: they go into the list before they are written.
  const news = write.filter((f) => made.files.includes(f) && !listed.has(f.path));
  const first = news.length ? { path: MANIFEST, text: `${JSON.stringify({ ...JSON.parse(manifest.text), files: [...(last?.files ?? []), ...JSON.parse(manifest.text).files.filter((f: { path: string }) => !listed.has(f.path))] }, null, 2)}\n` } : undefined;
  const listChanged = differences.some((d) => d.path === MANIFEST);
  const all = [...write, ...(listChanged ? [manifest] : [])];
  if (all.length || remove.length) await folder.apply(all, remove, first);
}
