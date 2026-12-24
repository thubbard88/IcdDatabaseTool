import type { Project } from '../webview/model/types';
import { migrate } from './migrate';
import { refusal, storeProblems } from './storable';
import { describe, shapeProblems } from './validate';

/**
 * Maps a project to a set of JSON files and back. Pure: no file access here,
 * so it is shared by the extension, tests and any script that reads the files.
 *
 * One file per collection keeps git diffs small and lets a table-per-file SQL
 * connector mirror the same split.
 */

type Key = keyof Project;

/** File name → the project keys it holds. A single key is stored bare; several as an object. */
export const FILES: Record<string, Key[]> = {
  'project.json': ['baselineLabel', 'baseline', 'nextRelease', 'approvals', 'commitDraft', 'samplingMethods', 'deviceTypes', 'dispositions', 'removedIds'],
  'signals.json': ['signals'],
  'messages.json': ['subsystems', 'messages'],
  'devices.json': ['devices'],
  'buses.json': ['buses'],
  'realizations.json': ['realizations'],
  'routing.json': ['roles'],
  'software.json': ['mappings'],
  'discretes.json': ['discreteLinks'],
  'connectors.json': ['connectors', 'connectorTypes'],
  'changes.json': ['history', 'baselines', 'committed'],
};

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
 */
export const FORMAT = 1;
const FORMAT_FILE = 'project.json';
const FORMAT_KEY = 'formatVersion';

export type FileSet = Record<string, string>;
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const write = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

/** Refuses a project that could not be read back. */
export function toFiles(project: Project): FileSet {
  const missing = Object.values(FILES).flat().filter((k) => project[k] === undefined && !OPTIONAL.has(k)).map((k) => `The project has no "${k}".`);
  const problems = [...missing, ...storeProblems(project)];
  if (problems.length) throw new ProjectFileError(refusal(problems));
  const out: FileSet = {};
  for (const [name, keys] of Object.entries(FILES)) {
    const value = keys.length === 1 ? project[keys[0]] : Object.fromEntries(keys.map((k) => [k, project[k]]));
    out[name] = write(name === FORMAT_FILE ? { [FORMAT_KEY]: FORMAT, ...(value as Obj) } : value);
  }
  return out;
}

/** Added after the first release; a folder written before then does not have them. */
const OPTIONAL = new Set<string>(['samplingMethods', 'committed', 'deviceTypes', 'dispositions', 'removedIds']);

export class ProjectFileError extends Error {}

/** Some editors put a byte order mark at the start of a file. It means nothing here. */
function parse(name: string, text: string): unknown {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (e) {
    throw new ProjectFileError(`${name} is not valid JSON: ${(e as Error).message}`);
  }
}

/** Throws unless this is a version of the stored form that is known here. */
export function checkFormat(version: unknown, where = `${FORMAT_FILE} at ${FORMAT_KEY}`): void {
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw new ProjectFileError(`${where}: expected a whole number from 1 up, found ${describe(version)}.`);
  if (version > FORMAT) throw new ProjectFileError(`The data is in format ${version}, written by a newer version of ICD Workbench. This version knows formats up to ${FORMAT}, so it leaves the data alone. Update the extension to open it.`);
}

/** Checks the version of one file's text. Only project.json carries it. */
export function checkFileFormat(name: string, text: string): void {
  if (name !== FORMAT_FILE) return;
  const value = parse(name, text);
  if (isObj(value) && FORMAT_KEY in value) checkFormat(value[FORMAT_KEY]);
}

/** What the files hold beside the values known here, by file name. */
export type Extras = Record<string, Obj>;

export function extrasOf(files: FileSet): Extras {
  const out: Extras = {};
  for (const [name, keys] of Object.entries(FILES)) {
    if (keys.length === 1 || files[name] === undefined) continue;
    const value = parse(name, files[name]);
    if (isObj(value)) out[name] = Object.fromEntries(Object.entries(value).filter(([k]) => k !== FORMAT_KEY && !(keys as string[]).includes(k)));
  }
  return out;
}

const equal = (a: unknown, b: unknown) => {
  if (!isObj(a) || !isObj(b)) return JSON.stringify(a) === JSON.stringify(b);
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && JSON.stringify(a[k]) === JSON.stringify(b[k]));
};

/**
 * The files to write so that a project takes the place of what is stored:
 * values not known here are carried over, and a file whose content is the same
 * keeps its text, down to the layout and the byte order mark. `extras` stand in
 * for files that are not there any more.
 */
export function ontoStored(own: FileSet, stored: FileSet | undefined, extras: Extras = {}): FileSet {
  const kept = stored ? extrasOf(stored) : extras;
  return Object.fromEntries(Object.entries(own).map(([name, text]) => {
    const more = Object.entries(kept[name] ?? {});
    const value = more.length ? { ...(JSON.parse(text) as Obj), ...kept[name] } : (JSON.parse(text) as unknown);
    if (stored?.[name] !== undefined) {
      let now = parse(name, stored[name]);
      // No version means 1, so there is nothing to add to an older folder until project.json changes anyway.
      if (name === FORMAT_FILE && isObj(now) && !(FORMAT_KEY in now)) now = { [FORMAT_KEY]: 1, ...now };
      if (equal(value, now)) return [name, stored[name]];
    }
    return [name, more.length ? write(value) : text];
  }));
}

const MAX_SHOWN = 5;

/** Text Git leaves in a file it could not merge. No line of JSON can start this way. */
const unmerged = (text: string | undefined) => text !== undefined && /^<{7}( |\r?$)/m.test(text) && /^>{7}( |\r?$)/m.test(text);

/**
 * Reads a project from its files: parse, check the shape of every collection,
 * then bring older data up to date. Throws ProjectFileError naming the file
 * and field when the result would not be safe to show.
 */
export function fromFiles(files: FileSet): Project {
  // A file Git left half merged cannot be read at all, not even for its format.
  const halfway = Object.keys(FILES).filter((name) => unmerged(files[name]));
  if (halfway.length) {
    throw new ProjectFileError(`${halfway.join(', ')} ${halfway.length === 1 ? 'holds' : 'hold'} a Git merge that is not finished: both versions are there, between lines that start with <<<<<<< and >>>>>>>. Settle each place in an editor, then open the folder again.${
      halfway.includes('changes.json') ? ' In changes.json keep every commit record, each one whole.' : ''}`);
  }
  // Before the rest: files in a newer form may fail every other check, and that is not what is wrong with them.
  if (files[FORMAT_FILE] !== undefined) checkFileFormat(FORMAT_FILE, files[FORMAT_FILE]);
  const raw: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const [name, keys] of Object.entries(FILES)) {
    const text = files[name];
    if (text === undefined) throw new ProjectFileError(`${name} is missing.`);
    const value = parse(name, text);
    if (keys.length === 1) {
      raw[keys[0]] = value;
    } else {
      if (!isObj(value)) throw new ProjectFileError(`${name} must hold an object, but holds ${describe(value)}.`);
      for (const k of keys) {
        if (!(k in value)) {
          if (OPTIONAL.has(k)) continue;
          throw new ProjectFileError(`${name} has no "${k}".`);
        }
        raw[k] = value[k];
      }
    }
    for (const k of keys) {
      if (!(k in raw)) continue;
      const at = keys.length === 1 ? '' : k;
      problems.push(...shapeProblems(k, raw[k]).map((x) => {
        const path = at && x.path ? (x.path.startsWith('[') ? at + x.path : `${at}.${x.path}`) : at || x.path;
        return `${name}${path ? ` at ${path}` : ''}: expected ${x.expected}, found ${x.actual}.`;
      }));
    }
  }
  if (problems.length) {
    const more = problems.length - MAX_SHOWN;
    throw new ProjectFileError(problems.slice(0, MAX_SHOWN).join(' ') + (more > 0 ? ` And ${more} more.` : ''));
  }
  return migrate(raw);
}

export const sameFiles = (a: FileSet, b: FileSet) => Object.keys(FILES).every((name) => a[name] === b[name]);
