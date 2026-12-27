import { statfsSync, statSync } from 'node:fs';
import { Taking, type Entry, type Others, type Part, type Stands, type Taken } from './manyFiles';

/**
 * Reads a very large project while its folders are still being listed, when it is opened (#357). What is right, and what
 * is wrong, `JsonRepository` says: this only finds the texts sooner, and leaves to it whatever it could not read.
 */

/** What the committed copy of a file has before its name. */
const COPIES = 'committed/';
export const withoutCopy = (name: string) => (name.startsWith(COPIES) ? name.slice(COPIES.length) : name);
/** The names that nearly all files have that lie in a folder of their own. Whoever has another is read one by one. */
const REVISION = /^(?:R\d{1,15}|x-[0-9a-f]{24})\.json$/;
/** Files with their copies, or folders with theirs, in one part. */
const PAIRS = 200;

/** A file and its committed copy are always in one part, as half of a project is the same text twice. */
function partsOf({ files, folders }: Part): Part[] {
  const pairs = new Map<string, Part>();
  for (const [kind, names] of [['files', files], ['folders', folders]] as const) for (const name of names) {
    const own = withoutCopy(name);
    const pair = pairs.get(own) ?? { files: [], folders: [] };
    pairs.set(own, pair);
    if (own === name) pair[kind].unshift(name); else pair[kind].push(name);
  }
  const all = [...pairs.values()];
  return Array.from({ length: Math.ceil(all.length / PAIRS) }, (_, i) => {
    const some = all.slice(i * PAIRS, (i + 1) * PAIRS);
    return { files: some.flatMap((x) => x.files), folders: some.flatMap((x) => x.folders) };
  });
}

/** How folders stand, to see later whether anything came or went in them. */
const standing = (folders: ReadonlyMap<string, Entry[]>) => [...folders].map(([folder, held]) => `${folder}: ${held.map(([name, kind]) => `${kind} ${name}`).sort().join('/')}`).sort().join('\n');

/** APFS, as macOS numbers it. */
const APFS = 0x1a;
/**
 * The disk of a folder, when the time of a folder on it can be trusted to tell of every file that comes or goes. Known of
 * the disks of a Mac, where listing a folder takes several times as long as asking for its time. Not of FAT or a network folder.
 */
export function tellsOf(folder: string): string | undefined {
  if (process.platform !== 'darwin') return undefined;
  try { return statfsSync(folder).type === APFS ? String(statSync(folder, { bigint: true }).dev) : undefined; } catch { return undefined; }
}

export interface Whole {
  /** What is in a folder of the first level. */
  listed(folder: string, held: Entry[]): void;
  /** Files, and folders in which to list and read. Nothing is done before it is known that they are many. */
  more(part: Part): void;
  /** Once all is told. False when nothing was read this way, or not all. */
  end(): Promise<boolean>;
  /** Whether all is still as it was. Undefined when only reading it again can tell, as something had changed a moment before. */
  again: (() => Promise<boolean>) | undefined;
}

export interface WholeOptions {
  folder: string;
  /** The same, with what comes between it and a name. */
  root: string;
  /** From how many files and folders on. */
  many: number;
  /** A file that changed less than this before it was looked at may change once more without a sign of it. */
  settledMs: number;
  list(folder: string): Promise<Entry[]>;
  /** What is in a folder in a folder, also told in parts. Undefined when it could not be listed. */
  found(folder: string, held: Entry[] | undefined): void;
  got(files: Taken[]): void;
  /** How a folder in a folder stood before it was listed. Undefined when its time tells nothing. */
  stands(folder: string, look: string | undefined): void;
}

export function wholeFolder({ folder, root, many, settledMs, list, found, got, stands }: WholeOptions): Whole {
  let taking: Taking | undefined;
  let waiting: Part[] = [];
  let count = 0;
  let sure = true;
  const folders = new Map<string, Entry[]>();
  const take = (files: Taken[], nested: number, others: Others, folders: Stands) => {
    got(files);
    for (const [of, look] of folders) stands(of, look);
    sure &&= files.every((x) => x.look);
    for (const { name } of files.slice(0, nested)) { const at = name.lastIndexOf('/'); found(name.slice(0, at), [[name.slice(at + 1), 'other']]); }
    for (const [of, held] of others) found(of, held);
  };
  return {
    listed: (of, held) => { folders.set(of, held); },
    more: (part) => {
      waiting.push(...partsOf(part));
      count += part.files.length + part.folders.length;
      if (count < many) return;
      taking ??= new Taking({ root, reads: REVISION, copies: COPIES, settledMs, tells: tellsOf(folder), got: take });
      taking.add(waiting);
      waiting = [];
    },
    // When a part was lost, the threads have forgotten how the others stood, and cannot say that they are the same.
    end: async () => { const all = !!await taking?.end(); sure &&= all; return all; },
    get again() {
      if (!taking || !sure) { taking?.forget(); return undefined; }
      const { again } = taking;
      return async () => {
        const now = new Map<string, Entry[]>();
        const [same] = await Promise.all([again.call(taking), ...[...folders.keys()].map(async (of) => { now.set(of, await list(of)); })]);
        return same && standing(now) === standing(folders);
      };
    },
  };
}
