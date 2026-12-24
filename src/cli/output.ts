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
