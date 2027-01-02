import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { constants, readFileSync, readlinkSync, stat } from 'node:fs';
import { hostname, networkInterfaces } from 'node:os';
import * as path from 'node:path';
import type { StoredProject } from '../core/stored/storedProject';
import { refusal, storeProblems } from '../core/stored/storable';
import { changedFiles, extrasAfter, isSettled, readChanged } from './changedFiles';
import { checkFileFormat, checkFormat, conversionOf, early, formatOf, extrasOf, fixedProblem, fromFiles, isOwn, ontoStored, READ_UNFINISHED, ProjectFileError, readFiles, sameFiles, toFiles, type Early, type Extras, type FileSet, type ReadFiles } from './jsonFiles';
import { allPlaces, isFile, isFolder, isRecords, LAYOUT, prefixOf, PROJECT_FILE, type Layout } from './layout';
import { isIntegrationFile, isSymbolsFile } from './integrationFiles';
import { askOfMany, MANY, type Entry, type Look, type Part, type Taken } from './manyFiles';
import { unmerged } from './jsonText';
import { patiently } from './patiently';
import { PEOPLE_FILE, readPeople } from './peopleFile';
import { plainText } from './recordFiles';
import { tellsOf, wholeFolder, withoutCopy, type Whole, type WholeOptions } from './wholeFolder';
import { ConflictError, EMPTY, ReadOnlyError, unknownAccess, type Access, type Changed, type ChangeOptions, type Progress, type ProjectRepository, type Stored as StoredAs, unsure, type Work, NoRightError } from './repository';

type Stored = StoredAs<StoredProject>;

/**
 * Keeps the project as JSON files in a folder. Which files, layout.ts says: some
 * have a fixed name, and some folders hold one file for each record, so what is
 * there is found by looking. Names are paths from the data folder with "/".
 *
 * A save touches several files, so it is published through a journal: the old
 * and new text of every file that changes is written to `.icd-journal.json`
 * first, then each file is replaced or removed, then the journal is removed. If the
 * program stops half way, whoever opens the folder next finishes the job. A
 * lock file keeps two programs from publishing at the same time.
 *
 * `change` puts edits on top of what is stored, as one step under the lock: it looks at all files, reads those that are not
 * as they were, and writes only the files that come out differently (changedFiles.ts). Where that is not plain it reads
 * and writes all of the project, as `save` does.
 *
 * A folder in a newer form than this version knows is never written to: not by
 * a save, not by finishing one, and not with a lock. Every way to a write goes
 * through `checkWritable` first.
 */

const LOCK = '.icd-lock';
export const JOURNAL = '.icd-journal.json';
/**
 * The format a journal is given when it holds files of integration data. It is a number of the journal's own and says
 * nothing about the folder, which stays in its format: finishing such a save converts nothing. It is 5 because version
 * 0.0.25 sets aside a journal that names files it does not know, which would leave the save half done, but refuses one
 * with a format above 4 and leaves it for a version that can finish it. The folder has a format 5 of its own since then,
 * which is another thing: what a folder is in is asked of its project.json alone, never of a journal.
 *
 * A journal has the highest number that any of its files asks for:
 *
 * | What is in it | Number | Who refuses it |
 * |---|---|---|
 * | only files of the design | that of the folder, 5, 6 or 7 | 6 and 7: versions up to 0.0.30, as they do the folder |
 * | also files of integration data | 5, or 6 or 7 in a folder in that format | 5: versions up to 0.0.25 |
 * | also a list of names | 6, or 7 in a folder in format 7 | versions up to 0.0.30 |
 *
 * So a 6 has two reasons and one meaning: a version that does not know all of it leaves it alone. What a folder in format 7
 * needs stands in its project.json, and in the one that the journal holds, and not in the journal itself.
 */
export const JOURNAL_OF_INTEGRATION = 5;
/** The same with a list of names in it: versions up to 0.0.30 do not know those files, take a 5, and would set the journal aside. */
export const JOURNAL_OF_SYMBOLS = 6;
/** Saves take milliseconds; a lock this old was left by a program that stopped. */
const STALE_MS = 30_000;
/** A new file that was not touched for this long is of no save that is under way: every one tells every few seconds that it is alive. */
const LEFT_MS = 10 * 60_000;
/** The name of a file on its way to its place. */
const NEW_FILE = /^\.icd-tmp-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** What is left of a lock when a program was killed as it took it away. */
const OLD_LOCK = /^\.icd-lock-[0-9a-f-]{24,36}$/;
/** How long the folder is waited for by default: a save does it for longer, as somebody else's takes seconds in a large project. */
const WAIT_MS = 2000;
const SAVE_WAIT_MS = 10_000;
/** How soon a folder that another program held is tried again. */
const AGAIN_MS = 5000;

class BusyError extends Error {}
/** A file is not as it was read for this save, so somebody without the lock was here: an editor, or Git. */
class MovedError extends Error {}
/** How often a save starts over because of that. */
const MOVED_TRIES = 5;
const NEWER_GONE = 'Nothing was written. This project has integration data made by a newer version of ICD Workbench, which is not in the folder any more and was never read here, so it cannot be written again. Take the folder "integration" back, for example from Git.';
const TAKEN_OVER = 'Nothing was written, because the folder was taken over by another program in the middle of this save. Your computer may have been asleep. Save again.';
const keepChanging = (name: string) => `Nothing was written, because another program keeps changing the files, the last time ${name}. Save again when it has finished.`;
/** The lock is looked at again after this time. Only a computer that slept loses it. */
const HELD_MS = 1000;

/**
 * Where the number of a process means something: this computer, and on Linux this container, as each counts its own.
 * Two computers that share a folder can have one name, so the name alone would take a lock from a program that is saving.
 * When this comes out differently on the same computer, a lock that was left behind is only believed for longer.
 */
const HERE = (() => {
  const read = (get: () => string) => { try { return get(); } catch { return ''; /* Not on Linux. */ } };
  const cards = read(() => [...new Set(Object.values(networkInterfaces()).flatMap((x) => x ?? []).filter((x) => !x.internal).map((x) => x.mac))].sort().join());
  const boot = read(() => readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim());
  // Nothing tells this computer from another of the same name, so no lock is taken for one of its own.
  if (!cards && !boot) return randomUUID().slice(0, 16);
  return createHash('sha256').update([hostname(), process.platform, read(() => readlinkSync('/proc/self/ns/pid')), boot, cards].join()).digest('hex').slice(0, 16);
})();
/** Whether a lock was left by a program of this computer that has ended, as when the editor was stopped during a save. */
function leftBehind(lock: string): boolean {
  const [, pid, where] = lock.split(' ');
  if (where !== HERE || !/^[1-9]\d*$/.test(pid)) return false;
  try {
    process.kill(Number(pid), 0);
    return false;
  } catch (e) {
    return code(e) === 'ESRCH';
  }
}

interface Journal {
  /** Stored form of the texts in `after`. Absent before it was recorded. */
  format?: number;
  direction: 'forward' | 'back';
  /** null: there is no such file. */
  files: Record<string, { before: string | null; after: string | null }>;
}

export interface RepositoryOptions {
  /** Reports changes in the folder. The extension passes the editor's own watcher. */
  watchFolder?: (folder: string, onEvent: () => void) => { dispose(): void };
  /** Replaces one file. Tests pass one that fails. */
  replace?: (file: string, text: string, last?: () => Promise<void>) => Promise<void>;
  /** Asked for before an interrupted save is finished, which takes as long as what was left of it. */
  finishing?: () => { report: Progress; end(): void };
  lockWaitMs?: number;
  settleMs?: number;
  /** Another form of the folder than the one of today. For tests. */
  layout?: Layout;
  /** How often to ask whether the folder can still be written. */
  accessPollMs?: number;
  /** Rejects with ReadOnlyError in place of the lock, which every write here needs first. See readOnly.ts. */
  readOnly?: boolean;
  /** From how many files on they are read in threads of their own. For tests. */
  many?: number;
}

/** Folders where this program is finishing an interrupted save. The side bar and the workbench open the same one, and the second waits, however long that takes. */
const finishing = new Map<string, Promise<string | undefined>>();

const code = (e: unknown) => (e as NodeJS.ErrnoException).code;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Writes a file so that it holds either the old text or the new, never part of one. `last` is asked just before it takes its place, and stops it with an error: at each try, as whoever had the file open on Windows may have stored something in it. */
export async function replaceFile(file: string, text: string | Uint8Array, last?: () => Promise<void>): Promise<void> {
  // Follow a link, so that it keeps pointing at the file it did.
  const target = await fs.realpath(file).catch(() => file);
  const temp = path.join(path.dirname(target), `.icd-tmp-${randomUUID()}`);
  try {
    const handle = await fs.open(temp, 'w');
    try {
      await handle.writeFile(text);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await patiently(async () => { await last?.(); await fs.rename(temp, target); });
  } catch (e) {
    await patiently(() => fs.rm(temp, { force: true })).catch(() => {});
    throw e;
  }
}

/**
 * Identifies what is stored. Line ends do not count, as Git changes them on
 * its own, and neither do the places in people.json that hold no mark.
 */
export function revisionOf(files: FileSet | undefined): string {
  if (!files) return EMPTY;
  const hash = createHash('sha256');
  // Some at a time, as each call takes longer than the few characters of a file.
  let some = '';
  for (const name of Object.keys(files).sort()) {
    const marks = name === PEOPLE_FILE ? readPeople(files[name]) : undefined;
    if (marks && !Object.keys(marks).length) continue;
    const text = marks ? JSON.stringify(marks) : plainText(files[name]);
    some += `${name}\0${text.length}:${text}\0`;
    if (some.length > 65_536) { hash.update(some); some = ''; }
  }
  hash.update(some);
  return hash.digest('hex').slice(0, 24);
}

/** Files for which the disk is told once to keep them. After a stop, no more than these are left as unused new files. */
const TOGETHER = 200;

/**
 * Like `replaceFile` for each, and as safe: no file takes its place before the disk holds its text. On a Mac, telling the
 * disk to keep what it was given takes several milliseconds and is for all of it, so there it is told once for many files.
 */
async function replaceTogether(files: [file: string, text: string][], on: (file: string) => void, before: (file: string) => Promise<void>): Promise<void> {
  const temps = files.map(([file, text], i) => ({ file, text, temp: path.join(path.dirname(file), `.icd-tmp-${randomUUID()}`), last: i === files.length - 1 }));
  const write = async ({ file, text, temp, last }: (typeof temps)[number]) => {
    try {
      const handle = await fs.open(temp, last ? 'w' : constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_DSYNC);
      try {
        await handle.writeFile(text);
        if (last) await handle.sync();
      } finally {
        await handle.close();
      }
    } catch (e) {
      on(file);
      throw e;
    }
  };
  try {
    await each(temps.slice(0, -1), write);
    await each(temps.slice(-1), write);
    await each(temps, async ({ file, temp }) => { try { await before(file); await fs.rename(temp, file); } catch (e) { on(file); throw e; } });
  } catch (e) {
    await each(temps, ({ temp }) => fs.rm(temp, { force: true })).catch(() => {});
    throw e;
  }
}

/** More than any file system rounds its times to. */
const JUST_NOW_MS = 2000;

/** Files read or written side by side. More does not make it faster, and a program may only have so many open. */
const AT_ONCE = 24;

/** Runs over all, some side by side. After a failure nothing new is started, and what was under way is waited for. */
async function each<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failed: { e: unknown } | undefined;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
    while (next < items.length && !failed) {
      try {
        await work(items[next++]);
      } catch (e) {
        failed ??= { e };
      }
    }
  }));
  if (failed) throw failed.e;
}

/** What the opening of a project does while the disk is still at work: with each file that was read, and with all of them while it is looked whether they are still the same. */
interface Ahead { got(file: Pick<Taken, 'name' | 'text' | 'value' | 'like'>): void; open(files: FileSet, strays: string[], warning: string | undefined): void }

/** What a folder held beside the files of the workbench, and how it stood before it was listed. */
interface Listed { look?: string; within: string[]; strays: string[]; unplaced: string[] }

/** What is known of the files as they were last read or written. `project` is what they say, and `settled` that a whole save of it would leave them as they are. */
interface About { files: FileSet; revision: string; extras: Extras; project?: StoredProject; settled?: boolean }
/** The same of what is stored just now. */
type Now = Required<About>;

/** Whether this process still has the lock. */
type Holding = () => Promise<boolean>;
/** What is to become of files, by their names. null: it is removed. */
type Changes = ReadonlyMap<string, string | null>;

/** What was seen of a file, unless it had been changed a moment before that. */
const settledLook = ({ look, changedMs }: Look, asked: number) => (changedMs < asked - JUST_NOW_MS ? look : undefined);

/** A look at a folder, unless it is on another disk than the project, as behind a link. */
const onDisk = (look: string | undefined, disk: string) => (look?.startsWith(`${disk} `) ? look : undefined);

/** The files with these in their place. */
function withChanges(files: FileSet, changes: Changes): FileSet {
  const next = { ...files };
  let others = false;
  for (const [name, text] of changes) {
    if (text === null) { delete next[name]; continue; }
    others ||= !Object.hasOwn(files, name);
    next[name] = text;
  }
  return others ? Object.fromEntries(Object.keys(next).sort().map((name) => [name, next[name]])) : next;
}
const some = (files: FileSet, names: string[]): FileSet => Object.fromEntries(names.flatMap((name) => (files[name] === undefined ? [] : [[name, files[name]]])));
/** What is to be written so that `target` takes the place of the files. */
const differing = (files: FileSet, target: FileSet): Changes => new Map([...new Set([...Object.keys(target), ...Object.keys(files)])].filter((name) => files[name] !== target[name]).map((name) => [name, target[name] ?? null]));

/** What `read` gives. `again` says whether all is still as it was read, where that can be asked in less time than by reading again. */
interface Found { files: FileSet | undefined; strays: string[]; /** New files that never came to their place. */ unplaced: string[]; again?: () => Promise<boolean> }

/** There is no such file or folder. */
const missing = (e: unknown) => ['ENOENT', 'ENOTDIR'].includes(code(e) ?? '');

export class JsonRepository implements ProjectRepository<StoredProject> {
  /** Revision last loaded or saved here, so that our own writes are not reported as outside changes. */
  private known = '';
  /** Values not known here, as last seen, for when the files are deleted while the project is open. */
  private extras: Extras = {};
  /** Another program held the folder when it was last to be read here. If that one is gone for good, no file changes to tell of it. */
  private busy = false;
  private queue: Promise<unknown> = Promise.resolve();
  /** Counts the saves asked for here, to know whether one began while the folder was being read. */
  private saves = 0;
  /** Texts as last read, each with what `look` said before that. Reading thousands of files takes ten times as long as looking at them. */
  private seen = new Map<string, { look: string; text: string }>();
  /** The files as last read or written here, in their order. A reading that finds the same gives this again, so what is known of it is not worked out again. Never changed. */
  private last: FileSet | undefined;
  /** What is known of files that were read without a fault, or written here. */
  private about: About | undefined;
  /** The folders in which the files of `of` were found, where the time of a folder tells of all that comes and goes in it. */
  private stood: { of: FileSet; folders: ReadonlyMap<string, Listed> } | undefined;
  private readonly replace: NonNullable<RepositoryOptions['replace']>;
  private readonly layout: Layout;
  /** The folder, with what comes between it and a name. */
  private readonly root: string;

  constructor(private readonly folder: string, private readonly options: RepositoryOptions = {}) {
    this.root = path.join(folder, path.sep);
    this.replace = options.replace ?? replaceFile;
    this.layout = options.layout ?? LAYOUT;
  }

  /** The names are the workbench's own, or come from a listing, so there is nothing in them to resolve. */
  private at = (name: string) => (name ? this.root + (path.sep === '/' ? name : name.replaceAll('/', path.sep)) : this.folder);

  /** Text of a file, or undefined only when it does not exist. */
  private async text(name: string): Promise<string | undefined> {
    try {
      return await patiently(() => fs.readFile(this.at(name), 'utf8'));
    } catch (e) {
      if (code(e) === 'ENOENT' || code(e) === 'ENOTDIR') return undefined;
      throw new Error(`${name} could not be read: ${(e as Error).message}`);
    }
  }

  /**
   * What tells one state of a file from another without reading it, as Git does. The time of the last change (ctime) is set
   * by the system, so a program that writes a text of the same length and sets the time of writing back is seen as well.
   * Undefined for a file that was changed a moment ago: the clock of a file system can stand still between two writes.
   */
  private async look(name: string): Promise<string | undefined> {
    return new Promise((done) => {
      const asked = Date.now();
      // Not the one that gives a promise, which takes twice as long: this is asked of every file, twice.
      stat(this.at(name), { bigint: true }, (e, s) => done(e ? undefined : settledLook({ look: `${s.dev} ${s.ino} ${s.size} ${s.mtimeNs} ${s.ctimeNs}`, changedMs: Number(s.ctimeMs) }, asked)));
    });
  }

  /** The folders with files of the workbench in them, or with a folder for each record. */
  private folders(): string[] {
    return [...new Set(allPlaces(this.layout).flatMap((p) => (isFolder(p) ? [p.folder] : isRecords(p) ? p.folders.map((f) => prefixOf(p) + f) : [])))];
  }

  /** What is in a folder, and nothing when there is none. */
  private async held(folder: string): Promise<Entry[]> {
    try {
      return (await patiently(() => fs.readdir(this.at(folder), { withFileTypes: true }))).map((e): Entry => [e.name, e.isDirectory() ? 'folder' : 'other']);
    } catch (e) {
      if (code(e) === 'ENOENT' || code(e) === 'ENOTDIR') return [];
      throw new Error(`${folder} could not be read: ${(e as Error).message}`);
    }
  }

  /**
   * Names of the workbench's own files that are there, of others beside them that look like data, and of new files that
   * never came to their place. With `begin`, the files of a very large project are read as well while the rest is still
   * being listed.
   */
  private async names(meanwhile?: () => void, begin?: (told: Pick<WholeOptions, 'found' | 'stands'>) => Whole): Promise<{ own: string[]; strays: string[]; unplaced: string[]; folders?: Map<string, Listed> }> {
    const own = new Set(this.fixed());
    const tells = tellsOf(this.folder);
    const folders = new Map<string, Listed>();
    const listed = (folder: string) => { let at = folders.get(folder); if (!at) folders.set(folder, at = { look: undefined, within: [], strays: [], unplaced: [] }); return at; };
    const strays = new Set<string>();
    const unplaced = new Set<string>();
    let left: string[] = [];
    const within: string[] = [];
    const sort = (folder: string, deeper: boolean, held: Entry[], look?: string): Part => {
      const found = this.sortOut(folder, deeper, held);
      for (const n of found.files) own.add(n);
      for (const n of found.strays) strays.add(n);
      for (const n of found.unplaced) unplaced.add(n);
      within.push(...found.within);
      if (tells) {
        // What is in one folder can be told in parts.
        const at = listed(folder);
        at.look ??= look;
        for (const k of ['within', 'strays', 'unplaced'] as const) at[k].push(...found[k]);
      }
      return { files: found.files, folders: found.within };
    };
    const whole = begin?.({ found: (folder, held) => { if (held) sort(folder, false, held); else left.push(folder); }, stands: (folder, look) => { if (tells) listed(folder).look = look; } });
    whole?.more({ files: [...own], folders: [] });
    // Those of the project and of its committed copy together, so that both are known before either is read.
    const pairs = new Map<string, string[]>();
    for (const folder of this.folders()) { const own = withoutCopy(folder); pairs.set(own, [...(pairs.get(own) ?? []), folder]); }
    let taken = false;
    try {
      await each([...pairs.values()], async (pair) => {
        const found = await Promise.all(pair.map(async (folder) => { const look = tells && (await this.standing(folder, tells)); const held = await this.held(folder); whole?.listed(folder, held); return sort(folder, true, held, look); }));
        whole?.more({ files: found.flatMap((x) => x.files), folders: found.flatMap((x) => x.folders) });
      });
    } finally {
      taken = !!await whole?.end();
    }
    if (!taken) {
      left = within;
      for (const folder of within) folders.delete(folder);
      if (this.areMany(within)) {
        left = [];
        await askOfMany('list', within, this.at, (folder, got, asked) => { if (got) sort(folder, false, got.held, tells && onDisk(settledLook(got, asked), tells)); else left.push(folder); }, meanwhile);
      } else meanwhile?.();
    }
    await each(left, async (folder) => { const look = tells && (await this.standing(folder, tells)); sort(folder, false, await this.held(folder), look); });
    return { own: [...own], strays: [...strays].sort(), unplaced: [...unplaced], ...(tells ? { folders } : {}) };
  }

  /** Names of files that are there or not, whatever a listing says. */
  private fixed = () => allPlaces(this.layout).flatMap((p) => (isFile(p) ? [p.file] : isRecords(p) ? p.files.map((f) => prefixOf(p) + f) : []));

  /** What the names in a folder are. */
  private sortOut(folder: string, deeper: boolean, held: Entry[]): { files: string[]; within: string[]; strays: string[]; unplaced: string[] } {
    const found = { files: [] as string[], within: [] as string[], strays: [] as string[], unplaced: [] as string[] };
    for (const [n, kind] of held) {
      const name = `${folder}/${n}`;
      if (isOwn(name, this.layout)) found.files.push(name);
      else if (n.startsWith('.')) { if (kind !== 'folder' && NEW_FILE.test(n)) found.unplaced.push(name); }
      else if (deeper && kind === 'folder') found.within.push(name);
      else if (name.endsWith('.json')) found.strays.push(name);
    }
    return found;
  }

  /** How a folder stands on a disk that tells. */
  private standing = async (folder: string, tells: string) => onDisk(await this.look(folder), tells);

  /**
   * The same as `read`, where very many files were read before and nearly all of them are still the same. A folder that has
   * the time it had is not listed again, on a disk that is known to give it another one with each file that comes, goes or
   * is replaced. Undefined where that cannot be told, or too much is different.
   */
  private async lookAgain(): Promise<Found | undefined> {
    const { last, stood } = this;
    if (!last || stood?.of !== last) return undefined;
    const names = Object.keys(last);
    const tells = this.areMany(names) ? tellsOf(this.folder) : undefined;
    if (!tells) return undefined;
    const left: string[] = [];
    const relisted: string[] = [];
    const changed = new Map<string, string | undefined>();
    await askOfMany('look', [...names, ...stood.folders.keys()], this.at, (name, got, asked) => {
      const look = got && settledLook(got, asked);
      const folder = stood.folders.get(name);
      if (folder) { if (!look || onDisk(look, tells) !== folder.look) relisted.push(name); return; }
      const seen = this.seen.get(name);
      if (!look || seen?.look !== look) left.push(name);
      // Another look at the folder can have been here since.
      else if (seen.text !== last[name]) changed.set(name, seen.text);
    });
    left.push(...this.fixed().filter((name) => !Object.hasOwn(last, name)));
    let folders = stood.folders;
    const listed = new Map<string, ReadonlySet<string>>();
    if (relisted.length) {
      const now = new Map(stood.folders);
      const top = new Set(this.folders());
      const list = async (folder: string): Promise<void> => {
        const look = await this.standing(folder, tells);
        const { files, ...found } = this.sortOut(folder, top.has(folder), await this.held(folder));
        now.set(folder, { look, ...found });
        listed.set(folder, new Set(files));
        left.push(...files.filter((name) => !Object.hasOwn(last, name)));
        for (const x of found.within) if (!stood.folders.has(x)) await list(x);
      };
      await each(relisted, list);
      for (const folder of relisted) if (!top.has(folder) && !now.get(folder.slice(0, folder.lastIndexOf('/')))?.within.includes(folder)) now.delete(folder);
      folders = now;
    }
    if (this.areMany(left)) return undefined;
    await each([...new Set(left)], async (name) => {
      const look = await this.look(name);
      const text = await this.text(name);
      if (look && text !== undefined) this.seen.set(name, { look, text }); else this.seen.delete(name);
      if (text !== last[name]) changed.set(name, text);
    });
    // Where "a" and "A" are the same to the disk, it also finds a file whose name is no longer the workbench's own. That one counts by its name, as in a full reading.
    if (listed.size) for (const name of names) if (listed.get(name.slice(0, name.lastIndexOf('/')))?.has(name) === false) changed.set(name, undefined);
    const files = changed.size ? withChanges(last, new Map([...changed].map(([name, text]) => [name, text ?? null]))) : last;
    this.last = files;
    this.stood = { of: files, folders };
    const all = [...folders.values()];
    return { files: Object.keys(files).length ? files : undefined, strays: all.flatMap((x) => x.strays).sort(), unplaced: all.flatMap((x) => x.unplaced) };
  }

  /** All files, in the quickest way there is. */
  private stand = async (): Promise<Found> => (await this.lookAgain()) ?? this.read();

  private areMany = (names: string[]) => names.length >= (this.options.many ?? MANY);

  /** `meanwhile` is done while very many files are looked at, and not at all when they are few. `got` is told of each file that is read from the disk. */
  private async read(goOn = () => {}, { meanwhile, got: tell }: { meanwhile?: () => void; got?: Ahead['got'] } = {}): Promise<Found> {
    const texts = new Map<string, string>();
    // When a project is opened there is nothing to compare with, and all of it is to be read.
    let whole: Whole | undefined;
    const begin = !tell || this.seen.size ? undefined : (told: Pick<WholeOptions, 'found' | 'stands'>) => (whole = wholeFolder({
      folder: this.folder, root: this.root, many: this.options.many ?? MANY, settledMs: JUST_NOW_MS, list: (folder) => this.held(folder), ...told,
      got: (files) => { goOn(); for (const file of files) { const { name, look, text } = file; texts.set(name, text); if (look) this.seen.set(name, { look, text }); tell(file); } },
    }));
    // Files that were read before are looked at while the folders are listed.
    const looked = new Map<string, string | undefined>();
    const known = this.areMany([...this.seen.keys()]) ? [...this.seen.keys()] : [];
    const [listed, asked] = await Promise.allSettled([
      this.names(known.length ? meanwhile : undefined, begin),
      known.length ? askOfMany('look', known, this.at, (name, got, asked) => { goOn(); looked.set(name, got && settledLook(got, asked)); }) : undefined,
    ]);
    for (const x of [listed, asked]) if (x.status === 'rejected') throw x.reason;
    const { own, strays, unplaced, folders } = (listed as PromiseFulfilledResult<Awaited<ReturnType<JsonRepository['names']>>>).value;
    // Whatever lies there under a name that is not the workbench's own is none of its business.
    if (texts.size) { const all = new Set(own); for (const name of texts.keys()) if (!all.has(name)) { texts.delete(name); this.seen.delete(name); } }
    const take = (name: string, look: string | undefined, text: string | undefined) => {
      if (text !== undefined) { texts.set(name, text); tell?.({ name, text }); }
      if (look && text !== undefined) this.seen.set(name, { look, text });
      else this.seen.delete(name);
    };
    const same = (name: string, look: string | undefined) => {
      const seen = this.seen.get(name);
      if (!look || seen?.look !== look) return false;
      texts.set(name, seen.text);
      return true;
    };
    let left = own.filter((name) => !texts.has(name) && !same(name, looked.get(name)));
    const others = left;
    if (this.areMany(left)) {
      const many = left;
      left = [];
      await askOfMany('read', many, this.at, (name, got, asked) => { goOn(); if (got) take(name, settledLook(got, asked), got.text); else left.push(name); });
    }
    await each(left, async (name) => {
      goOn();
      const look = await this.look(name);
      if (!same(name, look)) take(name, look, await this.text(name));
    });
    for (const name of this.seen.keys()) if (!texts.has(name)) this.seen.delete(name);
    if (!texts.size) return { files: undefined, strays, unplaced };
    const { last } = this;
    if (last && Object.keys(last).length === texts.size && Object.keys(last).every((name) => texts.get(name) === last[name])) { this.stood = folders && { of: last, folders }; return { files: last, strays, unplaced }; }
    // What was read one by one is not among what the threads can say something of. Of what was not there, it is asked again.
    const standsStill = others.some((name) => texts.has(name)) ? undefined : whole?.again;
    const again = standsStill && (async () => (await Promise.all([standsStill(), ...others.map(async (name) => (await this.text(name)) === undefined)])).every(Boolean));
    const files = this.last = Object.fromEntries([...texts.keys()].sort().map((name) => [name, texts.get(name)!]));
    this.stood = folders && { of: files, folders };
    return { again, strays, unplaced, files };
  }

  private revision(files: FileSet | undefined): string {
    return files && files === this.about?.files ? this.about.revision : revisionOf(files);
  }

  /** The project in the files, with everything to tell the user in one text. */
  private open(files: FileSet, strays: string[], warning?: string, parsed?: ReadonlyMap<string, Early>): Omit<ReadFiles, 'warnings'> & { warning?: string } {
    const { project, warnings, values, inPlaces } = readFiles(files, this.layout, parsed);
    const other = strays.length ? [`${strays.slice(0, 3).join(', ')}${strays.length > 3 ? ` and ${strays.length - 3} more` : ''} ${strays.length === 1 ? 'does' : 'do'} not have a name the workbench gives, so ${strays.length === 1 ? 'it was' : 'they were'} not read. Such a file is often a copy made by a program that keeps folders in step.`] : [];
    const said = [...(warning ? [warning] : []), ...warnings, ...other];
    return { project, values, inPlaces, ...(said.length ? { warning: said.join(' ') } : {}) };
  }

  /**
   * Throws when the folder, or a save that was interrupted in it, is in a form
   * that is not known here. Also while project.json cannot be read, as the form
   * is then unknown.
   */
  private async checkWritable(): Promise<void> {
    const newest = this.layout.format;
    const text = await this.text(PROJECT_FILE);
    const journal = await this.text(JOURNAL);
    let held: Partial<Journal> | null = null;
    let broken = false;
    try {
      if (journal !== undefined) held = JSON.parse(journal) as Partial<Journal> | null;
    } catch {
      broken = true; // Not a record of anything; `recover` sets it aside.
    }
    // `settle` was cut off before it came to this file, which Git left half merged. What takes its place says the form.
    const half = held?.files?.[PROJECT_FILE];
    const settling = typeof half?.after === 'string' && typeof half.before === 'string' && unmerged(half.before);
    if (text !== undefined && !(settling && text === half.before)) checkFileFormat(PROJECT_FILE, text, newest);
    if (journal === undefined || broken) return;
    const ofIntegration = (held?.format === JOURNAL_OF_INTEGRATION || held?.format === JOURNAL_OF_SYMBOLS) && Object.keys(held.files ?? {}).some(isIntegrationFile);
    if (held?.format !== undefined && !ofIntegration) checkFormat(held.format, `${JOURNAL} at format`, newest);
    const project = held?.files?.[PROJECT_FILE];
    for (const version of [settling ? undefined : project?.before, project?.after]) if (typeof version === 'string') checkFileFormat(PROJECT_FILE, version, newest);
  }

  /** What a lock says that was left by a program that stopped. Undefined for one that is believed, and when there is none. */
  private async stale(name: string): Promise<string | undefined> {
    const holder = await this.text(name);
    const age = await fs.stat(this.at(name)).then((s) => Date.now() - s.mtimeMs, () => 0);
    return holder !== undefined && (age > STALE_MS || leftBehind(holder)) ? holder : undefined;
  }

  /**
   * Takes away a lock that was left behind. Several programs can find it at once, and the slower one must not take away the
   * new lock of the faster one: then two would save at the same time. So whoever takes it away first makes a file that only
   * one can make, named after this very lock, and looks again. Nobody else removes it then, and so nothing new can come in
   * its place in between. That file can be left behind too, and is taken away in the same way.
   */
  private async takeAway(name: string, token: string): Promise<boolean> {
    const holder = await this.stale(name);
    if (holder === undefined) return false;
    const right = `${LOCK}-${createHash('sha256').update(`${name} ${holder}`).digest('hex').slice(0, 24)}`;
    try {
      await patiently(() => fs.writeFile(this.at(right), token, { flag: 'wx' }));
    } catch (e) {
      if (code(e) !== 'EEXIST') throw e;
      return this.takeAway(right, token);
    }
    try {
      if ((await this.stale(name)) !== holder) return false;
      await patiently(() => fs.rm(this.at(name), { force: true }));
      return true;
    } finally {
      await patiently(() => fs.rm(this.at(right), { force: true })).catch(() => {});
    }
  }

  private async withLock<T>(work: (held: Holding) => Promise<T>, waitMs = WAIT_MS): Promise<T> {
    if (this.options.readOnly) throw new ReadOnlyError('This folder was opened to read only.');
    const token = `${randomUUID()} ${process.pid} ${HERE}`;
    const until = Date.now() + (this.options.lockWaitMs ?? waitMs);
    for (;;) {
      try {
        await patiently(() => fs.writeFile(this.at(LOCK), token, { flag: 'wx' }));
        break;
      } catch (e) {
        if (code(e) !== 'EEXIST') throw e;
      }
      if (await this.takeAway(LOCK, token)) continue;
      if (Date.now() > until) {
        this.busy = true;
        throw new BusyError('Another program is saving to this folder. Try again in a moment.');
      }
      await sleep(25);
    }
    // Converting a long history on a slow disk may take longer than a lock is believed.
    const alive = setInterval(() => { const now = new Date(); fs.utimes(this.at(LOCK), now, now).catch(() => {}); }, STALE_MS / 6);
    // A computer that slept for longer than a lock is believed wakes up without it, and does not know it.
    const held = () => this.text(LOCK).then((holder) => holder === token, () => true);
    try {
      return await work(held);
    } finally {
      clearInterval(alive);
      // One that cannot be removed is not believed after a while. What became of the save is not to be hidden by that.
      if ((await this.text(LOCK).catch(() => undefined)) === token) await patiently(() => fs.rm(this.at(LOCK), { force: true })).catch(() => {});
    }
  }

  /**
   * Removes the new files that programs left when they were stopped in the middle of a save. Call with the lock held, so
   * nobody else is saving. All the same only old ones go, by the clock of the disk that they are on: one that is young can
   * be of a program that lost its lock and does not know it. Nothing depends on this, so a failure is not told.
   */
  private async clearLeft(names: string[]): Promise<void> {
    try {
      const top = (await patiently(() => fs.readdir(this.folder, { withFileTypes: true }))).filter((e) => e.isFile() && (NEW_FILE.test(e.name) || OLD_LOCK.test(e.name))).map((e) => e.name);
      if (!top.length && !names.length) return;
      const lock = await fs.stat(this.at(LOCK));
      await each([...top, ...names], async (name) => {
        const s = await fs.lstat(this.at(name));
        if (s.isFile() && lock.ctimeMs - s.mtimeMs > LEFT_MS) await fs.rm(this.at(name), { force: true });
      });
    } catch { /* The next save tries again. */ }
  }

  /**
   * Finishes a save that was interrupted. Call with the lock held. Gives a warning when it could not. `saving`: before a
   * save, which is refused when one of the folders of the unfinished one takes no new file.
   */
  private async recover(held: Holding, saving?: true): Promise<string | undefined> {
    // Again, now that nobody else can be writing.
    await this.checkWritable();
    const text = await this.text(JOURNAL);
    if (text === undefined) return undefined;
    // Asleep for long, and somebody else has the folder now: then the record is no longer the one that was read.
    const still = async () => { if (!(await held())) throw new BusyError('Another program is saving to this folder. Try again in a moment.'); };
    const setAside = async (why: string) => {
      await still();
      const name = `.icd-journal-unused-${Date.now()}.txt`;
      await patiently(() => fs.rename(this.at(JOURNAL), this.at(name)));
      return `An earlier save was interrupted and ${why}. The files were left as they are; what that save held is in ${name}.`;
    };
    let journal: Journal;
    const isText = (v: unknown) => v === null || typeof v === 'string';
    try {
      journal = JSON.parse(text) as Journal;
      if (!Object.entries(journal.files).every(([name, f]) => isOwn(name, this.layout) && isText(f.before) && isText(f.after))) throw new Error();
    } catch {
      return setAside('its record cannot be read');
    }
    const names = Object.keys(journal.files);
    let other: string | undefined;
    await each(names, async (name) => {
      const now = (await this.text(name)) ?? null;
      const { before, after } = journal.files[name];
      // Neither the old text nor the new: a checkout or an editor has been here since, and is not to be undone.
      if (now !== before && now !== after) other ??= name;
    });
    // On the way back such a file is left as it is, and the others are taken back all the same, as whoever began it would have done.
    if (other && journal.direction !== 'back') return setAside(`${other} has been changed since`);
    if (saving) await this.mayWrite(names);
    const notice = this.options.finishing?.();
    try {
      await this.putAll(journal, journal.direction, held, (name) => { other = name; }, notice?.report);
    } catch (e) {
      if (e instanceof MovedError) return setAside(`${other} has been changed since`);
      await still();
      throw e;
    } finally {
      notice?.end();
    }
    await still();
    await patiently(() => fs.rm(this.at(JOURNAL), { force: true }));
    return undefined;
  }

  /** `recover` with the lock, once for all who ask for it at one time. */
  private finish(): Promise<string | undefined> {
    const folder = path.resolve(this.folder);
    const running = finishing.get(folder);
    if (running) return running;
    const next = this.withLock((held) => this.recover(held)).finally(() => finishing.delete(folder));
    finishing.set(folder, next);
    return next;
  }

  /** Puts one file in place, or removes it. `last` is asked just before. */
  private async put(name: string, text: string | null, last: (name: string) => Promise<void>): Promise<void> {
    if ((await this.text(name)) === (text ?? undefined)) return;
    if (text === null) await patiently(async () => { await last(name); await fs.rm(this.at(name), { force: true }); });
    else await this.replace(this.at(name), text, () => last(name));
  }

  /**
   * Has the disk keep which files are in these folders, new, replaced or removed. On a Mac one flush is for the whole
   * disk. Windows has no such call for a folder, and keeps the order of these changes on its own.
   */
  private async keep(folders: Iterable<string>): Promise<void> {
    if (process.platform === 'win32') return;
    await each(process.platform === 'darwin' ? [''] : [...folders], async (folder) => {
      try {
        const handle = await fs.open(folder ? this.at(folder) : this.folder, 'r');
        try { await handle.sync(); } finally { await handle.close(); }
      } catch (e) {
        // Gone with its last file, or on a file system that cannot do it.
        if (!['ENOENT', 'EINVAL', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EPERM', 'EACCES', 'EBADF', 'EISDIR'].includes(code(e) ?? '')) throw e;
      }
    });
  }

  private async putTogether(files: [name: string, text: string][], on: (name: string) => void, did: () => void, last: (name: string) => Promise<void>): Promise<void> {
    const real = await fs.realpath(this.folder);
    const own: [string, string][] = [];
    const names = new Map<string, string>();
    await each(files, async ([name, text]) => {
      try {
        const at = path.join(real, ...name.split('/'));
        // A link can lead to another disk, which is told on its own.
        if ((await fs.realpath(at).catch(async () => path.join(await fs.realpath(path.dirname(at)), path.basename(at)))) !== at) await this.put(name, text, last);
        else if ((await this.text(name)) !== text) { own.push([at, text]); names.set(at, name); }
      } catch (e) {
        on(name);
        throw e;
      }
    });
    if (own.length) await replaceTogether(own, (file) => on(names.get(file)!), (file) => last(names.get(file)!));
    files.forEach(did);
  }

  /**
   * Brings the files to one side of a journal. New ones first, so that nothing is gone before what takes its place is there.
   * The disk holds the journal before the first change, and all changes before this ends and the journal is taken away.
   *
   * A file that says something else by now than either side of the journal was changed by somebody without the lock. That is
   * not written over: on the way forward it ends with a MovedError, and on the way back that file is left as it is. A
   * moment remains between this look and the new file, in which nobody can be kept out. `since`: when the lock was last seen.
   */
  private async putAll({ files }: Journal, direction: Journal['direction'], held: Holding, on: (name: string) => void = () => {}, progress?: Progress, since = Date.now()): Promise<void> {
    let done = 0;
    let sure = since;
    const last = async (name: string) => {
      // Until the answer comes at once: the computer can also fall asleep during the question.
      for (let asked = Date.now(); asked - sure > HELD_MS || asked < sure; asked = Date.now()) { if (!(await held())) throw new BusyError(TAKEN_OVER); sure = asked; }
      const now = (await this.text(name)) ?? null;
      if (now !== files[name].before && now !== files[name].after) { this.seen.delete(name); on(name); throw new MovedError(`${name} was changed in the middle of this save`); }
    };
    const all = Object.entries(files).map(([name, f]) => [name, direction === 'back' ? f.before : f.after] as const);
    const others = new Set<string>();
    if (direction === 'back') await each(all, async ([name]) => { await last(name).catch((e: unknown) => { if (!(e instanceof MovedError)) throw e; others.add(name); }); });
    const texts = all.filter(([name]) => !others.has(name));
    const folders = (of: typeof texts) => new Set(of.flatMap(([name]) => (name.includes('/') ? [name.slice(0, name.lastIndexOf('/'))] : [])));
    const [put, gone] = [texts.filter(([, text]) => text !== null), texts.filter(([, text]) => text === null)];
    const one = async ([name, text]: (typeof texts)[number]) => {
      try {
        await this.put(name, text, last);
        progress?.(++done, texts.length);
      } catch (e) {
        on(name);
        throw e;
      }
    };
    const above = (folder: string): string[] => (folder ? [folder, ...above(folder.slice(0, Math.max(0, folder.lastIndexOf('/'))))] : []);
    await this.keep(['']);
    for (const folder of folders(put)) await patiently(() => fs.mkdir(this.at(folder), { recursive: true }));
    if (this.options.replace || process.platform !== 'darwin') await each(put, one);
    else for (let i = 0; i < put.length; i += TOGETHER) await this.putTogether(put.slice(i, i + TOGETHER) as [string, string][], on, () => progress?.(++done, texts.length), last);
    await each(gone, one);
    // Only when nothing else is in it.
    for (const folder of folders(gone)) for (let at = folder; at; at = at.slice(0, Math.max(0, at.lastIndexOf('/')))) await patiently(() => fs.rmdir(this.at(at))).catch(() => {});
    await this.keep(new Set(['', ...[...folders(texts)].flatMap(above)]));
  }

  /**
   * The same as `settled`, and not from before a save of our own. What was read then would look like a change by somebody
   * else once that save is done, which sets what is known here. So when a save begins, the reading stops and leaves the
   * disk to it, and starts again after it.
   */
  private async afterSaves(ahead?: Ahead): ReturnType<JsonRepository['settled']> {
    for (;;) {
      await this.queue;
      const at = this.saves;
      try {
        const got = await this.settled(() => { if (this.saves !== at) throw new Error('A save has begun.'); }, ahead);
        if (this.saves === at) return got;
      } catch (e) {
        if (this.saves === at) throw e;
      }
    }
  }

  /** The files as one consistent set, not a mixture seen during someone else's save. */
  private async settled(goOn: () => void, ahead?: Ahead): Promise<{ files: FileSet | undefined; strays: string[]; warning?: string }> {
    let warning: string | undefined;
    for (let i = 0; i < 20; i++) {
      if ((await this.text(JOURNAL)) !== undefined) {
        goOn();
        await this.checkWritable();
        warning = await this.finish();
      }
      const { files, strays, again: ask } = await this.read(goOn, { got: ahead?.got });
      // Asked between the two looks at the files, and not only after them: a save can stand still with half of its files
      // written during both, and end before the last question. What is the same before and after this moment, in which no
      // save is under way, is how the files were in it.
      if ((await this.text(JOURNAL)) !== undefined) { goOn(); continue; }
      if (files && ask) {
        // All that is still to be asked of the disk, while the project is put together.
        const asked = ask();
        ahead?.open(files, strays, warning);
        if (await asked && (await this.text(JOURNAL)) === undefined) { this.busy = false; return { files, strays, warning }; }
        goOn();
      }
      // Something changed, or it could not be told in that way. So all is looked at anew, and what is not as before is read.
      const { files: again } = await this.read(goOn, { meanwhile: files && !ask && ahead ? () => ahead.open(files, strays, warning) : undefined });
      this.busy = false;
      if (sameFiles(files ?? {}, again ?? {}) && (await this.text(JOURNAL)) === undefined) return { files, strays, warning };
      await sleep(25);
    }
    throw new Error('The files keep changing. Try again when the other program has finished.');
  }

  async load(): Promise<Stored | undefined> {
    this.seen.clear();
    const parsed = new Map<string, Early>();
    const know = (files: FileSet, strays: string[], warning?: string) => {
      // First, as it says best what is wrong with files that cannot be read.
      const got = this.open(files, strays, warning, parsed);
      return { files, strays, warning, got, extras: extrasOf(files, this.layout, got.values, undefined, got.inPlaces), revision: this.revision(files) };
    };
    let done: ReturnType<typeof know> | undefined;
    const { files, strays, warning } = await this.afterSaves({
      got: ({ name, text, value, like }) => {
        // A copy holds the same, so it is the same object. Nobody changes what was read.
        const file = (like !== undefined && parsed.get(like)) || (value !== undefined && !READ_UNFINISHED.has(name) ? { text, value, laid: true } : early(name, text));
        if (file) parsed.set(name, file);
      },
      // When something is wrong with them, it is found again below, once it is known that they are to be read as they are.
      open: (...of) => { try { done = know(...of); } catch { done = undefined; } },
    });
    if (!files) { this.known = this.revision(files); return undefined; }
    const { got, extras, revision } = done && done.files === files && done.strays === strays && done.warning === warning ? done : know(files, strays, warning);
    this.known = revision;
    this.extras = extras;
    this.about = { files, revision, extras, project: got.project };
    const unknown = Object.assign({}, ...Object.values(extras)) as Record<string, unknown>;
    const { values: _values, inPlaces: _places, ...stored } = got;
    return { ...stored, revision, ...(Object.keys(unknown).length ? { unknown } : {}) };
  }

  /** The workbench's own files as they stand, also those that Git left half merged. An interrupted save is finished first. */
  async files(): Promise<FileSet> {
    return (await this.afterSaves()).files ?? {};
  }

  /**
   * Puts the result of a Git merge in the place of these files, as one step like a save. `was` is what `files` gave, in
   * which a file can be half merged: when anything else is there by now, nothing is written. The caller has read the
   * versions behind it, so the form of the folder is known.
   */
  settle(was: FileSet, target: FileSet): Promise<void> {
    this.saves += 1;
    const next = this.queue.then(() => this.withLock(async (held) => {
      if ((await this.text(JOURNAL)) !== undefined) throw new Error('Nothing was written, because another program began to save to this folder. Run this again.');
      const { files: disk = {}, unplaced } = await this.stand();
      const changes = differing(was, target);
      if (!sameFiles(disk, was)) throw new Error('Nothing was written, because the files were changed in the meantime. Run this again.');
      if (!changes.size) return;
      await this.mayWrite(changes.keys());
      const moved = await this.write(was, changes, held);
      if (moved) throw new Error(`Nothing was written, because ${moved} was changed in the meantime. Run this again.`);
      this.about = undefined;
      await this.clearLeft(unplaced);
    }, SAVE_WAIT_MS));
    this.queue = next.catch(() => {});
    return next;
  }

  /** Hidden files are left out: they say nothing about what the folder is for. */
  async others(): Promise<string[]> {
    try {
      return (await patiently(() => fs.readdir(this.folder))).filter((name) => !name.startsWith('.') && !isOwn(name, this.layout)).sort();
    } catch (e) {
      if (code(e) === 'ENOENT') return [];
      throw new Error(`The folder could not be read: ${(e as Error).message}`);
    }
  }

  async conversion(project?: StoredProject): Promise<string | undefined> {
    const text = await this.text(PROJECT_FILE);
    return text === undefined ? undefined : conversionOf(text, this.layout, project);
  }

  /** Saves run one after another, in the order they were asked for. */
  save(project: StoredProject, base: string, unknown?: Record<string, unknown>, progress?: Progress): Promise<string> {
    this.saves += 1;
    const next = this.queue.then(() => this.publish(project, base, unknown, progress));
    this.queue = next.catch(() => {});
    return next;
  }

  private async publish(project: StoredProject, base: string, unknown?: Record<string, unknown>, progress?: Progress): Promise<string> {
    // Before anything is touched, whatever is wrong with it. Made for the files as last seen, which are nearly always still there.
    const { about } = this;
    const expected = toFiles(project, this.layout, about?.files);
    await this.checkWritable();
    await patiently(() => fs.mkdir(this.folder, { recursive: true }));
    /** The files to write in the place of those on the disk. */
    const onto = (disk: FileSet | undefined): { target: FileSet; there: Extras | undefined } => {
      // It was never read, so there is nothing to write it from.
      if (project.integrationNewer !== undefined && !disk?.['integration/integration.json']) throw new Error(NEWER_GONE);
      try {
        // Which file a value not known here belongs in is not known either. project.json holds what belongs to the whole project.
        const own = disk === about?.files ? expected : toFiles(project, this.layout, disk);
        const there = disk && extrasOf(disk, this.layout, undefined, about);
        return { there, target: ontoStored(own, disk, unknown ? { [PROJECT_FILE]: unknown } : this.extras, this.layout, there) };
      } catch (e) {
        throw new Error(`Nothing was written, because the stored files cannot be read. ${(e as Error).message}`);
      }
    };
    const done = await this.withLock(async (held) => {
      for (let tries = 1; ; tries++) {
        await this.recover(held, true);
        const { files: disk, unplaced } = await this.stand();
        const current = this.revision(disk);
        // Somebody else saved. Nothing will be written, so the others need not wait until it is worked out what to say.
        if (current !== base) return { disk, current };
        const { target, there } = onto(disk);
        const changes = differing(disk ?? {}, target);
        if (disk && !changes.size) return (this.known = current);
        await this.mayWrite(changes.keys());
        const moved = await this.write(disk ?? {}, changes, held, progress);
        if (moved) { if (tries === MOVED_TRIES) throw new Error(keepChanging(moved)); continue; }
        this.extras = extrasOf(target, this.layout, undefined, disk && there && { files: disk, extras: there });
        this.known = revisionOf(target);
        this.last = Object.fromEntries(Object.keys(target).sort().map((name) => [name, target[name]]));
        this.about = { files: this.last, revision: this.known, extras: this.extras, project };
        await this.clearLeft(unplaced);
        return this.known;
      }
    }, SAVE_WAIT_MS);
    if (typeof done === 'string') return done;
    const { disk, current } = done;
    const { target, there } = onto(disk);
    // What they saved is the very same.
    if (disk && sameFiles(disk, target)) return (this.known = current);
    if (!disk) throw new ConflictError(undefined);
    let theirs: StoredProject;
    try {
      theirs = fromFiles(disk, this.layout);
    } catch (e) {
      throw new Error(`Nothing was written, because the stored files have changed and cannot be read. ${(e as Error).message}`);
    }
    // The next save is most likely made on these.
    this.about = { files: disk, revision: current, extras: there! };
    throw new ConflictError({ project: theirs, revision: current });
  }

  /**
   * Writes these files as one step, with the lock held. Gives the name of a file that somebody changed since `disk` was
   * read: then nothing is written, and it is to be looked at anew.
   */
  private async write(disk: FileSet, changes: Changes, held: Holding, progress?: Progress): Promise<string | undefined> {
    const names = [...changes.keys()];
    const lost = fixedProblem(some(disk, names), Object.fromEntries([...changes].flatMap(([name, text]) => (text === null ? [] : [[name, text]]))), this.layout);
    if (lost) throw new Error(lost);
    const own = formatOf({ [PROJECT_FILE]: changes.get(PROJECT_FILE) ?? disk[PROJECT_FILE] }) ?? this.layout.format;
    const format = names.some(isIntegrationFile) ? Math.max(own, names.some(isSymbolsFile) ? JOURNAL_OF_SYMBOLS : JOURNAL_OF_INTEGRATION) : own;
    const journal: Journal = { format, direction: 'forward', files: Object.fromEntries([...changes].map(([name, after]) => [name, { before: disk[name] ?? null, after }])) };
    // Somebody else may have saved since these files were read, and would be written over.
    let since = 0;
    const still = async () => { const now = Date.now(); if (!(await held())) throw new BusyError(TAKEN_OVER); since = now; };
    await still();
    let moved: string | undefined;
    await each(names, async (name) => {
      if (((await this.text(name)) ?? null) === (disk[name] ?? null)) return;
      moved = name;
      // Not every disk tells of each change. Whatever it says of this file, it is read the next time.
      this.seen.delete(name);
    });
    if (moved) return moved;
    await replaceFile(this.at(JOURNAL), JSON.stringify(journal), still);
    let writing = 'The folder';
    // Whoever has the folder now has finished this save by its journal, and may have saved on top of it. Nothing of that is taken back.
    const takenOver = () => { const text = 'The folder was taken over by another program in the middle of this save, which may have finished it. Look at what is stored now, and save again if your edits are not in it.'; return unsure(new Error(text), text); };
    try {
      await this.putAll(journal, 'forward', held, (name) => { writing = name; }, progress, since);
    } catch (e) {
      const why = `${writing} could not be written: ${(e as Error).message}.`;
      if (!(await held())) throw takenOver();
      let back = false;
      try {
        await replaceFile(this.at(JOURNAL), JSON.stringify({ ...journal, direction: 'back' }), still);
        back = true;
        await this.putAll(journal, 'back', held, undefined, undefined, since);
        await still();
        await patiently(() => fs.rm(this.at(JOURNAL), { force: true }));
      } catch {
        const e = new Error(`${why} The files already written could not be put back yet; that is finished the next time the folder is opened.`);
        // The record still says forward, so the next opening goes on with the save.
        throw back ? e : unsure(e, `${why} The save is finished the next time the folder can be read.`);
      }
      if (e instanceof MovedError) return writing;
      throw new Error(`${why} The stored files are as they were.`);
    }
    // The record that is there may be of somebody else's save by now.
    if (!(await held())) throw takenOver();
    await patiently(() => fs.rm(this.at(JOURNAL), { force: true })).catch((e: Error) => { throw unsure(e, `All files were written, but ${JOURNAL} could not be removed: ${e.message}.`); });
    return undefined;
  }

  /** Puts edits on what is stored by then, in the order they were asked for, as saves are. */
  change(work: Work<StoredProject>, options: ChangeOptions<StoredProject>): Promise<Changed<StoredProject>> {
    this.saves += 1;
    const next = this.queue.then(() => this.putOn(work, options));
    this.queue = next.catch(() => {});
    return next;
  }

  private async putOn(work: Work<StoredProject>, { base, known, progress }: ChangeOptions<StoredProject>): Promise<Changed<StoredProject>> {
    await this.checkWritable();
    await this.ready(base, known);
    const { now, next, changes, seen } = await this.withLock(async (held) => {
      for (let tries = 1; ; tries++) {
        await this.recover(held, true);
        const { files: disk, unplaced } = await this.stand();
        if (!disk) throw new ConflictError(undefined);
        const now = this.nowIn(disk, base, known);
        const seen = now.revision === base;
        const next = work({ project: now.project, revision: now.revision }, seen);
        const changes = this.toWrite(now, next);
        if (changes.size) await this.mayWrite(changes.keys());
        const moved = changes.size ? await this.write(disk, changes, held, progress) : undefined;
        if (moved) { if (tries === MOVED_TRIES) throw new Error(keepChanging(moved)); continue; }
        if (changes.size) await this.clearLeft(unplaced);
        return { now, next, changes, seen };
      }
    }, SAVE_WAIT_MS);
    // The others can save from here on.
    if (changes.size) {
      const { stood } = this;
      const files = withChanges(now.files, changes);
      for (const name of changes.keys()) this.seen.delete(name);
      this.last = files;
      // The folders in which something was written have another time now, and are listed again.
      this.stood = stood?.of === now.files ? { of: files, folders: stood.folders } : undefined;
      // What was removed is put together in fewer files now and then, which may go on with the next save.
      const settled = now.settled && ![...changes.keys()].some((name) => name.startsWith('removed/'));
      this.about = { files, revision: revisionOf(files), extras: extrasAfter(now.extras, files, changes.keys(), this.layout), project: next, settled };
      // A whole save of it would leave everything as it is, as nothing was to be written.
    } else this.about = { ...now, project: next, settled: true };
    this.extras = this.about!.extras;
    this.known = this.about!.revision;
    return { stored: { project: next, revision: this.known }, over: !seen, made: false };
  }

  /** What takes long and needs no lock: whether the folder is settled for the project that is changed, and how all folders stand. */
  private async ready(base: string, known: StoredProject): Promise<void> {
    const { about } = this;
    if (!about) return;
    const looking = this.areMany(Object.keys(about.files)) && this.stood?.of !== this.last && process.platform === 'darwin' ? this.read() : undefined;
    const project = about.revision === base ? known : about.project;
    if (project) {
      const { files, extras } = about;
      // It is nearly always the same, though put together anew.
      const settled = about.settled && about.project && (project === about.project || changedFiles({ was: about.project, now: project, files, extras, layout: this.layout })?.size === 0);
      this.about = { ...about, project, settled: settled || isSettled(project, files, extras, this.layout) };
    }
    // Whatever is wrong is found again with the lock.
    await looking?.catch(() => {});
  }

  /** The project in these files. Those that say the same as before are not read again. */
  private nowIn(files: FileSet, base: string, known: StoredProject): Now {
    const { about, layout } = this;
    let now: Now | undefined;
    if (about?.project && (about.files === files || sameFiles(about.files, files))) now = { ...about, project: about.project, settled: !!about.settled };
    else {
      const revision = revisionOf(files);
      const got = about?.project && about.settled ? readChanged(about.project, files, new Set(differing(about.files, files).keys()), about.extras, layout) : undefined;
      if (got) now = { files, revision, ...got, settled: true };
      else {
        try {
          now = { files, revision, project: revision === base ? known : fromFiles(files, layout), extras: extrasOf(files, layout, undefined, about), settled: false };
        } catch (e) {
          throw new Error(`Nothing was written, because the stored files have changed and cannot be read. ${(e as Error).message}`);
        }
      }
    }
    this.about = now;
    return now;
  }

  /** The files that a whole save would write. */
  private toWrite({ files, extras, project, settled }: Now, next: StoredProject): Changes {
    const { layout } = this;
    if (settled) {
      const problems = storeProblems({ definitions: [], ...Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== project[k as keyof StoredProject])) } as unknown as StoredProject);
      if (problems.length) throw new ProjectFileError(refusal(problems));
      const changes = changedFiles({ was: project, now: next, files, extras, layout });
      if (changes) return changes;
    }
    if (next.integrationNewer !== undefined && !files['integration/integration.json']) throw new Error(NEWER_GONE);
    return differing(files, ontoStored(toFiles(next, layout, files), files, {}, layout, extras));
  }

  /**
   * Whether the folders that hold the files of the project take new ones. That is all a save needs of them, as it puts
   * whole files in place. Other folders that lie beside them are none of its business.
   *
   * Before a save only the folder itself is asked about: in a large project there are 20,000 folders in it. The save then
   * asks about those that it writes in, before it writes anything (`mayWrite`).
   */
  async access(how?: 'save'): Promise<Access> {
    if (this.options.readOnly) return { edit: false, why: 'This folder was opened to read only.' };
    if (how === 'save') return this.askFolders(async () => ['']);
    return this.askFolders(async () => {
      const folders = new Set<string>(['']);
      const add = (name: string) => name.split('/').forEach((_, i, parts) => folders.add(parts.slice(0, i + 1).join('/')));
      /** Those with a folder for each record or group in them. */
      const deeper: string[] = [];
      for (const p of this.layout.places) {
        if (isFolder(p)) add(p.folder);
        else {
          const files = isFile(p) ? [p.file] : p.files.map((f) => prefixOf(p) + f);
          for (const f of files) if (f.includes('/')) add(f.slice(0, f.lastIndexOf('/')));
          if (isRecords(p)) deeper.push(...p.folders.map((f) => prefixOf(p) + f));
        }
      }
      for (const folder of deeper) {
        add(folder);
        const inside = await fs.readdir(this.at(folder), { withFileTypes: true }).catch((e) => { if (missing(e)) return []; throw e; });
        for (const x of inside) if (x.isDirectory() && !x.name.startsWith('.')) add(`${folder}/${x.name}`);
      }
      return [...folders];
    });
  }

  /** Throws, with the words of `access`, when one of the folders that these files are written in takes no new files. */
  private async mayWrite(names: Iterable<string>): Promise<void> {
    const folders = new Set<string>(['']);
    for (const name of names) for (let end = name.indexOf('/'); end >= 0; end = name.indexOf('/', end + 1)) folders.add(name.slice(0, end));
    const access = await this.askFolders(async () => [...folders]);
    if (!access.edit) throw new NoRightError(`Nothing was written. ${access.why} Your edits are still here.`);
  }

  private async askFolders(which: () => Promise<string[]>): Promise<Access> {
    try {
      // One that is not there yet is made by the save that needs it.
      let left = await which();
      if (this.areMany(left)) {
        const many = left;
        left = [];
        await askOfMany('writable', many, this.at, (folder, yes) => { if (!yes) left.push(folder); });
      }
      await each(left, (folder) => fs.access(folder ? this.at(folder) : this.folder, constants.W_OK).catch((e) => { if (!missing(e)) throw e; }));
      return { edit: true };
    } catch (e) {
      if (['EACCES', 'EPERM', 'EROFS'].includes(code(e) ?? '')) return { edit: false, why: `The data folder cannot be written, so the project is open to read only. Ask for the right to write to ${this.folder}, or copy the folder to a place where you may.` };
      return unknownAccess(e);
    }
  }

  watch(onChange: (stored: Stored) => void, onError: (error: Error) => void, onFine?: (read: boolean) => void, onAccess?: (access: Access) => void): { dispose(): void } {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const later = () => { clearTimeout(retry); if (this.busy && !stopped) retry = setTimeout(() => void check(true), AGAIN_MS); };
    let looking = false;
    let next = false;
    const check = async (again = false): Promise<void> => {
      // One at a time. What happens during a look is seen by one more after it, however many events there were.
      if (looking) { next = true; return; }
      looking = true;
      try {
        const { files, strays, warning } = await this.afterSaves();
        // Nothing is waited for from here on, so no save comes between.
        const revision = this.revision(files);
        if (!stopped && revision === this.known) onFine?.(true);
        else if (!stopped) {
          if (!files) throw new Error('The data files are gone from the folder. What is on screen has been kept.');
          const { values, inPlaces, ...got } = this.open(files, strays, warning);
          this.known = revision;
          this.extras = extrasOf(files, this.layout, values, undefined, inPlaces);
          this.about = { files, revision, extras: this.extras, project: got.project };
          onChange({ ...got, revision });
        }
      } catch (e) {
        // Told the first time.
        if (!stopped && !(again && e instanceof BusyError)) onError(e as Error);
      }
      looking = false;
      if (stopped) return;
      if (next) { next = false; return check(); }
      later();
    };
    later();
    const watcher = this.options.watchFolder?.(this.folder, () => {
      clearTimeout(timer);
      timer = setTimeout(() => void check(), this.options.settleMs ?? 200);
    });
    // Rights change without a change to any file, so they are asked for now and again.
    // The next is asked for once this one is answered, however long a slow disk takes.
    let rights: ReturnType<typeof setTimeout> | undefined;
    // A very large project has tens of thousands of folders to ask about, so that is done less often the longer it takes.
    const ask = (tookMs = 0) => {
      rights = setTimeout(() => {
        const began = performance.now();
        void this.access().then((a) => {
          if (stopped) return;
          onAccess!(a);
          ask(performance.now() - began);
        });
      }, Math.max(this.options.accessPollMs ?? 5000, 20 * tookMs));
    };
    if (onAccess) ask();
    return { dispose: () => { stopped = true; clearTimeout(timer); clearTimeout(retry); clearTimeout(rights); watcher?.dispose(); } };
  }
}
