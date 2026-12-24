import type { Project } from '../model/types';
import { isOptional, PROJECT_KEYS, ProjectFileError, readProject, storable } from './checked';
import { doubledKey, unmerged } from './jsonText';
import { allPlaces, CHANGES_FILE, isFolder, LAYOUT, layoutOf, PROJECT_FILE, type FilePlace, type FolderPlace, type Held, type Layout, type Obj, type Place } from './layout';
import { designOf } from './migrate';
import { markKeys, PEOPLE_FILE, readPeople, writePeople } from './peopleFile';
import { plainText } from './recordFiles';
import { DESIGN_KEYS, describe } from './validate';

export { ProjectFileError };

/**
 * Maps a project to a set of JSON files and back. Pure: no file access here,
 * so it is shared by the extension, tests and any script that reads the files.
 * Which file holds what is in layout.ts.
 */

/** The files directly in the folder, with the project keys each holds. */
export const FILES: Record<string, string[]> = Object.fromEntries(LAYOUT.places.flatMap((p) => (isFolder(p) || p.committed ? [] : [[p.file, [...p.keys]]])));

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
 */
export const FORMAT = LAYOUT.format;
const FORMAT_KEY = 'formatVersion';

export type FileSet = Record<string, string>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const write = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

/** Whether a file, by its path from the data folder with "/" in it, is or was one of the workbench's own. Nothing else is ever read, written or removed. */
export function isOwn(name: string, layout: Layout = LAYOUT): boolean {
  const cut = name.lastIndexOf('/');
  return allPlaces(layout).some((p) => (isFolder(p) ? cut >= 0 && name.slice(0, cut) === p.folder && p.owns(name.slice(cut + 1)) : p.file === name));
}
const holds = (p: Place, name: string) => (isFolder(p) ? name.startsWith(`${p.folder}/`) && p.owns(name.slice(p.folder.length + 1)) : p.file === name);

/** Refuses a project that could not be read back. */
export function toFiles(given: Project, layout: Layout = LAYOUT): FileSet {
  const project = storable(given) as unknown as Obj;
  const committed = (project.committed ?? designOf(project as unknown as Project)) as Obj;
  const out: FileSet = {};
  const index: Obj = {};
  const known = new Set(layout.places.flatMap((p) => (!p.committed ? [] : isFolder(p) ? [p.key] : p.keys)));
  // What a newer version put in the committed design has no file of its own here.
  const more = Object.fromEntries(Object.entries(committed).filter(([k]) => !known.has(k)));
  for (const p of layout.places) {
    const from = p.committed ? committed : project;
    if (isFolder(p)) {
      const made = p.write((from[p.key] ?? []) as unknown[]);
      for (const [name, text] of Object.entries(made.files)) out[`${p.folder}/${name}`] = text;
      if (p.index) index[p.index] = made.index;
    } else if (p.file === PEOPLE_FILE) {
      out[p.file] = writePeople((project.lastChanged ?? {}) as Obj, markKeys(project, PROJECT_KEYS));
    } else if (p.file !== PROJECT_FILE) {
      const extra = p.file === `committed/${PROJECT_FILE}` ? more : {};
      out[p.file] = write(p.keys.length === 1 ? from[p.keys[0]] : { ...pick(from, p.keys), ...extra });
    }
  }
  const main = layout.places.find((p): p is FilePlace & Place => !isFolder(p) && p.file === PROJECT_FILE)!;
  out[PROJECT_FILE] = write({ [FORMAT_KEY]: layout.format, ...pick(project, main.keys), ...index });
  return out;
}
const pick = (from: Obj, keys: readonly string[]): Obj => Object.fromEntries(keys.map((k) => [k, from[k]]));

const withoutNulls = (v: unknown) => (isObj(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null)) : v);

/** Some editors put a byte order mark at the start of a file. It means nothing here. */
function parse(name: string, text: string): unknown {
  const people = name === PEOPLE_FILE ? readPeople(text) : undefined;
  if (people) return people;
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
  const value = parse(name, text);
  if (!isObj(value) || !(FORMAT_KEY in value)) return 1;
  checkFormat(value[FORMAT_KEY], undefined, newest);
  return value[FORMAT_KEY] as number;
}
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

export function extrasOf(files: FileSet, newest: Layout = LAYOUT): Extras {
  const out: Extras = {};
  const { places } = layoutFor(files, newest);
  const indexes = places.flatMap((p) => (isFolder(p) && p.index ? [p.index] : []));
  for (const p of places) {
    if (isFolder(p) || p.committed || p.keys.length === 1 || files[p.file] === undefined) continue;
    const value = parse(p.file, files[p.file]);
    const own = p.file === PROJECT_FILE ? [FORMAT_KEY, ...indexes, ...p.keys] : p.keys;
    if (isObj(value)) out[p.file] = Object.fromEntries(Object.entries(value).filter(([k]) => !own.includes(k)));
  }
  return out;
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
 */
export function ontoStored(own: FileSet, stored: FileSet | undefined, extras: Extras = {}, layout: Layout = LAYOUT): FileSet {
  const kept = { ...(stored ? extrasOf(stored, layout) : extras) };
  // Of a file that this form no longer has. project.json holds what belongs to the whole project.
  for (const [name, more] of Object.entries(kept)) {
    if (name in own) continue;
    const there = kept[PROJECT_FILE] ?? {};
    kept[PROJECT_FILE] = { ...there, ...Object.fromEntries(Object.entries(more).map(([k, v]) => [k in there && !equal(there[k], v) ? `${k} (${name})` : k, v])) };
    delete kept[name];
  }
  return Object.fromEntries(Object.entries(own).map(([name, text]): [string, string] => {
    const more = kept[name] ?? {};
    const has = Object.keys(more).length > 0;
    const old = stored?.[name];
    if (old !== undefined && !has && plainText(old) === text) return [name, old];
    const value = has ? { ...(JSON.parse(text) as Obj), ...more } : parse(name, text);
    if (old !== undefined) {
      const now = parse(name, old);
      if (name === PEOPLE_FILE) {
        // Places without a mark are no reason to write. What a Git merge left in the file is read, but not kept.
        if (!Object.keys(value as Obj).length || (equal(value, now) && isJson(old))) return [name, old];
      } else if (fixedAs(name, layout) ? equal(content(value), content(now)) : equal(value, now)) return [name, old];
    }
    return [name, has ? write(value) : text];
  }));
}

const fixedAs = (name: string, layout: Layout) => layout.places.find((p): p is FolderPlace & Place => isFolder(p) && !!p.fixed && holds(p, name))?.fixed;

/** Why these files cannot take the place of what is stored: a commit or a release would be changed or lost. */
export function fixedProblem(stored: FileSet, target: FileSet, layout: Layout = LAYOUT): string | undefined {
  for (const name of Object.keys(stored)) {
    const what = fixedAs(name, layout);
    if (what && stored[name] !== target[name]) return `Nothing was written, because ${name} would be ${target[name] === undefined ? 'removed' : 'changed'}, and ${what} never is once it is stored.`;
  }
  return undefined;
}

const list = (names: string[]) => (names.length > 6 ? `${names.slice(0, 6).join(', ')} and ${names.length - 6} more` : names.join(', '));

/** Files of two forms next to each other, as when Git combined a branch from before a change of form with one from after. */
function assertOneForm(files: FileSet, layout: Layout, newest: Layout): void {
  const others = Object.keys(files).filter((name) => isOwn(name, newest) && !layout.places.some((p) => holds(p, name)));
  if (!others.length) return;
  if (others.includes(CHANGES_FILE)) {
    throw new ProjectFileError(`${CHANGES_FILE} is from before each commit had a file of its own, and it is next to files from after that. This comes from a Git merge of a branch that was not converted yet, and it may hold commits that are in no other file. Undo the merge (git merge --abort, or git reset --hard to the commit before it), open the older branch with this version and save it, then merge again.`);
  }
  throw new ProjectFileError(`${PROJECT_FILE} says that the folder is in format ${layout.format}, but ${list(others)} ${others.length === 1 ? 'is' : 'are'} from a later one. Take ${PROJECT_FILE} from the later version too, then open the folder again.`);
}

/** What the files hold, and what the user should know about how it was read. */
export interface ReadFiles { project: Project; warnings: string[] }

/**
 * Reads a project from its files: parse, then the checks that every backend
 * shares. Throws ProjectFileError naming the file and field when the result
 * would not be safe to show.
 */
export function readFiles(files: FileSet, newest: Layout = LAYOUT): ReadFiles {
  // A file Git left half merged cannot be read at all, not even for its format.
  const halfway = Object.keys(files).filter((name) => name !== PEOPLE_FILE && isOwn(name, newest) && unmerged(files[name])).sort((a, b) => Number(a.includes('/')) - Number(b.includes('/')));
  if (halfway.length) {
    const hint = halfway.includes(CHANGES_FILE) ? ` In ${CHANGES_FILE} keep every commit record, each one whole.`
      : halfway.some((n) => n.startsWith('committed/')) ? ' A file in "committed" holds the design as last committed: settle it the same way as the file of that name beside the folder.' : '';
    throw new ProjectFileError(`${halfway.join(', ')} ${halfway.length === 1 ? 'holds' : 'hold'} a Git merge that is not finished: both versions are there, between lines that start with <<<<<<< and >>>>>>>. Settle each place in an editor, then open the folder again.${hint}`);
  }
  // Before the rest: files in a newer form may fail every other check, and that is not what is wrong with them.
  const layout = layoutFor(files, newest);
  assertOneForm(files, layout, newest);

  const values = new Map<string, unknown>();
  const valueOf = (name: string): unknown => {
    if (values.has(name)) return values.get(name);
    const value = parse(name, files[name]);
    // Only a text that is not laid out as the workbench does it can have a key twice, and only that is worth the time to look.
    if (name !== PEOPLE_FILE && !plainText(files[name]).startsWith('{\n  "sum": ') && write(value) !== plainText(files[name])) {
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
  for (const p of layout.places) {
    const into = p.committed ? committed : raw;
    if (isFolder(p)) {
      const missing = p.needs.filter((n) => files[`${p.folder}/${n}`] === undefined);
      if (missing.length) throw new ProjectFileError(`${missing.map((n) => `${p.folder}/${n}`).join(', ')} is missing.`);
      const held = Object.keys(files).filter((name) => holds(p, name)).sort().map((name): Held => ({ name: name.slice(p.folder.length + 1), text: files[name], value: valueOf(name) }));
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
      if (p.keys.length === 1 && isOptional(p.keys[0] as keyof Project)) continue;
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
      else if (!isOptional(k as keyof Project)) throw new ProjectFileError(`${p.file} has no "${k}".`);
    }
    // The committed design may hold more, from a newer version.
    if (p.committed) for (const [k, v] of Object.entries(value)) if (!(k in committed) && !(DESIGN_KEYS as readonly string[]).includes(k)) committed[k] = v;
  }
  if (layout.places.some((p) => p.committed)) raw.committed = committed;

  /** "signals.json at [3].rateHz", or "messages.json at messages[3].name" in a file that holds several collections. */
  const where = (key: string, path: string, of: 'committed' | undefined = undefined): string => {
    if (key === 'committed' && 'committed' in raw && raw.committed === committed) {
      const [, inner, rest] = /^([^.[]*)\.?(.*)$/.exec(path)!;
      return where(inner, rest, 'committed');
    }
    const p = layout.places.find((x) => !!x.committed === !!of && (isFolder(x) ? x.key === key : x.keys.includes(key)));
    if (!p) return key;
    if (isFolder(p)) {
      const [, n, rest] = /^\[(\d+)\](.*)$/.exec(path) ?? [];
      return n === undefined ? `${p.folder} at ${path}` : `${places.get(`${of ? 'committed/' : ''}${key}`)![Number(n)]}${rest}`;
    }
    const at = p.keys.length === 1 ? path : path && !path.startsWith('[') ? `${key}.${path}` : key + path;
    return at ? `${p.file} at ${at}` : p.file;
  };
  return { project: readProject(raw, where), warnings };
}

export const fromFiles = (files: FileSet, newest: Layout = LAYOUT): Project => readFiles(files, newest).project;

export const sameFiles = (a: FileSet, b: FileSet) => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((name) => a[name] === b[name]);

/** What the next save does to a folder in this form, beside storing the project. Nothing when it is in the newest. */
export function conversionOf(projectText: string, layout: Layout = LAYOUT): string | undefined {
  const from = checkFileFormat(PROJECT_FILE, projectText, layout.format)!;
  if (from >= layout.format) return undefined;
  return `The folder is in format ${from}, from an earlier version of ICD Workbench, and this save brings it to format ${layout.format}. Nothing in the project is lost or changed by it. Each commit and each release then has a file of its own, so that the work of two people merges in Git.\n\nEarlier versions can no longer open the folder, so everybody on the project has to update. If there are Git branches still to be merged, merge them first, then save.`;
}
