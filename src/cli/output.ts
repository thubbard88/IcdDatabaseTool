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
