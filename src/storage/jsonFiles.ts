import { same } from '../core/diff';
import type { Project } from '../core/model/types';
import { assertStorable, isOptional, isShared, PROJECT_KEYS, ProjectFileError, readProject, STORED_KEYS } from './checked';
import { INTEGRATION } from './integrationFiles';
import { doubledKey, unmerged } from './jsonText';
import { likeStored } from './keyOrder';
import { allPlaces, CHANGES_FILE, formFor, hasFilesOf, isFile, isFolder, isRecords, LAYOUT, layoutOf, POLICY_FILE, prefixOf, PROJECT_FILE, type Form, type Held, type Layout, type Obj, type Place, type RecordsPlace } from './layout';
import { designOf } from '../core/stored/migrate';
import { blocksInOrder } from '../core/stored/blocksInOrder';
import { INTEGRATION_KEYS } from '../core/bindings/data';
import { PLACES_FILE, readPlaces } from './blockFiles';
import { markKeys, PEOPLE_FILE, readPeople, writePeople } from './peopleFile';
import { holdsDiscretes, needWords, NEEDS_FROM, readNeeds } from './newerForms';
import { plainText } from './recordFiles';
import { backAgain, stillRemoved, REMOVED } from './removedFiles';
import type { StoredProject } from '../core/stored/storedProject';
import { DESIGN_KEYS, describe, INSTANCE_KEYS } from '../core/stored/validate';

export { ProjectFileError };

/**
 * Maps a project to a set of JSON files and back. Pure: no file access here,
 * so it is shared by the extension, tests and any script that reads the files.
 * Which file holds what is in layout.ts.
 */

/** The files directly in the folder, with the project keys each holds. */
export const FILES: Record<string, string[]> = Object.fromEntries(LAYOUT.places.flatMap((p) => (!isFile(p) || p.committed ? [] : [[p.file, [...p.keys]]])));

/**
 * Version of the stored form, kept as `formatVersion` at the top of
 * project.json. A folder without one was written before versions were
 * recorded, and counts as version 1.
 *
 * Goes up by one when an extension that knows only the version before would
 * misread the folder, or harm it by saving:
 *  - a stored value moves, is renamed, or changes its meaning, unit or type;
 *  - a new value has to be kept in step with others that such an extension
 *    can edit, so that it would leave the two contradicting each other.
 * Stays the same when a value is added that can be ignored: every version
 * from this one on keeps what it does not know (see `ontoStored`).
 *
 * Whatever else changes, the number stays in this place under this name, so
 * that every version can find it. Version 0.0.15 and earlier do not look at
 * it; keeping those out takes a file they cannot read.
 *
 * 2: devices have a permanent ID, and everything refers to devices and buses by ID and no longer by name.
 * 3: a file for each commit and each release, and the committed design split like the working files. The records are as in 2.
 * 4: what a message is stands once, in a definition, and each LRU that sends it has an instance. A file for each of these records and for each device.
 * 5: a file of flight software variables for each LRU, and a variable can state a unit of its own, its physical path, or that it has none. A version that does not know the unit would take the variable to be in the ICD unit, and one that does not know paths would take two variables for one.
 * 6: a flight software variable can be one of a discrete, with `discreteId` in place of the signal. Earlier versions need a signal in each and would not open the folder, without saying why. The files are those of 5, and a folder without such a variable stays in 5 (`formFor`).
 * 7: `needs` says by name what is in the folder that earlier versions do not know, such as a release policy (newerForms.ts). What comes next is another name and no other number. A folder that needs none stays in 5 or 6.
 */
export const FORMAT = LAYOUT.format;
const FORMAT_KEY = 'formatVersion';
const NEEDS_KEY = 'needs';
/** The beginning of project.json. */
export const formKeys = ({ format, needs }: Form): Obj => ({ [FORMAT_KEY]: format, ...(format < NEEDS_FROM ? {} : { [NEEDS_KEY]: needs }) });
/** Integration data keeps its marks in its own files, and a folder without any has no place for it in people.json. The same holds for the needs for sources (#406). */
export const OWN_MARKS: ReadonlySet<string> = new Set([...INTEGRATION_KEYS, 'integrationNewer', 'sourceNeeds']);

export type FileSet = Record<string, string>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
export const write = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

/** Whether a file, by its path from the data folder with "/" in it, is or was one of the workbench's own. Nothing else is ever read, written or removed. */
export function isOwn(name: string, layout: Layout = LAYOUT): boolean {
  let own = owners.get(layout);
  if (!own) {
    const places = allPlaces(layout);
    // The forms have most places in common, and this is asked of every file.
    const same = (a: Place, b: Place) => !isFile(a) && !isFile(b) && a.owns === b.owns && prefixOf(a) === prefixOf(b) && (isFolder(a) ? a.folder : '') === (isFolder(b) ? b.folder : '');
    const different = places.filter((p, i) => !isFile(p) && places.findIndex((x) => same(x, p)) === i);
    owners.set(layout, own = { files: new Set(places.filter(isFile).map((p) => p.file)), places: different });
  }
  return own.files.has(name) || own.places.some((p) => holds(p, name));
}
const owners = new WeakMap<Layout, { files: ReadonlySet<string>; places: Place[] }>();
/** The name of a file within a place of records, or undefined when it is not of that place. */
export const within = (p: RecordsPlace & Place, name: string) => { const at = prefixOf(p); return name.startsWith(at) && p.owns(name.slice(at.length)) ? name.slice(at.length) : undefined; };
export const holds = (p: Place, name: string) => (isRecords(p) ? within(p, name) !== undefined : isFolder(p) ? name.startsWith(`${p.folder}/`) && p.owns(name.slice(p.folder.length + 1)) : p.file === name);
/** Of these files, those of one place of records, by their names within it. */
export function heldBy(p: RecordsPlace & Place, files: FileSet): FileSet {
  const out: FileSet = {};
  for (const name of Object.keys(files)) { const own = within(p, name); if (own !== undefined) out[own] = files[name]; }
  return out;
}
interface Sorted { of: ReadonlyMap<Place, FileSet>; rest: string[] }
/** The same for all of these places, which takes one look at each file. `rest` are the files of none of them. */
function sorted(places: readonly Place[], files: FileSet): Sorted {
  const rest: string[] = [];
  const out = new Map<Place, FileSet>(places.filter(isRecords).map((p) => [p, {}]));
  const [own, committed] = [false, true].map((x) => [...out].filter(([p]) => !!p.committed === x) as [RecordsPlace & Place, FileSet][]);
  for (const name of Object.keys(files)) {
    const found = (name.startsWith('committed/') ? committed : own).some(([p, held]) => { const at = within(p, name); if (at !== undefined) held[at] = files[name]; return at !== undefined; });
    if (!found) rest.push(name);
  }
  return { of: out, rest };
}
/** The files of a place that are read: of one in a newer form, only those that say so. */
function readBy(p: RecordsPlace & Place, held: FileSet): string[] {
  return p.frozen?.(held) ?? Object.keys(held);
}
/** Files that are neither read, checked nor rewritten, as they are in a newer form than is known here. */
const frozenIn = (files: FileSet, layout: Layout): Set<string> => new Set(layout.places.flatMap((p) => {
  if (!isRecords(p) || !p.frozen) return [];
  const held = heldBy(p, files);
  const read = p.frozen(held);
  return read ? Object.keys(held).filter((n) => !read.includes(n)).map((n) => prefixOf(p) + n) : [];
}));

/**
 * Refuses a project that could not be read back. `stored` are the files there
 * now: a record keeps the place it has. A layout up to form 3 takes a project
 * in the form of then, by ID.
 */
export function toFiles(given: StoredProject | Project, layout: Layout = LAYOUT, stored: FileSet = {}): FileSet {
  assertStorable(given);
  const project = blocksInOrder(given as Project) as unknown as Obj;
  const shared = isShared(project);
  if (shared !== layout.places.some((p) => isRecords(p) && p !== INTEGRATION)) throw new ProjectFileError(`Format ${layout.format} of the folder cannot hold this form of the project.`);
  const committed = (project.committed ?? designOf(given as Project)) as Obj;
  const out: FileSet = {};
  const index: Obj = {};
  const known = new Set(layout.places.flatMap((p) => (!p.committed ? [] : isFolder(p) ? [p.key] : p.keys)));
  // A record in a file of its own has its mark there.
  let marks = (project.lastChanged ?? {}) as Obj;
  const inFiles = new Set<string>(layout.places.flatMap((p) => (isRecords(p) ? p.marked : [])));
  const { of } = sorted(layout.places, stored);
  for (const p of layout.places) {
    if (!isRecords(p)) continue;
    const made = p.write(p.committed ? committed : project, of.get(p)!, p.committed ? {} : marks);
    for (const [name, text] of Object.entries(made.files)) out[prefixOf(p) + name] = text;
    if (!p.committed) marks = made.marks;
  }
  // What a newer version put in the committed design has no file of its own here.
  const more = Object.fromEntries(Object.entries(committed).filter(([k]) => !known.has(k)));
  for (const p of layout.places) {
    const from = p.committed ? committed : project;
    if (isRecords(p)) continue;
    if (isFolder(p)) {
      const made = p.write((from[p.key] ?? []) as unknown[]);
      for (const [name, text] of Object.entries(made.files)) out[`${p.folder}/${name}`] = text;
      if (p.index) index[p.index] = made.index;
    } else if (p.file === PEOPLE_FILE) {
      out[p.file] = writePeople(marks, markKeys(project, (shared ? STORED_KEYS : PROJECT_KEYS).filter((k) => !OWN_MARKS.has(k)), inFiles));
    } else if (p.file !== PROJECT_FILE && !isAbsent(p, from)) {
      const extra = p.file === `committed/${PROJECT_FILE}` ? more : {};
      out[p.file] = write(p.keys.length === 1 ? from[p.keys[0]] : { ...pick(from, p.keys), ...extra });
    }
  }
  const main = layout.places.filter(isFile).find((p) => p.file === PROJECT_FILE)!;
  out[PROJECT_FILE] = write({ ...formKeys(formFor(project, layout, storedForm(stored, layout))), ...pick(project, main.keys), ...index });
  return out;
}
/** Whether a file is left out, as the project does not have the one thing that it is for. people.json is always there. */
export const isAbsent = (p: { keys: readonly string[] }, from: Obj): boolean => p.keys.length === 1 && from[p.keys[0]] === undefined && isOptional(p.keys[0]);
/** The form that the project.json of these files says, 0 without one. What cannot be read is told by whoever reads it. */
export function storedForm(stored: FileSet, layout: Layout): Form {
  try {
    if (stored[PROJECT_FILE] !== undefined) return formIn(stored[PROJECT_FILE], layout.format);
  } catch { /* As without one. */ }
  return { format: 0, needs: [] };
}
export const pick = (from: Obj, keys: readonly string[]): Obj => Object.fromEntries(keys.map((k) => [k, from[k]]));

const withoutNulls = (v: unknown) => (isObj(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null)) : v);

/** Files in which every line holds for itself, so that they are read with an unfinished Git merge in them, each in a way of its own. */
export const READ_UNFINISHED: ReadonlySet<string> = new Set([PEOPLE_FILE, PLACES_FILE]);

/** Some editors put a byte order mark at the start of a file. It means nothing here. */
function parse(name: string, text: string): unknown {
  const known = name === PEOPLE_FILE ? readPeople(text) : name === PLACES_FILE ? readPlaces(text) : undefined;
  if (known) return known;
  try {
    const value = JSON.parse(text.replace(/^\uFEFF/, '')) as unknown;
    return name === PEOPLE_FILE ? withoutNulls(value) : value;
  } catch (e) {
    throw new ProjectFileError(`${name} is not valid JSON: ${(e as Error).message}`);
  }
}

/** Throws unless this is a version of the stored form that is known here. */
export function checkFormat(version: unknown, where = `${PROJECT_FILE} at ${FORMAT_KEY}`, newest = FORMAT): void {
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw new ProjectFileError(`${where}: expected a whole number from 1 up, found ${describe(version)}.`);
  if (version > newest) throw new ProjectFileError(`The data is in format ${version}, written by a newer version of ICD Workbench. This version knows formats up to ${newest}, so it leaves the data alone. Update the extension to open it.`);
}

/** Checks the version of one file's text. Only project.json carries it. Gives that version. */
export function checkFileFormat(name: string, text: string, newest = FORMAT): number | undefined {
  if (name !== PROJECT_FILE) return undefined;
  return formIn(text, newest).format;
}
/** The form that a text of project.json says. Throws unless all of it is known here: the number, and each name in the list. */
function formIn(text: string, newest: number): Form {
  const value = parse(PROJECT_FILE, text);
  if (!isObj(value)) return { format: 1, needs: [] };
  if (FORMAT_KEY in value) checkFormat(value[FORMAT_KEY], undefined, newest);
  const format = FORMAT_KEY in value ? value[FORMAT_KEY] as number : 1;
  // Whoever asks for any number at all only wants to know which one it is.
  return { format, needs: newest === Infinity ? [] : readNeeds(value[NEEDS_KEY], format, `${PROJECT_FILE} at ${NEEDS_KEY}`) };
}
/** The number that these files say. */
export const formatOf = (files: FileSet): number | undefined => (files[PROJECT_FILE] === undefined ? undefined : checkFileFormat(PROJECT_FILE, files[PROJECT_FILE], Infinity));
/** The form a folder is in. One without project.json is read as the newest, which then says what is missing. */
function layoutFor(files: FileSet, newest: Layout): Layout {
  const text = files[PROJECT_FILE];
  if (text === undefined) return newest;
  const value = parse(PROJECT_FILE, text);
  if (!isObj(value)) throw new ProjectFileError(`${PROJECT_FILE} must hold an object, but holds ${describe(value)}.`);
  return layoutOf(checkFileFormat(PROJECT_FILE, text, newest.format)!, newest);
}

/** What the files hold beside the values known here, by file name. */
export type Extras = Record<string, Obj>;

/** `values` are those of the files, where they have been read already. `had` are other files, of which this is known: one with the same text holds the same. `inPlaces` is what `readFiles` found out about these files. */
export function extrasOf(files: FileSet, newest: Layout = LAYOUT, values: ReadonlyMap<string, unknown> = new Map(), had?: { files: FileSet; extras: Extras }, inPlaces?: Sorted): Extras {
  if (had?.files === files) return had.extras;
  const out: Extras = {};
  const { places, format } = layoutFor(files, newest);
  // Which values are known in a file depends on the form.
  const same = had && layoutFor(had.files, newest).format === format ? had : undefined;
  const { of } = inPlaces ?? sorted(places, files);
  for (const p of places) {
    if (!isRecords(p)) continue;
    const held = of.get(p)!;
    if (p.frozen?.(held)) continue;
    for (const name of Object.keys(held)) {
      const whole = prefixOf(p) + name;
      if (same && same.files[whole] === files[whole]) {
        if (same.extras[whole]) out[whole] = same.extras[whole];
        continue;
      }
      const value = values.get(whole);
      // The committed copy of a file that did not change since is the same object.
      const more = p.committed && value !== undefined && value === values.get(name) ? out[name] ?? {} : beside(p, name, value ?? parse(whole, files[whole]));
      if (Object.keys(more).length) out[whole] = more;
    }
  }
  const indexes = places.flatMap((p) => (isFolder(p) && p.index ? [p.index] : []));
  for (const p of places) {
    if (!isFile(p) || p.committed || p.keys.length === 1 || files[p.file] === undefined) continue;
    const value = parse(p.file, files[p.file]);
    const own = p.file === PROJECT_FILE ? [FORMAT_KEY, NEEDS_KEY, ...indexes, ...p.keys] : p.keys;
    if (isObj(value)) out[p.file] = Object.fromEntries(Object.entries(value).filter(([k]) => !own.includes(k)));
  }
  return out;
}

/** What a file of a record holds beside the record and what the workbench says of it. */
function beside(p: RecordsPlace, name: string, value: unknown): Obj {
  if (!isObj(value)) return {};
  const known = p.known(name);
  const more: Obj = {};
  for (const k of Object.keys(value)) if (!known.includes(k)) more[k] = value[k];
  return more;
}

const isJson = (text: string) => {
  try {
    JSON.parse(text.replace(/^\uFEFF/, ''));
    return true;
  } catch {
    return false;
  }
};

const equal = (a: unknown, b: unknown) => {
  if (!isObj(a) || !isObj(b)) return JSON.stringify(a) === JSON.stringify(b);
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && JSON.stringify(a[k]) === JSON.stringify(b[k]));
};

/** Of a file that is never changed: what it holds, without the checksum of its text. */
const content = (value: unknown) => { const { sum: _sum, ...rest } = value as Obj; return rest; };

/**
 * The files to write so that a project takes the place of what is stored:
 * values not known here are carried over, and a file whose content is the same
 * keeps its text, down to the layout, the line ends and the byte order mark.
 * `extras` stand in for files that are not there any more. A file of the
 * workbench that is stored and not among those given is one to remove.
 * `there` is what `extrasOf` says of the stored files, where that is known.
 */
export function ontoStored(own: FileSet, stored: FileSet | undefined, extras: Extras = {}, layout: Layout = LAYOUT, there?: Extras): FileSet {
  const kept = { ...(stored ? there ?? extrasOf(stored, layout) : extras) };
  // Of a file that this form no longer has. project.json holds what belongs to the whole project.
  for (const [name, more] of Object.entries(kept)) {
    if (name in own) continue;
    const there = kept[PROJECT_FILE] ?? {};
    kept[PROJECT_FILE] = { ...there, ...Object.fromEntries(Object.entries(more).map(([k, v]) => [k in there && !equal(there[k], v) ? `${k} (${name})` : k, v])) };
    delete kept[name];
  }
  const frozen = stored ? frozenIn(stored, layout) : new Set<string>();
  return Object.fromEntries(Object.entries(own).map(([name, text]): [string, string] => {
    const old = stored?.[name];
    if (old !== undefined && (frozen.has(name) || (!kept[name] && plainText(old) === text))) return [name, old];
    const own = recordsOf(name, layout);
    if (own && old !== undefined && fixedAs(name, old, layout) && own.p.same(own.name, old, text)) return [name, old];
    const more = kept[name] ?? {};
    const has = Object.keys(more).length > 0;
    const value = has ? { ...(JSON.parse(text) as Obj), ...more } : parse(name, text);
    if (old !== undefined) {
      const now = parse(name, old);
      // The first line of a sealed file is about the text after it, so that one stays as it was made.
      if (own && isObj(value) && !('sum' in value)) {
        const laid = (x: unknown) => own.p.format?.(own.name, x) ?? write(x);
        const like = laid(likeStored(value, now));
        // What a Git merge left in the places of blocks is read, but not kept, and neither is a place that could not be read.
        return [name, like === laid(now) && (name !== PLACES_FILE || (isJson(old) && !(now as Obj).partly)) ? old : like];
      }
      if (name === PEOPLE_FILE) {
        // Places without a mark are no reason to write. What a Git merge left in the file is read, but not kept.
        if (equal(value, now) && (!Object.keys(value as Obj).length || isJson(old))) return [name, old];
      } else if (!own && fixedAs(name, old, layout) ? equal(content(value), content(now)) : equal(value, now)) return [name, old];
    }
    return [name, has ? own?.p.format?.(own.name, value) ?? write(value) : text];
  }));
}

const recordsOf = (name: string, layout: Layout) => {
  for (const p of layout.places) { const own = isRecords(p) ? within(p, name) : undefined; if (own !== undefined) return { p: p as RecordsPlace & Place, name: own }; }
  return undefined;
};
/** What a stored file holds that is never changed any more. */
const fixedAs = (name: string, text: string, layout: Layout): string | undefined => {
  const own = recordsOf(name, layout);
  if (own) return own.p.fixed(own.name, text);
  return layout.places.filter(isFolder).find((p) => p.fixed && holds(p, name))?.fixed;
};

/** Why these files cannot take the place of what is stored: a commit, a release or a released revision would be changed or lost. */
export function fixedProblem(stored: FileSet, target: FileSet, layout: Layout = LAYOUT): string | undefined {
  for (const name of Object.keys(stored)) {
    if (stored[name] === target[name]) continue;
    const what = fixedAs(name, stored[name], layout);
    if (what) return `Nothing was written, because ${name} would be ${target[name] === undefined ? 'removed' : 'changed'}, and ${what} never is once it is stored.`;
  }
  return undefined;
}

/** Whether a file that is never changed any more says the same in this text, where only its place, its layout or the order of its fields differs. */
function saysTheSame(name: string, stored: string, next: string, layout: Layout): boolean {
  const own = recordsOf(name, layout);
  try { return own ? own.p.same(own.name, stored, next) : same(content(parse(name, stored)), content(parse(name, next))); } catch { return false; }
}
/** These files, with the text of each that is never changed any more and says the same there. */
export const withFixed = (target: FileSet, stored: FileSet, layout: Layout = LAYOUT): FileSet =>
  Object.fromEntries(Object.entries(target).map(([name, text]) => { const old = stored[name]; return [name, old !== undefined && old !== text && fixedAs(name, old, layout) && saysTheSame(name, old, text, layout) ? old : text]; }));
/** A commit, a release or a released revision of `stored` that would be gone or say something else: its file, and what it is. */
export function fixedLost(stored: FileSet, target: FileSet, layout: Layout = LAYOUT): { name: string; what: string } | undefined {
  for (const [name, old] of Object.entries(stored)) {
    const next = target[name];
    const what = next === old ? undefined : fixedAs(name, old, layout);
    if (what && (next === undefined || !saysTheSame(name, old, next, layout))) return { name, what };
  }
  return undefined;
}

const list = (names: string[]) => (names.length > 6 ? `${names.slice(0, 6).join(', ')} and ${names.length - 6} more` : names.join(', '));

/** Save is off without an edit, so there has to be one, even one that is taken back. */
const CONVERT_BY_EDIT = 'change any value and change it back, such as the description of a signal, and press Save';

/** `rest` are the files that no place of records has. Files of two forms next to each other, as when Git combined a branch from before a change of form with one from after. */
function assertOneForm(rest: string[], layout: Layout, newest: Layout): void {
  const others = rest.filter((name) => isOwn(name, newest) && !layout.places.some((p) => holds(p, name)));
  if (!others.length) return;
  if (others.includes(CHANGES_FILE)) {
    throw new ProjectFileError(`${CHANGES_FILE} is from before each commit had a file of its own, and it is next to files from after that. This comes from a Git merge of a branch that was not converted yet, and it may hold commits that are in no other file. Undo the merge (git merge --abort, or git reset --hard to the commit before it), open the older branch with this version, ${CONVERT_BY_EDIT}, then merge again.`);
  }
  // The latest form that has them all: a branch can be from before several changes of form.
  const before = Array.from({ length: Math.max(0, layout.format - 2) }, (_, i) => layoutOf(layout.format - 1 - i, newest));
  const older = before.find((x) => x.format < layout.format && others.every((name) => x.places.some((p) => holds(p, name))));
  if (older) {
    throw new ProjectFileError(`${list(others)} ${others.length === 1 ? 'is' : 'are'} from format ${older.format} of the folder, next to files in format ${layout.format}. This comes from a Git merge of a branch that was not converted yet, and what it changed is in no other file. Undo the merge (git merge --abort, or git reset --hard to the commit before it), open the older branch with this version, ${CONVERT_BY_EDIT}, then merge again.`);
  }
  throw new ProjectFileError(`${PROJECT_FILE} says that the folder is in format ${layout.format}, but ${list(others)} ${others.length === 1 ? 'is' : 'are'} from a later one. Take ${PROJECT_FILE} from the later version too, then open the folder again.`);
}

/** What the files hold, and what the user should know about how it was read. */
export interface ReadFiles { project: StoredProject; warnings: string[]; values: ReadonlyMap<string, unknown>; inPlaces: Sorted }

/** A file that was parsed before all of them were there. `laid`: its text is as the workbench lays it out. */
export interface Early { text: string; value: unknown; laid: boolean }
/** Does with one file what `readFiles` begins with, while others are still being read. Undefined when something is wrong with it, which `readFiles` then says. */
export function early(name: string, text: string): Early | undefined {
  try {
    const value = parse(name, text);
    return { text, value, laid: isLaid(name, plainText(text), value) };
  } catch {
    return undefined;
  }
}
/** Only a text that is not laid out as the workbench does it can have a key twice, and only that is worth the time to look. */
const isLaid = (name: string, plain: string, value: unknown) => READ_UNFINISHED.has(name) || plain.startsWith('{\n  "sum": ') || write(value) === plain;

/**
 * Reads a project from its files: parse, then the checks that every backend
 * shares. Throws ProjectFileError naming the file and field when the result
 * would not be safe to show. `parsed` is what `early` gave.
 */
export function readFiles(files: FileSet, newest: Layout = LAYOUT, parsed: ReadonlyMap<string, Early> = new Map()): ReadFiles {
  // A file Git left half merged cannot be read at all, not even for its format.
  const frozen = frozenIn(files, newest);
  const halfway = Object.keys(files).filter((name) => !READ_UNFINISHED.has(name) && unmerged(files[name]) && isOwn(name, newest) && !frozen.has(name)).sort((a, b) => Number(a.includes('/')) - Number(b.includes('/')));
  if (halfway.length) {
    const hint = halfway.includes(CHANGES_FILE) ? ` In ${CHANGES_FILE} keep every commit record, each one whole.`
      : halfway.some((n) => n.startsWith('committed/')) ? ' A file in "committed" holds the design as last committed: settle it the same way as the file of that name beside the folder.' : halfway.includes(POLICY_FILE) ? ` In ${POLICY_FILE} take one of the two policies as a whole: a mix of both is one that nobody chose.` : '';
    throw new ProjectFileError(`${halfway.join(', ')} ${halfway.length === 1 ? 'holds' : 'hold'} a Git merge that is not finished: both versions are there, between lines that start with <<<<<<< and >>>>>>>. Settle each place in an editor, then open the folder again.${hint}`);
  }
  // Before the rest: files in a newer form may fail every other check, and that is not what is wrong with them.
  const layout = layoutFor(files, newest);
  const inPlaces = sorted(layout.places, files);
  const { of, rest } = inPlaces;
  assertOneForm(rest, layout, newest);

  const values = new Map<string, unknown>();
  const valueOf = (name: string): unknown => {
    if (values.has(name)) return values.get(name);
    const before = parsed.get(name);
    const had = before?.text === files[name] ? before : undefined;
    const value = had ? had.value : parse(name, files[name]);
    if (!(had ? had.laid : isLaid(name, plainText(files[name]), value))) {
      const twice = doubledKey(files[name]);
      if (twice) throw new ProjectFileError(`${name} has "${twice.key}" twice in one place, the second time on line ${twice.line}. A Git merge can put two versions of one thing, or two things, together like that. Keep what is right, then open the folder again.`);
    }
    values.set(name, value);
    return value;
  };
  const raw: Obj = {};
  const committed: Obj = {};
  const warnings: string[] = [];
  const places = new Map<string, string[]>();
  const marks: Obj[] = [];
  const at = new Map<string, (key: string, path: string) => string>();
  for (const p of layout.places) {
    const into = p.committed ? committed : raw;
    if (isRecords(p)) {
      const held = readBy(p, of.get(p)!).sort().map((name): Held => { const whole = prefixOf(p) + name; return { name, text: files[whole], value: valueOf(whole) }; });
      try {
        const got = p.read(held);
        Object.assign(into, got.design);
        warnings.push(...got.warnings.map((w) => prefixOf(p) + w));
        if (!p.committed) marks.push(got.marks);
        at.set(prefixOf(p) + p.records, got.where);
      } catch (e) {
        throw new ProjectFileError(prefixOf(p) + (e as Error).message);
      }
      continue;
    }
    if (isFolder(p)) {
      const missing = p.needs.filter((n) => files[`${p.folder}/${n}`] === undefined);
      if (missing.length) throw new ProjectFileError(`${missing.map((n) => `${p.folder}/${n}`).join(', ')} is missing.`);
      const held = rest.filter((name) => holds(p, name)).sort().map((name): Held => ({ name: name.slice(p.folder.length + 1), text: files[name], value: valueOf(name) }));
      try {
        const got = p.read(held, p.index ? (valueOf(PROJECT_FILE) as Obj)[p.index] : undefined);
        into[p.key] = got.records;
        places.set(`${p.committed ? 'committed/' : ''}${p.key}`, got.places.map((x) => `${p.folder}/${x}`));
        warnings.push(...got.warnings);
      } catch (e) {
        throw e instanceof ProjectFileError ? e : new ProjectFileError((e as Error).message);
      }
      continue;
    }
    if (files[p.file] === undefined) {
      // Added after the first release, so an older folder does not have it.
      if (p.keys.length === 1 && isOptional(p.keys[0])) continue;
      throw new ProjectFileError(`${p.file} is missing.`);
    }
    const value = valueOf(p.file);
    if (p.keys.length === 1) {
      // Places alone, without a single mark, are as good as no file.
      if (p.file !== PEOPLE_FILE || !isObj(value) || Object.keys(value).length) into[p.keys[0]] = value;
      continue;
    }
    if (!isObj(value)) throw new ProjectFileError(`${p.file} must hold an object, but holds ${describe(value)}.`);
    for (const k of p.keys) {
      if (k in value) into[k] = value[k];
      else if (!isOptional(k)) throw new ProjectFileError(`${p.file} has no "${k}".`);
    }
    // The committed design may hold more, from a newer version.
    if (p.committed) for (const [k, v] of Object.entries(value)) if (!(k in committed) && !(DESIGN_KEYS as readonly string[]).includes(k) && !INSTANCE_KEYS.includes(k)) committed[k] = v;
  }
  if (layout.places.some((p) => p.committed)) raw.committed = committed;
  for (const own of marks) {
    const all = (raw.lastChanged ?? {}) as Obj;
    const later = Object.entries(own).filter(([k, m]) => !(k in all) || String((m as Obj).at) >= String((all[k] as Obj | undefined)?.at));
    if (later.length) raw.lastChanged = { ...all, ...Object.fromEntries(later) };
  }

  // A save leaves out the note of a record that is there, so this comes from a merge: one removed it, and the other changed it.
  const back = layout.places.some((p) => isRecords(p) && p.records === REMOVED.records) ? backAgain(raw) : [];
  if (back.length) {
    const left = stillRemoved(raw, back);
    warnings.push(`${list(back)} ${back.length === 1 ? 'was removed, and is' : 'were removed, and are'} in the project all the same. This comes from a Git merge in which one side removed what the other changed. Remove ${back.length === 1 ? 'it' : 'them'} again if that is what you want. Otherwise the next save keeps ${back.length === 1 ? 'it' : 'them'}.${left.length ? ` Still removed, though ${left.length === 1 ? 'it belongs' : 'they belong'} to ${back.length === 1 ? 'it' : 'them'}: ${list(left.length > 9 ? [...left.slice(0, 8), `${left.length - 8} more`] : left)}. The page “A project in Git” says how to bring ${left.length === 1 ? 'it' : 'them'} back.` : ''}`);
  }

  /** "signals.json at [3].rateHz", or "messages.json at messages[3].name" in a file that holds several collections. */
  const where = (key: string, path: string, of: 'committed' | undefined = undefined): string => {
    if (key === 'committed' && 'committed' in raw && raw.committed === committed) {
      const [, inner, rest] = /^([^.[]*)\.?(.*)$/.exec(path)!;
      return where(inner, rest, 'committed');
    }
    const p = layout.places.find((x) => !!x.committed === !!of && (isFolder(x) ? x.key === key : x.keys.includes(key)));
    if (!p) return key;
    if (isRecords(p)) return prefixOf(p) + at.get(prefixOf(p) + p.records)!(key, path);
    if (isFolder(p)) {
      const [, n, rest] = /^\[(\d+)\](.*)$/.exec(path) ?? [];
      return n === undefined ? `${p.folder} at ${path}` : `${places.get(`${of ? 'committed/' : ''}${key}`)![Number(n)]}${rest}`;
    }
    const field = p.keys.length === 1 ? path : path && !path.startsWith('[') ? `${key}.${path}` : key + path;
    return field ? `${p.file} at ${field}` : p.file;
  };
  return { project: readProject(raw, where), warnings, values, inPlaces };
}

export const fromFiles = (files: FileSet, newest: Layout = LAYOUT): StoredProject => readFiles(files, newest).project;

export const sameFiles = (a: FileSet, b: FileSet) => a === b || (Object.keys(a).every((name) => a[name] === b[name]) && Object.keys(b).every((name) => a[name] !== undefined || b[name] === undefined));

/** The form that has a place for a variable of a discrete. */
const DISCRETES_FROM = 6;
/** What the save of this project does to a folder in this form, beside storing the project. Nothing when it stays in its form. */
export function conversionOf(projectText: string, layout: Layout = LAYOUT, project: object = {}): string | undefined {
  const stored = formIn(projectText, layout.format);
  const next = formFor(project, layout, stored);
  const [from, to] = [stored.format, next.format];
  const added = next.needs.filter((n) => !stored.needs.includes(n)).map((n) => needWords(n).what);
  if (from >= to && !added.length) return undefined;
  if (hasFilesOf(layout, from)) {
    const what = [...(from < DISCRETES_FROM && holdsDiscretes(project) ? ['a flight software variable of a discrete'] : []), ...added];
    const step = from < to ? `The folder is in format ${from}, which has no place for ${what.length > 1 ? 'them' : 'one'}, and this save brings it to format ${to}.` : 'This save writes that down in the folder.';
    return `This project now holds ${what.join(' and ')}. ${step} Nothing in the project is lost or changed by it.\n\nEarlier versions can no longer open the folder, so everybody on the project has to update.`;
  }
  const manyFiles = from < 4;
  return `The folder is in format ${from}, from an earlier version of ICD Workbench, and this save brings it to format ${to}${added.length ? `, as the project now holds ${added.join(' and ')}` : ''}. Nothing in the project is lost or changed by it. ${manyFiles ? 'Each commit, release, LRU and message then has a file of its own, so that the work of two people merges in Git. What a message is, and the LRU that sends it, are kept apart. ' : ''}The flight software variables of each LRU ${manyFiles ? '' : 'then '}have a file of their own, so that two people can add variables to different LRUs and merge in Git, and a variable can state its unit.\n\nEarlier versions can no longer open the folder, so everybody on the project has to update. If there are Git branches still to be merged, merge them first, then save.${manyFiles ? ' This one save takes longer than others: some seconds with 200 messages, and about a minute or more for a very large project.' : ''}`;
}
