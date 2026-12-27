import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { readProject } from '../storage/checked';
import { FORMAT } from '../storage/jsonFiles';
import { replaceFile } from '../storage/jsonRepository';
import type { Location } from '../storage/location';
import { opened, toSend } from '../core/stored/records';
import type { Stored } from '../storage/repository';
import { settledFolder } from '../storage/settledFolder';
import { GENERATOR } from '../core/baselines';

/**
 * How a folder was when it was last read or saved, in one file in the storage that the editor gives the extension. Reading
 * the tens of thousands of files of a large project takes seconds, and this a moment. So it is shown until the folder has
 * been read. It is only a picture: whatever is wrong with it, it is thrown away, and nothing is ever stored from it.
 */

interface Head { generator: string; format: number; folder: string; revision: string; sum: string }

export interface PicturesOptions {
  /** A folder that is read faster than this needs none. */
  slowMs?: number;
  /** How long after opening or a save it is written. */
  waitMs?: number;
  /** For all of them together. */
  mostBytes?: number;
  /** One that was not used for this long goes. */
  unusedMs?: number;
}

const sumOf = (text: string | Uint8Array) => createHash('sha256').update(text).digest('hex');
/** So many records become text at once. */
const SOME = 500;
/**
 * The same as `JSON.stringify`, in pieces. The text of a large project as a whole takes 80 MB, and stays in memory long
 * after it was written: with each save one more, up to some hundred megabytes.
 */
export function* asPieces(value: unknown): Generator<string> {
  if (Array.isArray(value) && value.length > SOME) {
    for (let i = 0; i < value.length; i += SOME) yield (i ? ',' : '[') + JSON.stringify(value.slice(i, i + SOME)).slice(1, -1);
    yield ']';
  } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    let before = '{';
    for (const [k, v] of Object.entries(value)) if (v !== undefined) { yield `${before}${JSON.stringify(k)}:`; before = ','; if (typeof v === 'object') yield* asPieces(v); else yield JSON.stringify(v); }
    yield before === '{' ? '{}' : '}';
  } else yield JSON.stringify(value);
}

const NAME = /^[0-9a-f]{16}\.json$/;

export class Pictures {
  private readonly o: Required<PicturesOptions>;
  /** Places that have one. */
  private readonly has = new Set<string>();
  private timer?: ReturnType<typeof setTimeout>;
  private waiting?: () => Promise<void>;
  private working: Promise<void> = Promise.resolve();

  constructor(private readonly dir: string, options: PicturesOptions = {}) {
    this.o = { slowMs: 1000, waitMs: 2000, mostBytes: 300_000_000, unusedMs: 30 * 86_400_000, ...options };
  }

  private file = (folder: string) => path.join(this.dir, `${createHash('sha256').update(folder).digest('hex').slice(0, 16)}.json`);

  /** The picture of a folder that can be shown until it has been read. */
  async find(at: Location): Promise<Stored | undefined> {
    if (at.kind !== 'folder') return undefined;
    const file = this.file(at.path);
    const text = await fs.readFile(file, 'utf8').catch(() => undefined);
    if (text === undefined) return undefined;
    try {
      const end = text.indexOf('\n');
      const head = JSON.parse(text.slice(0, end)) as Head;
      const body = text.slice(end + 1);
      if (head.generator !== GENERATOR || head.format !== FORMAT || head.sum !== sumOf(body)) throw new Error('Not one of this version, or damaged.');
      const folder = await settledFolder(at.path);
      if (!folder) return undefined;
      if (head.folder !== folder) throw new Error('Of another folder.');
      const project = opened(readProject(JSON.parse(body)));
      const now = new Date();
      await fs.utimes(file, now, now);
      this.has.add(at.path);
      return { project, revision: head.revision };
    } catch {
      await fs.rm(file, { force: true }).catch(() => {});
      return undefined;
    }
  }

  /** What a folder holds now. `tookMs`: how long it took to read, where it was read. Written later, and only the last of several. */
  keep(at: Location | undefined, { project, revision }: Stored, tookMs = 0): void {
    if (at?.kind !== 'folder' || (tookMs < this.o.slowMs && !this.has.has(at.path))) return;
    this.has.add(at.path);
    this.waiting = () => this.write(at.path, project, revision);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.o.waitMs);
    this.timer.unref?.();
  }

  /** Writes what is waiting to be. Without it the next opening is only slower, so nobody is told when that fails. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    const work = this.waiting;
    this.waiting = undefined;
    if (work) this.working = this.working.then(work).catch(() => {});
    return this.working;
  }

  private async write(at: string, project: Stored['project'], revision: string): Promise<void> {
    const file = this.file(at);
    const folder = await settledFolder(at);
    const body = Buffer.concat([...asPieces(toSend(project))].map((piece) => Buffer.from(piece)));
    const text = Buffer.concat([Buffer.from(`${JSON.stringify({ generator: GENERATOR, format: FORMAT, folder, revision, sum: sumOf(body) })}\n`), body]);
    if (!folder || text.length > this.o.mostBytes) return fs.rm(file, { force: true });
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    await replaceFile(file, text);
    await this.tidy();
  }

  /** Those not used for long go, and the ones used longest ago when all are too large together. */
  private async tidy(): Promise<void> {
    const names = await fs.readdir(this.dir);
    const all = (await Promise.all(names.map(async (name) => ({ name, ...(await fs.stat(path.join(this.dir, name)).then(({ size, mtimeMs }) => ({ size, mtimeMs }), () => ({ size: 0, mtimeMs: 0 }))) })))).sort((a, b) => b.mtimeMs - a.mtimeMs);
    let bytes = 0;
    for (const { name, size, mtimeMs } of all) {
      bytes += size;
      const old = Date.now() - mtimeMs > (NAME.test(name) ? this.o.unusedMs : 86_400_000);
      if (old || bytes > this.o.mostBytes) await fs.rm(path.join(this.dir, name), { force: true });
    }
  }
}
