import { DESIGN_KEYS } from './validate';
import { PEOPLE_FILE } from './peopleFile';
import { BASELINES, HISTORY } from './recordFiles';

/**
 * Which file holds which part of a project. Everything that goes through the
 * files, from loading to the recovery of an interrupted save, goes by this, so
 * that another form of the folder is one more entry here.
 */

export type Obj = Record<string, unknown>;

/** One file. A single key is stored bare; several as an object. */
export interface FilePlace { file: string; keys: readonly string[] }

/** A file of a folder place, by its name within the folder. */
export interface Held { name: string; text: string; value: unknown }

/** A list of records with one file for each. The order in which a folder is read means nothing, so `read` has to know it from the records or the index. */
export interface FolderPlace {
  folder: string;
  key: string;
  /** Whether a name in the folder is one that `write` can give. Whatever else is in there is not touched. */
  owns(name: string): boolean;
  /** Files that are always there, so that their loss is noticed. */
  needs: readonly string[];
  /** What one record is called, where its file is never changed once written. */
  fixed?: string;
  /** Key in project.json for what the files themselves do not say. */
  index?: string;
  write(records: unknown[]): { files: Record<string, string>; index?: unknown };
  /** The records, for each the file in the folder and the place in it to name in a message, and what the user should know. Throws with the file named. */
  read(held: Held[], index: unknown): { records: unknown[]; places: string[]; warnings: string[] };
}

export type Place = (FilePlace | FolderPlace) & {
  /** It holds a part of the committed design, and not of the project itself. */
  committed?: true;
};
export const isFolder = (p: Place): p is FolderPlace & Place => 'folder' in p;

export interface Layout {
  format: number;
  places: readonly Place[];
}

export const PROJECT_FILE = 'project.json';
const PROJECT_KEYS_HELD = ['baselineLabel', 'baseline', 'nextRelease', 'approvals', 'approvalRecords', 'missingApprovals', 'commitDraft', 'samplingMethods', 'deviceTypes', 'busTypes', 'requirementIds', 'dispositions', 'removedIds', 'oldNames'];

/** The project as it is worked on. The same in every form so far. */
const WORKING: FilePlace[] = [
  { file: PROJECT_FILE, keys: PROJECT_KEYS_HELD },
  { file: 'signals.json', keys: ['signals'] },
  { file: 'messages.json', keys: ['subsystems', 'messages'] },
  { file: 'devices.json', keys: ['devices'] },
  { file: 'buses.json', keys: ['buses'] },
  { file: 'realizations.json', keys: ['realizations'] },
  { file: 'routing.json', keys: ['roles'] },
  { file: 'software.json', keys: ['mappings'] },
  { file: 'discretes.json', keys: ['discreteLinks'] },
  { file: 'connectors.json', keys: ['connectors', 'connectorTypes'] },
];
const PEOPLE: FilePlace = { file: PEOPLE_FILE, keys: ['lastChanged'] };

/** Commits, releases and the committed design in one file, up to form 2. */
export const CHANGES_FILE = 'changes.json';
const TOGETHER: Layout = { format: 2, places: [...WORKING, { file: CHANGES_FILE, keys: ['history', 'baselines', 'committed'] }, PEOPLE] };

const design = new Set<string>(DESIGN_KEYS);
/** The committed design, split like the working files, so that two people's work on different records merges here where it does there. */
export const committedPlaces = (working: readonly Place[]): Place[] => working.flatMap((p): Place[] => {
  if (isFolder(p)) return design.has(p.key) ? [{ ...p, folder: `committed/${p.folder}`, committed: true }] : [];
  const keys = p.keys.filter((k) => design.has(k));
  return keys.length ? [{ file: `committed/${p.file}`, keys, committed: true }] : [];
});

const SPLIT: Layout = { format: 3, places: [...WORKING, ...committedPlaces(WORKING), HISTORY, BASELINES, PEOPLE] };

/** The form that is written. */
export const LAYOUT = SPLIT;
/** Every form that is read, by its version. A folder is read in the form it has and written in the newest, however many lie between. */
export const layoutOf = (version: number, newest: Layout = LAYOUT): Layout => (version >= newest.format ? newest : version >= SPLIT.format ? SPLIT : TOGETHER);
/** All of them, to know every file that is or was the workbench's own. */
export const allPlaces = (newest: Layout = LAYOUT): Place[] => [...newest.places, ...SPLIT.places, ...TOGETHER.places];

/** Matches every file that can hold a part of a project, for the editor's watcher. */
export function watchPattern(newest: Layout = LAYOUT): string {
  const names = allPlaces(newest).map((p) => (isFolder(p) ? `${p.folder}/x` : p.file));
  const folders = [...new Set(names.flatMap((n) => (n.includes('/') ? [n.slice(0, n.lastIndexOf('/'))] : [])))];
  return `{*.json,${folders.flatMap((f) => [f, `${f}/*.json`]).join(',')}}`;
}
