import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';

/**
 * Looks at very many files, some hundred at a time, in threads of its own. Asked for one by one, the files of a very large
 * project take most of the time on the way there and back, and keep the editor from everything else meanwhile (#303).
 *
 * This is only a faster way to ask the same of the disk, and knows nothing of what is right. For whatever it could not do,
 * be it one file or all of them because no thread could be started, it gives undefined, and the caller does it itself: that
 * waits for a file which another program holds, and says what is wrong with one that cannot be read.
 *
 * `askOfMany` asks one thing of files that are known. `Taking` is for a project that is opened (#357): it lists folders and
 * reads what is in them in one go, a part at a time, and later says whether all of that is still as it was read.
 */

/** From so many files on it is worth it. */
export const MANY = 4000;
/** More threads than this wait for each other in the system. One processor is left for the editor. */
const THREADS = Math.max(1, Math.min(availableParallelism() < 8 ? 3 : 4, availableParallelism() - 1));
/** Files in one question. */
const PART = 400;
/** Threads that have nothing to do end after this time. */
const IDLE_MS = 2000;

/** What there is in a folder. `other`: neither a file nor a folder, such as a link. */
export type Entry = [name: string, kind: 'folder' | 'other'];
/** What tells one state of a file from another, and when it last changed. */
export interface Look { look: string; changedMs: number }
interface Asks {
  /** `look` is of the folder, from before it was listed. */
  list: Look & { held: Entry[] };
  look: Look;
  /** Whether a folder can be written. */
  writable: true;
  /** Looked at first, and then read. */
  read: Look & { text: string };
}

/** Runs in the thread. A text and not a function, as a function may refer to what a build or a test put beside it. */
const CODE = `
const fs = require('node:fs');
const { parentPort } = require('node:worker_threads');
let room = Buffer.allocUnsafeSlow(65536);
const seen = (s) => {
  return { look: s.dev + ' ' + s.ino + ' ' + s.size + ' ' + s.mtimeNs + ' ' + s.ctimeNs, changedMs: Number(s.ctimeMs) };
};
const can = {
  list: (folder) => ({ ...seen(fs.statSync(folder, { bigint: true })), held: fs.readdirSync(folder, { withFileTypes: true }).map((e) => [e.name, e.isDirectory() ? 'folder' : 'other']) }),
  look: (file) => seen(fs.statSync(file, { bigint: true })),
  writable: (folder) => { fs.accessSync(folder, fs.constants.W_OK); return true; },
  // Looked at and read as one open file: that takes the fewest calls, and what was seen is of the very file that is read.
  read: (file) => {
    const open = fs.openSync(file, 'r');
    try {
      const s = fs.fstatSync(open, { bigint: true });
      if (Number(s.size) >= room.length) room = Buffer.allocUnsafeSlow(Number(s.size) * 2);
      const size = fs.readSync(open, room, 0, room.length, 0);
      // Not all of it, or more than there was a moment ago: the caller reads it by itself.
      return size === Number(s.size) ? { ...seen(s), text: room.toString('utf8', 0, size) } : undefined;
    } finally {
      fs.closeSync(open);
    }
  },
};
const path = require('node:path');
const { isAscii } = require('node:buffer');
// How the parts stood when they were read, until they are looked at again.
const taken = new Map();
let slab = Buffer.allocUnsafeSlow(1 << 20);
const listed = (folder) => fs.readdirSync(folder, { withFileTypes: true }).map((e) => (e.isFile() ? 'f' : e.isDirectory() ? 'd' : 'o') + e.name);
const asOne = (all) => all.slice().sort().join('/');
// The same question as "early" in jsonFiles.ts asks of a file.
const laidOut = (text) => {
  try {
    const value = JSON.parse(text);
    const plain = text.includes('\\r\\n') ? text.replace(/\\r\\n/g, '\\n') : text;
    return plain.startsWith('{\\n  "sum": ') || JSON.stringify(value, null, 2) + '\\n' === plain;
  } catch { return false; }
};
can.take = ({ id, root, folders, files, reads, copies, before, tells }) => {
  const at = (name) => root + (path.sep === '/' ? name : name.replaceAll('/', path.sep));
  const wanted = new RegExp(reads);
  const [names, looks, settled, like, from, sizes, held, others, stands] = [[], [], [], [], [], [], [], [], []];
  const places = new Map();
  let end = 0;
  const read = (name) => {
    let open;
    try { open = fs.openSync(at(name), 'r'); } catch { return false; }
    try {
      const s = fs.fstatSync(open, { bigint: true });
      const size = Number(s.size);
      if (end + size >= slab.length) { const more = Buffer.allocUnsafeSlow((end + size + 1) * 2); slab.copy(more, 0, 0, end); slab = more; }
      // Not all of it, or more than there was a moment ago: the caller reads it by itself.
      if (fs.readSync(open, slab, end, size + 1, 0) !== size) return false;
      const { look, changedMs } = seen(s);
      const twin = name.startsWith(copies) ? places.get(name.slice(copies.length)) : undefined;
      const same = twin !== undefined && sizes[twin] === size && slab.compare(slab, from[twin], from[twin] + size, end, end + size) === 0;
      places.set(name, names.length);
      names.push(name); looks.push(look); settled.push(changedMs < before ? look : '');
      like.push(same ? twin : -1); from.push(same ? from[twin] : end); sizes.push(size);
      if (!same) end += size;
      return true;
    } catch { return false; } finally { fs.closeSync(open); }
  };
  for (const folder of folders) {
    let all;
    let look;
    try {
      if (tells) { const s = fs.statSync(at(folder), { bigint: true }); const now = seen(s); if (String(s.dev) === tells && now.changedMs < before) look = now.look; }
      all = listed(at(folder));
    } catch { others.push([folder, undefined]); continue; }
    held.push(look ? { folder, look } : { folder, all: asOne(all) });
    stands.push([folder, look]);
    const more = [];
    for (const e of all) { const name = e.slice(1); if (e[0] !== 'f' || !wanted.test(name) || !read(folder + '/' + name)) more.push([name, e[0] === 'd' ? 'folder' : 'other']); }
    if (more.length) others.push([folder, more]);
  }
  const nested = names.length;
  files.forEach(read);
  taken.set(id, { at, held, names, looks });
  // Nearly always so, and then one text is all that has to be handed over.
  const ascii = isAscii(slab.subarray(0, end));
  const texts = [];
  names.forEach((_, i) => { if (like[i] < 0) texts.push(slab.toString(ascii ? 'latin1' : 'utf8', from[i], from[i] + sizes[i])); });
  return { names: names.join('\\n'), looks: settled.join('\\n'), nested, like, laid: texts.map(laidOut), others, stands, texts: ascii ? { all: texts.join(','), sizes: texts.map((x) => x.length) } : texts };
};
can.again = (id) => {
  const { at, held, names, looks } = taken.get(id);
  taken.delete(id);
  return held.every(({ folder, look, all }) => (look ? seen(fs.statSync(at(folder), { bigint: true })).look === look : asOne(listed(at(folder))) === all)) && names.every((name, i) => seen(fs.statSync(at(name), { bigint: true })).look === looks[i]);
};
parentPort.on('message', ({ what, files }) => {
  if (what === 'forget') { for (const id of files) taken.delete(id); return; }
  parentPort.postMessage(files.map((file) => { try { return can[what](file); } catch { return undefined; } }));
});`;

class Thread {
  /** With little room for what is thrown away at once. Otherwise all of them together take a hundred megabytes more, and no less time. */
  private readonly worker = new Worker(CODE, { eval: true, execArgv: [], resourceLimits: { maxYoungGenerationSizeMb: 8 } });
  private readonly waiting: ((answer: unknown[] | undefined) => void)[] = [];
  gone = false;

  constructor() {
    const end = () => { this.gone = true; for (const done of this.waiting.splice(0)) done(undefined); };
    this.worker.on('error', end).on('exit', end);
    // An answer that cannot be taken in never comes. Those after it would be taken for the answers to other questions.
    this.worker.on('messageerror', () => { end(); this.end(); });
    // It answers in the order in which it is asked.
    this.worker.on('message', (answer: unknown[]) => { this.waiting.shift()?.(answer); if (!this.waiting.length) this.worker.unref(); });
    this.worker.unref();
  }

  /** Without an answer. */
  tell(what: string, files: unknown[]): void { if (!this.gone) this.worker.postMessage({ what, files }); }

  ask(what: string, files: unknown[]): Promise<unknown[] | undefined> {
    if (this.gone) return Promise.resolve(undefined);
    // Nobody waits for the answer to a question that could not be put. Otherwise the answer to the next one would be taken for it, and the last would wait for ever.
    try { this.worker.postMessage({ what, files }); } catch { return Promise.resolve(undefined); }
    return new Promise((done) => {
      this.waiting.push(done);
      // A program does not end while somebody waits for an answer.
      this.worker.ref();
    });
  }

  end(): void { void this.worker.terminate(); }
}

let threads: Thread[] = [];
let users = 0;
let idle: ReturnType<typeof setTimeout> | undefined;

/** Has the threads there, with those there are when no more can be started, or none. */
function enter(): Thread[] {
  clearTimeout(idle);
  users += 1;
  threads = threads.filter((t) => !t.gone);
  try { while (threads.length < THREADS) threads.push(new Thread()); } catch { /* With those there are. */ }
  return threads;
}
function leave(): void {
  users -= 1;
  if (!users) (idle = setTimeout(() => { for (const t of threads.splice(0)) t.end(); }, IDLE_MS)).unref();
}

/**
 * Asks the same of all these files. `take` gets the answer for each, or undefined where there is none, in no order that means anything.
 * `asked` is from before the disk was asked. What `take` throws ends it, and what is under way is waited for. With
 * `meanwhile` all is asked at once, and that is done while the threads are at it.
 */
export async function askOfMany<K extends keyof Asks>(what: K, files: string[], pathOf: (file: string) => string, take: (file: string, answer: Asks[K] | undefined, asked: number) => void, meanwhile?: () => void): Promise<void> {
  const threads = enter();
  try {
    let next = 0;
    let failed: { e: unknown } | undefined;
    const go = async (thread: Thread | undefined) => {
      while (next < files.length && !failed) {
        const part = files.slice(next, next += PART);
        const asked = Date.now();
        const answers = (await thread?.ask(what, part.map(pathOf))) as (Asks[K] | undefined)[] | undefined;
        try {
          if (!failed) part.forEach((file, i) => take(file, answers?.[i], asked));
        } catch (e) {
          failed = { e };
        }
      }
    };
    // Two questions for each, so that none waits for the next one.
    const questions = Math.min(Math.ceil(files.length / PART), meanwhile ? Infinity : 2 * threads.length);
    const all = threads.length ? Array.from({ length: questions }, (_, i) => go(threads[i % threads.length])) : [go(undefined)];
    if (threads.length) meanwhile?.();
    await Promise.all(all);
    if (failed) throw (failed as { e: unknown }).e;
  } finally {
    leave();
  }
}

/** Folders of which all is wanted, and files. */
export interface Part { folders: string[]; files: string[] }
/** A file that was read. `look` is empty when it had changed a moment before. */
export interface Taken {
  name: string; look: string; text: string;
  /** What it holds, when it is laid out as the workbench does it or sealed. */
  value?: unknown;
  /** The file of which this one is a copy, down to the last character. */
  like?: string;
}
/** The folders that were listed, each with how it stood before that. Undefined for one on a disk that does not tell, or that had changed a moment before. */
export type Stands = [folder: string, look: string | undefined][];
/** What was in a folder and not read. Undefined when it could not be listed. */
export type Others = [folder: string, held: Entry[] | undefined][];
interface Answer { names: string; looks: string; nested: number; like: number[]; laid: boolean[]; others: Others; stands: Stands; texts: string[] | { all: string; sizes: number[] } }
export interface TakingOptions {
  /** From the data folder on, all names are put behind this. */
  root: string;
  /** Files with such a name are read in the folders. */
  reads: RegExp;
  /** A file behind this is compared with the one of the rest of its name, when that is in the same part before it. */
  copies: string;
  settledMs: number;
  /** The disk whose folders have another time as soon as anything comes, goes or is replaced in them. On any other they are listed again. */
  tells?: string;
  /** The first `nested` files are of the folders. */
  got(files: Taken[], nested: number, others: Others, stands: Stands): void;
}

let parts = 0;

/** Reads parts while more are found. Each thread keeps how its files stood, so that it can be asked later whether all of it is still so. */
export class Taking {
  private readonly threads = enter();
  private readonly waiting: Part[] = [];
  private readonly mine = new Map<Thread, { busy: number; ids: number[] }>();
  private readonly running = new Set<Promise<void>>();
  private failed: { e: unknown } | undefined;
  /** Some part was not read. */
  private lost = !this.threads.length;

  constructor(private readonly options: TakingOptions) {
    for (const t of this.threads) this.mine.set(t, { busy: 0, ids: [] });
  }

  add(more: Part[]): void { this.waiting.push(...more); this.go(); }

  private go(): void {
    // Two questions for each, so that none waits for the next one.
    for (const busy of [0, 1]) for (const [thread, own] of this.mine) {
      if (own.busy !== busy || !this.waiting.length || this.lost || this.failed) continue;
      own.busy += 1;
      const one: Promise<void> = this.take(thread, own.ids, this.waiting.shift()!).catch((e: unknown) => { this.failed ??= { e }; }).then(() => { own.busy -= 1; this.running.delete(one); this.go(); });
      this.running.add(one);
    }
  }

  private async take(thread: Thread, ids: number[], part: Part): Promise<void> {
    const { root, reads, copies, settledMs, tells, got } = this.options;
    const id = ++parts;
    ids.push(id);
    const answer = (await thread.ask('take', [{ id, root, reads: reads.source, copies, before: Date.now() - settledMs, tells, ...part }]))?.[0] as Answer | undefined;
    if (!answer) this.lost = true;
    if (!answer || this.failed) return;
    const { laid, like, others, stands } = answer;
    let texts: string[];
    let values: unknown[];
    if (Array.isArray(answer.texts)) texts = answer.texts;
    else { const { all, sizes } = answer.texts; let at = 0; texts = sizes.map((size) => { const text = all.slice(at, at + size); at += size + 1; return text; }); }
    // Each of them was parsed in the thread. As one text it takes less time.
    if (!Array.isArray(answer.texts) && laid.every(Boolean)) values = JSON.parse(`[${answer.texts.all}]`) as unknown[];
    else values = texts.map((x, i) => (laid[i] ? JSON.parse(x) as unknown : undefined));
    const looks = answer.looks.split('\n');
    const files: Taken[] = [];
    let k = 0;
    (answer.names ? answer.names.split('\n') : []).forEach((name, i) => {
      const first = like[i] < 0 ? undefined : files[like[i]];
      files.push(first ? { name, look: looks[i], text: first.text, value: first.value, like: first.name } : { name, look: looks[i], text: texts[k], value: values[k++] });
    });
    got(files, answer.nested, others, stands);
  }

  /** Waits for all parts. False when one could not be read, for whatever reason. Throws what `got` threw. */
  async end(): Promise<boolean> {
    while (this.running.size) await Promise.all(this.running);
    leave();
    if (this.failed || this.lost) this.forget();
    if (this.failed) throw this.failed.e;
    return !this.lost;
  }

  /** Whether everything is still as it was read, asked after the last of it was read. Only once. */
  async again(): Promise<boolean> {
    enter();
    try {
      const all = await Promise.all([...this.mine].map(([thread, { ids }]) => (ids.length ? thread.ask('again', ids.splice(0)) : [true])));
      return all.every((x) => !!x?.every(Boolean));
    } finally {
      leave();
    }
  }

  forget(): void { for (const [thread, { ids }] of this.mine) if (ids.length) thread.tell('forget', ids.splice(0)); }
}
