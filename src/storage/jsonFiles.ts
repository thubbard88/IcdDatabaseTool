import type { Project } from '../webview/model/types';
import { migrate } from './migrate';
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
  'project.json': ['baselineLabel', 'baseline', 'nextRelease', 'approvals', 'commitDraft', 'samplingMethods', 'deviceTypes', 'dispositions'],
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

export type FileSet = Record<string, string>;

export function toFiles(project: Project): FileSet {
  const out: FileSet = {};
  for (const [name, keys] of Object.entries(FILES)) {
    const value = keys.length === 1 ? project[keys[0]] : Object.fromEntries(keys.map((k) => [k, project[k]]));
    out[name] = JSON.stringify(value, null, 2) + '\n';
  }
  return out;
}

/** Added after the first release; a folder written before then does not have them. */
const OPTIONAL = new Set<string>(['samplingMethods', 'committed', 'deviceTypes', 'dispositions']);

export class ProjectFileError extends Error {}

const MAX_SHOWN = 5;

/** Text Git leaves in a file it could not merge. No line of JSON can start this way. */
const unmerged = (text: string | undefined) => text !== undefined && /^<{7}( |\r?$)/m.test(text) && /^>{7}( |\r?$)/m.test(text);

/**
 * Reads a project from its files: parse, check the shape of every collection,
 * then bring older data up to date. Throws ProjectFileError naming the file
 * and field when the result would not be safe to show.
 */
export function fromFiles(files: FileSet): Project {
  const raw: Record<string, unknown> = {};
  const problems: string[] = [];
  const halfway = Object.keys(FILES).filter((name) => unmerged(files[name]));
  if (halfway.length) {
    throw new ProjectFileError(`${halfway.join(', ')} ${halfway.length === 1 ? 'holds' : 'hold'} a Git merge that is not finished: both versions are there, between lines that start with <<<<<<< and >>>>>>>. Settle each place in an editor, then open the folder again.${
      halfway.includes('changes.json') ? ' In changes.json keep every commit record, each one whole.' : ''}`);
  }
  for (const [name, keys] of Object.entries(FILES)) {
    const text = files[name];
    if (text === undefined) throw new ProjectFileError(`${name} is missing.`);
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (e) {
      throw new ProjectFileError(`${name} is not valid JSON: ${(e as Error).message}`);
    }
    if (keys.length === 1) {
      raw[keys[0]] = value;
    } else {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ProjectFileError(`${name} must hold an object, but holds ${describe(value)}.`);
      for (const k of keys) {
        if (!(k in value)) {
          if (OPTIONAL.has(k)) continue;
          throw new ProjectFileError(`${name} has no "${k}".`);
        }
        raw[k] = (value as Record<string, unknown>)[k];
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
