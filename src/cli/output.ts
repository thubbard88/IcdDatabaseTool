import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { patiently } from '../storage/patiently';
import { EXIT, Refusal } from './result';

/** The only place in the command line tool that writes, and never into a data folder that was named to it. */

/** Where a path really leads: links are followed as far as it exists. */
async function real(at: string): Promise<string> {
  try {
    return await fs.realpath(at);
  } catch (e) {
    const up = path.dirname(at);
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || up === at) throw e;
    return path.join(await real(up), path.basename(at));
  }
}
const within = (folder: string, at: string) => { const way = path.relative(folder, at); return way !== '..' && !way.startsWith(`..${path.sep}`) && !path.isAbsolute(way); };

export class Output {
  constructor(private readonly folder: string, private readonly projects: string[], private readonly replace: boolean) {}

  /** Refuses before anything is made when the folder, or one below it, is out of bounds. */
  async check(below = '.'): Promise<void> { await this.place(below); }

  private async place(name: string): Promise<string> {
    const at = await real(path.resolve(this.folder, name));
    for (const p of this.projects) if (within(await real(path.resolve(p)), at)) throw new Refusal(EXIT.usage, `${path.join(this.folder, name)} is inside the data folder ${p}. The data folder is only read. Choose another place with --out.`);
    return at;
  }

  /** Says whether the file was there already with this content. Other content stays unless --replace was given. */
  async put(name: string, bytes: Uint8Array): Promise<'written' | 'unchanged'> {
    const at = await this.place(name);
    const had = await patiently(() => fs.readFile(at)).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return undefined; throw e; });
    if (had && !Buffer.compare(had, bytes)) return 'unchanged';
    if (had && !this.replace) throw new Error('There is already a file with this name and other content. It was not replaced. Choose another folder, or add --replace.');
    await fs.mkdir(path.dirname(at), { recursive: true });
    // Whole or not at all, so that a build never takes up half a file.
    const part = `${at}.icd-part`;
    try {
      await fs.writeFile(part, bytes);
      await patiently(() => fs.rename(part, at));
    } catch (e) {
      await patiently(() => fs.rm(part, { force: true }));
      throw e;
    }
    return 'written';
  }
}

/** Files that a file manager makes by itself, and what an interrupted run left: they are nobody's files. */
const OF_NOBODY = /^(\.DS_Store|Thumbs\.db|desktop\.ini)$|\.icd-part$/;
const gone = (e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return undefined; throw e; };

/**
 * A folder of generated files (`blocks generate`). Paths are below it, with "/". Nothing outside it is read or written, also
 * not through a link inside it. The folder itself can be a link.
 */
export class GeneratedFolder {
  constructor(private readonly folder: string, private readonly projects: string[]) {}

  private at(name: string): string { return path.join(this.folder, ...name.split('/')); }
  private refuse(text: string): Refusal { return new Refusal(EXIT.usage, text); }

  /** Refuses a place inside a data folder, a link that leads out, and a folder or a file where the other is needed. */
  async check(names: readonly string[]): Promise<void> {
    const root = await real(path.resolve(this.folder)).catch(() => { throw this.refuse(`${this.folder} cannot be used as a folder. Choose another place with --out.`); });
    if ((await fs.stat(root).catch(gone))?.isFile()) throw this.refuse(`${this.folder} is a file. Name a folder with --out.`);
    const held = await Promise.all(this.projects.map((p) => real(path.resolve(p))));
    for (const name of ['', ...names]) {
      const parts = name.split('/').filter(Boolean);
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
      if (held.some((p) => within(p, end))) throw this.refuse(`${name ? this.at(name) : this.folder} is inside the data folder. The data folder is only read. Choose another place with --out.`);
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

  /** All headers below this folder, by their path from the folder itself. A link is not followed. */
  async headers(below: string): Promise<string[]> {
    const found: string[] = [];
    const left = (await fs.lstat(this.at(below)).catch(gone))?.isDirectory() ? [below] : [];
    for (let at = left.pop(); at !== undefined; at = left.pop()) {
      for (const x of await fs.readdir(this.at(at), { withFileTypes: true })) {
        if (x.isDirectory()) left.push(`${at}/${x.name}`);
        else if (x.isFile() && x.name.endsWith('.hpp')) found.push(`${at}/${x.name}`);
      }
    }
    return found.sort();
  }

  /** Whether there is anything in the folder that somebody put there. */
  async holdsFiles(): Promise<boolean> {
    return ((await fs.readdir(this.folder).catch(gone)) ?? []).some((name) => !OF_NOBODY.test(name));
  }

  /** Of these files that are there, those whose name on the disk differs in case: by the given name, the one on the disk. */
  async spelled(names: readonly string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    const root = await real(path.resolve(this.folder));
    for (const name of names) {
      const way = path.relative(root, await real(this.at(name))).split(path.sep).join('/');
      if (way !== name && way.toLowerCase() === name.toLowerCase()) found.set(name, way);
    }
    return found;
  }

  private async move(part: string, name: string): Promise<void> {
    await fs.mkdir(path.dirname(this.at(name)), { recursive: true });
    await patiently(() => fs.rename(part, this.at(name)));
  }

  private async take(name: string): Promise<void> {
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
    const closed = await this.closed(touched);
    if (closed.length) throw new Error(`Nothing was changed. These files or folders may not be written: ${closed.join(', ')}.`);

    // The first folder that is made here, so that a run that fails leaves none behind.
    const made = await fs.mkdir(this.folder, { recursive: true });
    const run = randomUUID();
    const parts: string[] = [];
    const part = (): string => { const at = path.join(this.folder, `.${run}-${parts.length}.icd-part`); parts.push(at); return at; };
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
      // Only folders that this run made, and only while they are empty.
      if (made !== undefined) for (let at = path.resolve(this.folder); within(path.resolve(made), at); at = path.dirname(at)) if (!(await fs.rmdir(at).then(() => true, () => false))) break;
    }
  }
}
