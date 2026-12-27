import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { isShared, readProject } from '../storage/checked';
import { FORMAT } from '../storage/jsonFiles';
import { formFor, LAYOUT, type Form } from '../storage/layout';
import { unknownNeeds } from '../storage/newerForms';
import { replaceFile } from '../storage/jsonRepository';
import { accountOf, type Location } from '../storage/location';
import { opened, toSend } from '../core/stored/records';
import type { StoredProject } from '../core/stored/storedProject';
import { GENERATOR } from '../core/baselines';
import type { Project } from '../core/model/types';
import type { Unfit } from '../core/together';
import { deltaOf, fromText, toText, withDelta, type Delta } from '../core/delta';

/**
 * Edits that are not saved, on disk in the storage that the editor gives the extension, so that they outlive the window.
 * The editor closes at once and waits for nothing, so they are written while they are made.
 *
 * Each window writes a set of two files. The version that was edited is written once, as it is needed to combine the
 * edits with what others stored since. What differs from it is written again soon after each edit, and is small. The
 * second names the first, and is what makes a set: it is replaced as a whole, after the first is there.
 */

/** Goes up when an older version of the extension would misread a set. */
export const KEPT_FORMAT = 1;
/** From this format of the project on, edits are kept in the form that is still the one of today: format 5 only sorts them into other files. */
const SHARED_SINCE = 4;

/** Versions up to 0.0.30 know neither the variables of discretes nor lists of names, so a set with either is of format 6 and they leave it where it is. */
const LISTS_FROM = 6;
/** The form for all of these, and the names of what is in them that a later version than that one brought. */
function formOf(...all: object[]): Pick<Written, 'projectFormat' | 'projectNeeds'> {
  const forms = all.map((p): Form => { const form = formFor(p, LAYOUT); return (p as Project).symbolLists?.length ? { ...form, format: Math.max(form.format, LISTS_FROM) } : form; });
  const needs = [...new Set(forms.flatMap((f) => f.needs))];
  return { projectFormat: Math.max(...forms.map((f) => f.format)), ...(needs.length ? { projectNeeds: needs } : {}) };
}

export interface Unsaved {
  at?: Location;
  /** Revision that the edits were made on, and the project it is. None: nothing was stored. */
  base: string;
  stored?: Project;
  project: Project;
  /** What does not fit in them, and nobody was asked about yet. */
  asks?: Unfit[];
}
export interface Found {
  /** The file that makes the set. */
  file: string;
  /** When the last of the edits was kept. */
  time: Date;
  /** Absent when they cannot be read, and `problem` says why. */
  edits?: Unsaved;
  problem?: string;
}

interface Written { format: number; projectFormat: number; /** As `needs` in a folder. */ projectNeeds?: string[]; generator: string; /** The window that has them on screen. */ pid?: number; time: string; base: string; stored: string | null; delta: Delta; asks?: Unfit[] }

export interface KeptEditsOptions {
  /** Told when they cannot be kept, once until they can again. */
  onError: (e: Error) => void;
  quietMs?: number;
  mostMs?: number;
  /** How often a window touches its set. */
  beatMs?: number;
  /** How long a window that touches its set is given to end. Twice this without a touch is longer than the 10 s between two of them up to version 0.0.29. */
  waitMs?: number;
  alive?: (pid: number) => boolean;
  replace?: (file: string, text: string) => Promise<void>;
}

/** Of the place, without saying which it is. */
const keyOf = (at: Location | undefined) => createHash('sha256').update(JSON.stringify(!at ? null : at.kind === 'folder' ? [at.kind, at.path] : [at.kind, accountOf(at), at.project])).digest('hex').slice(0, 16);
const SET = /^[0-9a-f]{16}-[^.]+\.json$/;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT';
const DAY = 86_400_000;
/** Nobody has a set on screen that was not touched for so long. */
const LONG_AGO_MS = 30_000;

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

export class KeptEdits {
  /** Tells this run of the extension from every other. */
  readonly run = randomUUID().slice(0, 8);
  private readonly o: Required<KeptEditsOptions>;
  private current?: () => Unsaved | undefined;
  private timer?: ReturnType<typeof setTimeout>;
  private readonly beat: ReturnType<typeof setInterval>;
  /** When the oldest edit was made that is not on disk. */
  private since?: number;
  private working: Promise<void> = Promise.resolve();
  /** What is on disk from this window. Without a project: taken over from another one, and not written by this one yet. */
  private own?: { file: string; storedFile: string | null; key: string; base: string; stored?: Project; project?: Project; asks?: Unfit[] };
  private count = 0;
  private failed = false;
  /** How long the last write kept the extension busy. A large project is written less often for it. */
  private busyMs = 0;

  constructor(private readonly dir: string, options: KeptEditsOptions) {
    this.o = { quietMs: 500, mostMs: 3000, beatMs: 3000, waitMs: 6000, alive: running, replace: replaceFile, ...options };
    this.beat = setInterval(() => this.touch(), this.o.beatMs);
    this.beat.unref?.();
  }

  /** Something changed. What is unsaved is asked for when it is written, so that only the latest is. */
  hold(current: () => Unsaved | undefined): void {
    this.current = current;
    const now = Date.now();
    const any = !!current();
    this.since = any ? this.since ?? now : undefined;
    clearTimeout(this.timer);
    const left = this.since === undefined ? 0 : this.since + Math.max(this.o.mostMs, 20 * this.busyMs) - now;
    this.timer = setTimeout(() => void this.flush(), any ? Math.max(0, Math.min(left, Math.max(this.o.quietMs, 10 * this.busyMs))) : 0);
  }

  /** Writes at once what is waiting to be. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.since = undefined;
    this.working = this.working.then(async () => {
      try {
        await this.write();
        this.failed = false;
      } catch (e) {
        if (!this.failed) this.o.onError(e as Error);
        this.failed = true;
      }
    });
    return this.working;
  }

  async dispose(): Promise<void> {
    clearInterval(this.beat);
    await this.flush();
  }

  private name = (key: string, end = '') => `${key}-${this.run}-${++this.count}${end}.json`;

  private async write(): Promise<void> {
    const u = this.current?.();
    const own = this.own;
    if (!u) {
      if (!own) return;
      this.own = undefined;
      return this.remove(own.file, own.storedFile);
    }
    const key = keyOf(u.at);
    const sameBase = own && own.key === key && own.base === u.base && own.stored === u.stored;
    if (sameBase && own.project === u.project && own.asks === u.asks) return;
    const began = performance.now();
    const stored = u.stored && toSend(u.stored);
    const file = own?.key === key ? own.file : path.join(this.dir, this.name(key));
    const storedFile = sameBase ? own.storedFile : stored ? this.name(key, '.stored') : null;
    const text = !sameBase && stored ? toText(stored) : undefined;
    const content = toText(this.setOf(u, stored, storedFile, process.pid));
    this.busyMs = performance.now() - began;
    await fs.promises.mkdir(this.dir, { recursive: true, mode: 0o700 });
    if (text !== undefined) await this.o.replace(path.join(this.dir, storedFile!), text);
    await this.o.replace(file, content);
    this.own = { file, storedFile, key, base: u.base, stored: u.stored, project: u.project, asks: u.asks };
    if (own && own.file !== file) await this.remove(own.file, own.storedFile);
    else if (own && own.storedFile !== storedFile) await this.remove(undefined, own.storedFile);
  }

  /** The file that makes the set goes first. What is left without it is never offered. */
  private async remove(file: string | undefined, storedFile: string | null): Promise<void> {
    if (file) await fs.promises.rm(file, { force: true });
    if (storedFile) await fs.promises.rm(path.join(this.dir, storedFile), { force: true });
  }

  /** Shows other windows that this one is still there. */
  private touch(): void {
    const { own } = this;
    const now = new Date();
    if (own) fs.promises.utimes(own.file, now, now).catch((e: unknown) => {
      if (!missing(e) || this.own !== own || !this.current) return;
      this.own = undefined;
      this.hold(this.current);
    });
  }

  /**
   * Whether another window has a set on screen, asked since `began`. After a reload, the window before can take a moment to
   * end, and is waited for. That its process number is in use does not tell: Windows gives the number of a program that
   * ended to another one at once, often to a part of the editor that is just starting. A window that is there touches its set.
   */
  private async held(file: string, pid: unknown, began: number): Promise<boolean> {
    if (typeof pid !== 'number' || pid === process.pid) return false;
    while (this.o.alive(pid)) {
      const { mtimeMs } = await fs.promises.stat(file);
      const now = Date.now();
      if (now - mtimeMs > LONG_AGO_MS) return false;
      if (now - began > this.o.waitMs && mtimeMs > began) return true;
      if (now - began > 2 * this.o.waitMs) return false;
      await sleep(Math.min(100, this.o.waitMs / 5));
    }
    return false;
  }

  /**
   * Writes a set for edits that are of no window: whoever opens their project next is asked about them, at once and in any
   * window. It has a name of its own, so that nothing that ends with this run takes it along.
   */
  leave(u: Unsaved, before?: Promise<string>): Promise<string> {
    const write = this.working.then(async () => {
      const file = await before?.catch(() => undefined) ?? path.join(this.dir, `${keyOf(u.at)}-${randomUUID().slice(0, 8)}-late.json`);
      const stored = u.stored && toSend(u.stored);
      const storedFile = stored ? path.basename(file).replace(/\.json$/, '.stored.json') : null;
      await fs.promises.mkdir(this.dir, { recursive: true, mode: 0o700 });
      if (stored) await this.o.replace(path.join(this.dir, storedFile!), toText(stored));
      await this.o.replace(file, toText(this.setOf(u, stored, storedFile)));
      return file;
    });
    this.working = write.then(() => {}, () => {});
    return write;
  }

  private setOf(u: Unsaved, stored: ReturnType<typeof toSend> | undefined, storedFile: string | null, pid?: number): Written {
    return {
      // Both have to be readable, also where the edits took the newer thing out.
      format: KEPT_FORMAT, ...formOf(u.project, u.stored ?? {}), generator: GENERATOR, ...(pid === undefined ? {} : { pid }), time: new Date().toISOString(),
      base: u.base, stored: storedFile, delta: deltaOf(stored ?? {}, toSend(u.project)) ?? { o: {} }, ...(u.asks?.length ? { asks: u.asks } : {}),
    };
  }

  /** Whether there may be any for a place. */
  async any(at: Location | undefined): Promise<boolean> {
    await this.working;
    return (await fs.promises.readdir(this.dir).catch(() => [] as string[])).some((n) => SET.test(n) && n.startsWith(keyOf(at)));
  }

  /** Sets for a place that no other window has open, the latest first. */
  async find(at: Location | undefined): Promise<Found[]> {
    await this.working;
    const names = await fs.promises.readdir(this.dir).catch((e: unknown) => { if (missing(e)) return []; throw e; });
    const began = Date.now();
    const used = new Set<string | null | undefined>([this.own?.storedFile]);
    const found: Found[] = [];
    for (const name of names.filter((n) => SET.test(n))) {
      const file = path.join(this.dir, name);
      if (file === this.own?.file) continue;
      const here = name.startsWith(keyOf(at));
      try {
        const time = (await fs.promises.stat(file)).mtime;
        let set: Partial<Written>;
        try {
          set = fromText(await fs.promises.readFile(file, 'utf8')) as Partial<Written>;
          if (typeof set?.format !== 'number') throw new Error('It does not hold kept edits.');
        } catch (e) {
          if (missing(e)) throw e;
          if (here) found.push({ file, time, problem: await this.setAside(file, e as Error) });
          continue;
        }
        used.add(set.stored);
        if (!here) continue;
        if (!(await this.held(file, set.pid, began))) found.push(await this.read(at, file, set, time));
      } catch (e) {
        if (!missing(e)) throw e;
      }
    }
    await this.tidy(names, used);
    return found.sort((a, b) => b.time.getTime() - a.time.getTime());
  }

  private async read(at: Location | undefined, file: string, set: Partial<Written>, touched: Date): Promise<Found> {
    const time = typeof set.time === 'string' && !Number.isNaN(Date.parse(set.time)) ? new Date(set.time) : touched;
    if (set.format! > KEPT_FORMAT || (set.projectFormat ?? 0) > FORMAT || unknownNeeds(set.projectNeeds ?? []).length) {
      return { file, time, problem: `They were kept by a newer version, ${set.generator ?? 'which is not known'}. Open the project with that one to have them back. They stay where they are.` };
    }
    try {
      const stored = typeof set.stored === 'string' ? fromText(await fs.promises.readFile(path.join(this.dir, path.basename(set.stored)), 'utf8')) : undefined;
      const project = withDelta(stored ?? {}, set.delta!) as Project;
      return {
        file, time,
        edits: {
          at, base: String(set.base), ...(Array.isArray(set.asks) ? { asks: set.asks } : {}), ...(stored === undefined ? {} : { stored: opened(readProject(stored)) }),
          // As it was on screen, also when it could not be saved like that: the workbench says why when it is.
          project: !isShared(project) ? project : opened((set.projectFormat ?? 0) >= SHARED_SINCE ? (project as unknown as StoredProject) : readProject(project)),
        },
      };
    } catch (e) {
      return { file, time, problem: await this.setAside(file, e as Error) };
    }
  }

  /** So that it is said once. Nothing is thrown away. */
  private async setAside(file: string, why: Error): Promise<string> {
    const to = `${file}.unreadable`;
    await fs.promises.rename(file, to);
    return `They could not be read, and stay in ${to}. ${why.message}`;
  }

  /** What a window left that ended in the middle of writing. With a set that could not be read, anything may belong to it. */
  private async tidy(names: string[], used: Set<string | null | undefined>): Promise<void> {
    if ((await fs.promises.readdir(this.dir).catch(() => [])).some((n) => n.endsWith('.unreadable'))) return;
    for (const name of names.filter((n) => (n.endsWith('.stored.json') && !used.has(n)) || n.startsWith('.icd-tmp-'))) {
      const file = path.join(this.dir, name);
      const s = await fs.promises.stat(file).catch(() => undefined);
      if (s && Date.now() - s.mtimeMs > DAY) await fs.promises.rm(file, { force: true });
    }
  }

  private storedOf = (text: string) => { const { stored } = JSON.parse(text) as Written; return stored && path.basename(stored); };

  /** These are now the edits of this window: say so with `hold` right after. False when another one was first, or when `still` says no: nothing is waited for between that and taking them. */
  async adopt(f: Found, still = () => true): Promise<boolean> {
    // A write that is under way would take them for its own.
    await this.flush();
    if (!still()) return false;
    const { at, base, stored } = f.edits!;
    const key = keyOf(at);
    const file = path.join(this.dir, this.name(key));
    const before = this.own;
    try {
      const storedFile = this.storedOf(fs.readFileSync(f.file, 'utf8'));
      fs.renameSync(f.file, file);
      this.own = { file, storedFile, key, base, stored };
    } catch (e) {
      if (missing(e)) return false;
      throw e;
    }
    if (before) this.working = this.working.then(() => this.remove(before.file, before.storedFile)).catch(() => {});
    return true;
  }

  /** Drops what an earlier run kept for a place, once its page has handed over all of it and that is held here. */
  async dropRun(at: Location | undefined, run: string): Promise<void> {
    if (run === this.run || !/^[0-9a-f]{8}$/.test(run)) return;
    await this.flush();
    if (this.failed) return;
    const names = await fs.promises.readdir(this.dir).catch(() => [] as string[]);
    for (const name of names.filter((n) => SET.test(n) && n.startsWith(`${keyOf(at)}-${run}-`))) await this.drop({ file: path.join(this.dir, name), time: new Date() });
  }

  async drop(f: Found): Promise<void> {
    try {
      await this.remove(f.file, this.storedOf(await fs.promises.readFile(f.file, 'utf8')));
    } catch (e) {
      if (!missing(e)) throw e;
    }
  }
}
