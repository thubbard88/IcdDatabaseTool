import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { compareFiles, isOfAnother, MANIFEST, pathsOf, readManifest, type About, type BlockFiles, type Comparison, type Manifest } from '../core/blocks/generate/files';
import type { Project } from '../core/model/types';
import { dataNames } from './layout';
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
  const top = within(project, at) ? path.relative(project, at).split(path.sep)[0] : undefined;
  if (top !== undefined && (dataNames().has(top) || top.startsWith('.icd'))) return 'it is in the data folder, where the records of the design are';
  return undefined;
}

/** Files that a file manager makes by itself, and what an interrupted run left: they are nobody's files. */
const OF_NOBODY = /^(\.DS_Store|Thumbs\.db|desktop\.ini)$|\.icd-part$/;
const gone = (e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return undefined; throw e; };

/**
 * A folder of generated files. Paths are below it, with "/". Nothing outside it is read or written, also not through a link
 * inside it. The folder itself can be a link. `projects` are data folders: see refusedPlace.
 */
export class GeneratedFolder {
  constructor(private readonly folder: string, private readonly projects: string[], private readonly choose = 'with --out') {}

  private at(name: string): string { return path.join(this.folder, ...name.split('/')); }
  private refuse(text: string): FolderRefusal { return new FolderRefusal('usage', text); }

  /** Refuses a place inside a data folder, a link that leads out, and a folder or a file where the other is needed. */
  async check(names: readonly string[]): Promise<void> {
    const root = await realPlace(path.resolve(this.folder)).catch(() => { throw this.refuse(`${this.folder} cannot be used as a folder. Choose another place ${this.choose}.`); });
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

  /** The text of each of these files that is there. */
  async read(names: readonly string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    for (const name of names) {
      const text = await patiently(() => fs.readFile(this.at(name), 'utf8')).catch((e: NodeJS.ErrnoException) => (e.code === 'ENOTDIR' ? undefined : gone(e)));
      if (text !== undefined) found.set(name, text);
    }
    return found;
  }

  /** Whether there is anything in the folder that somebody put there. */
  async holdsFiles(): Promise<boolean> {
    return ((await fs.readdir(this.folder).catch(gone)) ?? []).some((name) => !OF_NOBODY.test(name));
  }

  private async put(name: string, text: string): Promise<void> {
    const at = this.at(name);
    await fs.mkdir(path.dirname(at), { recursive: true });
    const part = `${at}.${process.pid}.icd-part`;
    try {
      await fs.writeFile(part, text, { flag: 'wx' });
      await patiently(() => fs.rename(part, at));
    } catch (e) {
      await patiently(() => fs.rm(part, { force: true }));
      throw e;
    }
  }

  private async take(name: string): Promise<void> {
    await patiently(() => fs.rm(this.at(name), { force: true }));
    // The folders that it leaves empty go too, but never the folder itself.
    for (let up = path.posix.dirname(name); up !== '.'; up = path.posix.dirname(up)) {
      try { await fs.rmdir(this.at(up)); } catch { return; }
    }
  }

  /**
   * Takes away and writes, all or nothing: when one file cannot be done, what was done is undone. A file that may not be
   * written stops the run before it changes anything. `first` is written before the others, and stays only with them.
   */
  async apply(write: readonly { path: string; text: string }[], remove: readonly string[], first?: { path: string; text: string }): Promise<void> {
    const touched = [...new Set([...(first ? [first.path] : []), ...remove, ...write.map((f) => f.path)])];
    const held: string[] = [];
    for (const name of touched) await fs.access(this.at(name), fs.constants.W_OK).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') held.push(this.at(name)); });
    if (held.length) throw new Error(`Nothing was written. These files may not be written: ${held.join(', ')}.`);
    const before = await this.read(touched);
    const done: string[] = [];
    try {
      if (first) { done.push(first.path); await this.put(first.path, first.text); }
      // Before the new ones: a block that was renamed only in case has the same file on some systems.
      for (const name of remove) { done.push(name); await this.take(name); }
      for (const file of write) { done.push(file.path); await this.put(file.path, file.text); }
    } catch (e) {
      for (const name of done.reverse()) {
        const text = before.get(name);
        await (text === undefined ? this.take(name) : this.put(name, text)).catch(() => undefined);
      }
      throw new Error(`Nothing was changed. ${e instanceof Error ? e.message : String(e)}`);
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
  if (isOfAnother(made, last)) throw new FolderRefusal('usage', `${name} holds the generated files of another project. Give each project a folder of its own.`);
  return last;
}

/** How the folder stands against what would be written, and what is on the disk now. Writes nothing. */
export async function compareFolder(folder: GeneratedFolder, made: BlockFiles, last: Manifest | undefined, about: About): Promise<Comparison & { disk: ReadonlyMap<string, string> }> {
  await folder.check(pathsOf(made, last));
  const disk = await folder.read(pathsOf(made, last));
  return { ...compareFiles(made, disk, last, about), disk };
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
