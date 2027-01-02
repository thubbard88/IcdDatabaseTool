import { constants, type Dirent, type Stats } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { BlockSettings } from '../core/model/types';
import { readRequirements, type SourceFile } from '../core/requirementsList/list';
import { levelProblems, rulesOf, type RequirementRead } from '../core/requirementsList/report';
import { LISTED, Problems, type Problem } from '../core/requirementsList/types';

/**
 * Reads the requirement files that a project names, for the host of the editor and for the command line alike (#444).
 *
 * The patterns come with the project, which can be one that somebody else wrote. So nothing outside the project folder is
 * ever read: no absolute path, no "..", and no link that leads out. It never writes, and never throws.
 */

/**
 * The folder that the entries are relative to, and that nothing leads out of. THE ONE PLACE where that is decided: the
 * reading, the command line and the watcher of the host go by it. ".." in an entry is refused in any case.
 */
export const requirementRoot = (projectFolder: string): string => projectFolder;

export interface Limits {
  /** Entries of the setting. */
  entries: number;
  /** Files that are read. */
  files: number;
  /** Bytes of one file, and of all files together. */
  bytes: number;
  total: number;
  /** Files and folders that are looked at, each time that one is reached. */
  looked: number;
  /** Folders inside folders. */
  depth: number;
}
export const LIMITS: Limits = { entries: 1000, files: 500, bytes: 5 * 1024 * 1024, total: 32 * 1024 * 1024, looked: 100_000, depth: 32 };

const KNOWN = /\.(csv|sdoc)$/i;
const NAMED = 5;
const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const codeOf = (e: unknown) => (e as NodeJS.ErrnoException).code ?? 'unknown fault';
const inside = (root: string, at: string) => { const way = path.relative(root, at); return way !== '..' && !way.startsWith(`..${path.sep}`) && !path.isAbsolute(way); };
const leadsOut = (name: string) => `${name} is a link that leads out of the project folder. It is not read.`;
const some = (names: string[]) => `${names.slice(0, NAMED).join(', ')}${names.length > NAMED ? ` and ${names.length - NAMED} more` : ''}`;

/** The parts of a pattern, or why it is refused. */
function partsOf(pattern: string): string[] | string {
  const plain = pattern.replaceAll('\\', '/');
  if (plain.startsWith('/') || /^[A-Za-z]:/.test(plain)) return `"${pattern}" is not relative to the project folder. Nothing is read for it.`;
  const parts = plain.split('/').filter((x) => x !== '' && x !== '.');
  if (parts.includes('..')) return `"${pattern}" leads out of the project folder with "..". Nothing is read for it.`;
  if (!pattern.trim()) return 'One of the entries for requirement files is empty.';
  // Two ** in a row say what one says, and would be gone through again and again.
  return parts.filter((x, i) => x !== '**' || parts[i - 1] !== '**');
}

/** Takes the first place for each piece between two *. With a regular expression, many * in one name can take years. */
const nameFits = (part: string) => {
  const [start, ...pieces] = part.split('*');
  const end = pieces.pop() ?? '';
  return (name: string) => {
    if (name.startsWith('.') || name.length < start.length + end.length || !name.startsWith(start) || !name.endsWith(end)) return false;
    let at = start.length;
    for (const piece of pieces) {
      const found = name.indexOf(piece, at);
      if (found < 0) return false;
      at = found + piece.length;
    }
    return at <= name.length - end.length;
  };
};

/** A file or folder below the project folder. `real` is where it really is. */
interface Place { name: string; real: string; dir: boolean }

/** Goes through the folders for the patterns. What cannot be done is said once. */
class Walk {
  readonly found = new Map<string, Place>();
  readonly troubles = new Map<string, Problem>();
  private readonly listed = new Map<string, Dirent[]>();
  private looked = 0;
  /** The limit of names is reached: nothing more is looked for. */
  get stopped(): boolean { return this.looked > this.limits.looked; }

  constructor(private readonly root: string, private readonly limits: Limits) {}

  say(file: string, text: string): void {
    this.troubles.set(`${file}\n${text}`, { file, line: 0, text });
  }

  private async list(dir: Place): Promise<Dirent[]> {
    const had = this.listed.get(dir.real);
    if (had) return had;
    let entries: Dirent[] = [];
    try {
      entries = await fs.readdir(dir.real, { withFileTypes: true });
      // Looked at after the reading: a folder can become a link at any moment.
      if (!inside(this.root, await fs.realpath(dir.real))) { entries = []; this.say(dir.name, leadsOut(dir.name)); }
    } catch (e) {
      this.say(dir.name, `${dir.name || 'The project folder'} cannot be read (${codeOf(e)}).`);
    }
    entries.sort((a, b) => byCode(a.name, b.name));
    this.listed.set(dir.real, entries);
    return entries;
  }

  /** What an entry of a folder is. Undefined when it may not or cannot be read. */
  private async at(dir: Place, e: Dirent): Promise<Place | undefined> {
    // Counted here and not by folder: links can lead to one folder by very many ways.
    if ((this.looked += 1) > this.limits.looked) {
      this.say('', `The patterns lead to more than ${this.limits.looked} files and folders. The search stopped, so files can be missing. Name narrower folders.`);
      return undefined;
    }
    const name = dir.name ? `${dir.name}/${e.name}` : e.name;
    let real = path.join(dir.real, e.name);
    try {
      let stats: Stats | Dirent = e;
      if (e.isSymbolicLink()) {
        real = await fs.realpath(real);
        if (!inside(this.root, real)) { this.say(name, leadsOut(name)); return undefined; }
        stats = await fs.stat(real);
      }
      // A pipe or a device could make the reading wait for ever.
      if (!stats.isFile() && !stats.isDirectory()) { this.say(name, `${name} is not a file or a folder. It is not read.`); return undefined; }
      return { name, real, dir: stats.isDirectory() };
    } catch (x) {
      this.say(name, `${name} cannot be read (${codeOf(x)}).`);
      return undefined;
    }
  }

  /** `above`: the folders on the way here, so that a link to one of them is not followed round and round. */
  async walk(here: Place, parts: string[], above: ReadonlySet<string>, hits: { n: number }, done: Set<string>): Promise<void> {
    const state = `${here.name}\n${parts.length}`;
    if (done.has(state)) return;
    done.add(state);
    const [part, ...rest] = parts;
    if (part === undefined && !here.dir) { hits.n += 1; this.found.set(here.name, here); return; }
    if (!here.dir || above.has(here.real)) return;
    if (above.size >= this.limits.depth) { this.say(here.name, `${here.name} is more than ${this.limits.depth} folders deep. It is not read.`); return; }
    const below = new Set(above).add(here.real);
    const go = async (e: Dirent, next: string[]) => {
      const place = await this.at(here, e);
      if (place) await this.walk(place, next, below, hits, done);
    };
    const entries = await this.list(here);
    if (part === undefined) {
      // A folder that is named, or that a pattern leads to: every requirement file in it and below it.
      for (const e of entries) if (!e.name.startsWith('.') && (!e.isFile() || KNOWN.test(e.name))) await go(e, []);
    } else if (part === '**') {
      await this.walk(here, rest, above, hits, done);
      for (const e of entries) if (!e.name.startsWith('.') && !e.isFile()) await go(e, parts);
    } else if (part.includes('*')) {
      const fits = nameFits(part);
      for (const e of entries) if (fits(e.name) && (rest.length || !e.isFile() || KNOWN.test(e.name))) await go(e, rest);
    } else {
      const e = entries.find((x) => x.name === part);
      if (e) await go(e, rest);
    }
  }
}

/** Without waiting for a pipe, and not through a link: what was looked at can be something else by now. Windows has neither flag. */
const OPEN = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0);

/** The bytes of an open file, and at most one more than `most`: a file can grow while it is read. */
async function bytesOf(handle: fs.FileHandle, size: number, most: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let had = 0;
  while (had <= most) {
    const part = Buffer.allocUnsafe(Math.min(Math.max(size + 1 - had, 64 * 1024), most + 1 - had, 1024 * 1024));
    const { bytesRead } = await handle.read(part, 0, part.length, null);
    if (!bytesRead) break;
    parts.push(part.subarray(0, bytesRead));
    had += bytesRead;
  }
  return Buffer.concat(parts);
}

/** The text of one file, or why there is none. `large`: its size, when it has more than `most` bytes. */
async function textOf(root: string, file: Place, most: number): Promise<{ text: string; bytes: number } | { why: string } | { large: number }> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file.real, OPEN);
    const open = await handle.stat({ bigint: true });
    if (!open.isFile()) return { why: `${file.name} is not a file or a folder. It is not read.` };
    // A folder on the way can have become a link since it was looked at. So it is asked where the file is that is open now.
    const real = await fs.realpath(file.real);
    if (!inside(root, real)) return { why: leadsOut(file.name) };
    const there = await fs.stat(real, { bigint: true });
    if (there.ino !== open.ino || there.dev !== open.dev) return { why: `${file.name} was replaced while it was read. It is not read.` };
    const size = Number(open.size);
    if (size > most) return { large: size };
    const bytes = await bytesOf(handle, size, most);
    if (bytes.length > most) return { large: bytes.length };
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), bytes: bytes.length };
    } catch {
      return { why: `${file.name} is not UTF-8 text. It is not read. Save it as UTF-8.` };
    }
  } catch (e) {
    return { why: `${file.name} cannot be read (${codeOf(e)}).` };
  } finally {
    await handle?.close().catch(() => {});
  }
}

export async function readRequirementFiles(folder: string, settings: BlockSettings, limits: Limits = LIMITS): Promise<RequirementRead> {
  const now = new Date().toISOString();
  let root: string;
  try {
    root = await fs.realpath(requirementRoot(folder));
  } catch (e) {
    const text = `The project folder cannot be read (${codeOf(e)}), so no requirement file was read.`;
    return { files: [], at: now, problems: [{ file: '', line: 0, text }], incomplete: true };
  }
  const walk = new Walk(root, limits);
  const entries = settings.requirementFiles ?? [];
  if (entries.length > limits.entries) walk.say('', `The setting has ${entries.length} entries, and only the first ${limits.entries} are looked at. Name folders in place of files.`);
  for (const pattern of entries.slice(0, limits.entries)) {
    if (walk.stopped) break;
    const parts = partsOf(pattern);
    if (typeof parts === 'string') { walk.say('', parts); continue; }
    const hits = { n: 0 };
    const before = walk.troubles.size;
    await walk.walk({ name: '', real: root, dir: true }, parts, new Set(), hits, new Set());
    // Where something was said already, that is the reason.
    if (!hits.n && walk.troubles.size === before) walk.say('', `"${pattern}" fits no .csv or .sdoc file in the project folder.`);
  }

  // One file that two names lead to is read once.
  const seen = new Set<string>();
  const wanted = [...walk.found.values()].sort((a, b) => byCode(a.name, b.name)).filter((f) => !seen.has(f.real) && seen.add(f.real));
  if (wanted.length > limits.files) {
    walk.say('', `${wanted.length} files fit, and at most ${limits.files} are read. Not read: ${some(wanted.slice(limits.files).map((f) => f.name))}.`);
  }
  const sources: SourceFile[] = [];
  let total = 0;
  const over: string[] = [];
  for (const file of wanted.slice(0, limits.files)) {
    const got = await textOf(root, file, Math.min(limits.bytes, limits.total - total));
    if ('text' in got) { total += got.bytes; sources.push({ file: file.name, text: got.text }); }
    else if ('why' in got) walk.say(file.name, got.why);
    else if (got.large > limits.bytes) walk.say(file.name, `${file.name} is larger than ${limits.bytes} bytes. It is not read.`);
    else over.push(file.name);
  }
  if (over.length) walk.say('', `The requirement files are larger than ${limits.total} bytes together. Not read: ${some(over)}.`);

  const rules = rulesOf(settings);
  const list = readRequirements(sources, rules);
  // A file of another kind, named by itself, is not read either.
  const other = sources.filter((s) => !KNOWN.test(s.file));
  const listed = new Problems(LISTED.all);
  for (const p of [...walk.troubles.values(), ...list.problems, ...(sources.length ? levelProblems(list, rules) : [])]) listed.add(p);
  const problems = listed.all();
  const files = sources.filter((s) => !other.includes(s)).map((s) => s.file);
  return {
    ...(files.length ? { list: { ...list, problems } } : {}),
    files, at: now, problems, incomplete: walk.troubles.size > 0 || other.length > 0 || !!list.cut,
  };
}
