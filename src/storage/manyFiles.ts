import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';

/**
 * Looks at very many files, some hundred at a time, in threads of its own. Asked for one by one, the files of a very large
 * project take most of the time on the way there and back, and keep the editor from everything else meanwhile (#303).
 *
 * This is only a faster way to ask the same of the disk, and knows nothing of what is right. For whatever it could not do,
 * be it one file or all of them because no thread could be started, it gives undefined, and the caller does it itself: that
 * waits for a file which another program holds, and says what is wrong with one that cannot be read.
 */

/** From so many files on it is worth it. */
export const MANY = 4000;
/** More threads than this wait for each other in the system. One processor is left for the editor. */
const THREADS = Math.max(1, Math.min(3, availableParallelism() - 1));
/** Files in one question. */
const PART = 400;
/** Threads that have nothing to do end after this time. */
const IDLE_MS = 2000;

/** What there is in a folder. `other`: neither a file nor a folder, such as a link. */
export type Entry = [name: string, kind: 'folder' | 'other'];
/** What tells one state of a file from another, and when it last changed. */
export interface Look { look: string; changedMs: number }
interface Asks {
  list: Entry[];
  look: Look;
  /** Looked at first, and then read. */
  read: Look & { text: string };
}

/** Runs in the thread. A text and not a function, as a function may refer to what a build or a test put beside it. */
const CODE = `
const fs = require('node:fs');
const { parentPort } = require('node:worker_threads');
const look = (file) => {
  const s = fs.statSync(file, { bigint: true });
  return { look: s.dev + ' ' + s.ino + ' ' + s.size + ' ' + s.mtimeNs + ' ' + s.ctimeNs, changedMs: Number(s.ctimeMs) };
};
const can = {
  list: (folder) => fs.readdirSync(folder, { withFileTypes: true }).map((e) => [e.name, e.isDirectory() ? 'folder' : 'other']),
  look,
  read: (file) => { const seen = look(file); return { ...seen, text: fs.readFileSync(file, 'utf8') }; },
};
parentPort.on('message', ({ what, files }) => {
  parentPort.postMessage(files.map((file) => { try { return can[what](file); } catch { return undefined; } }));
});`;

class Thread {
  private readonly worker = new Worker(CODE, { eval: true, execArgv: [] });
  private readonly waiting: ((answer: unknown[] | undefined) => void)[] = [];
  gone = false;

  constructor() {
    const end = () => { this.gone = true; for (const done of this.waiting.splice(0)) done(undefined); };
    this.worker.on('error', end).on('exit', end);
    // It answers in the order in which it is asked.
    this.worker.on('message', (answer: unknown[]) => { this.waiting.shift()?.(answer); if (!this.waiting.length) this.worker.unref(); });
    this.worker.unref();
  }

  ask(what: string, files: string[]): Promise<unknown[] | undefined> {
    if (this.gone) return Promise.resolve(undefined);
    return new Promise((done) => {
      this.waiting.push(done);
      // A program does not end while somebody waits for an answer.
      this.worker.ref();
      this.worker.postMessage({ what, files });
    });
  }

  end(): void { void this.worker.terminate(); }
}

let threads: Thread[] = [];
let users = 0;
let idle: ReturnType<typeof setTimeout> | undefined;

/**
 * Asks the same of all these files. `take` gets the answer for each, or undefined where there is none, in no order that means anything.
 * `asked` is from before the disk was asked. What `take` throws ends it, and what is under way is waited for. With
 * `meanwhile` all is asked at once, and that is done while the threads are at it.
 */
export async function askOfMany<K extends keyof Asks>(what: K, files: string[], pathOf: (file: string) => string, take: (file: string, answer: Asks[K] | undefined, asked: number) => void, meanwhile?: () => void): Promise<void> {
  clearTimeout(idle);
  users += 1;
  try {
    threads = threads.filter((t) => !t.gone);
    try { while (threads.length < THREADS) threads.push(new Thread()); } catch { /* With those there are, or none. */ }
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
    users -= 1;
    if (!users) (idle = setTimeout(() => { for (const t of threads.splice(0)) t.end(); }, IDLE_MS)).unref();
  }
}
