import type { Project } from '../webview/model/types';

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
  'project.json': ['baselineLabel', 'baseline', 'nextRelease', 'approvals', 'commitDraft', 'samplingMethods'],
  'signals.json': ['signals'],
  'messages.json': ['subsystems', 'messages'],
  'devices.json': ['devices'],
  'buses.json': ['buses'],
  'realizations.json': ['realizations'],
  'routing.json': ['roles'],
  'software.json': ['mappings'],
  'discretes.json': ['discreteLinks'],
  'connectors.json': ['connectors', 'connectorTypes'],
  'changes.json': ['changes', 'history', 'baselines', 'compare'],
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
const OPTIONAL = new Set<string>(['samplingMethods']);

export class ProjectFileError extends Error {}

/** Throws ProjectFileError naming the file when one is missing or is not valid JSON. */
export function fromFiles(files: FileSet): Project {
  const project: Record<string, unknown> = {};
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
      project[keys[0]] = value;
    } else {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ProjectFileError(`${name} must hold an object.`);
      for (const k of keys) {
        if (!(k in value)) {
          if (OPTIONAL.has(k)) continue;
          throw new ProjectFileError(`${name} has no "${k}".`);
        }
        project[k] = (value as Record<string, unknown>)[k];
      }
    }
  }
  return project as unknown as Project;
}

export const sameFiles = (a: FileSet, b: FileSet) => Object.keys(FILES).every((name) => a[name] === b[name]);
