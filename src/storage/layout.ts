import { DESIGN_KEYS, RECORD_KEYS } from '../core/stored/validate';
import { RECORDS } from './instanceFiles';
import { INTEGRATION } from './integrationFiles';
import { PEOPLE_FILE } from './peopleFile';
import { holdsDiscretes } from './newerForms';
import { BASELINES, HISTORY } from './recordFiles';
import { REMOVED, REMOVED_4 } from './removedFiles';
import { SOFTWARE } from './softwareFiles';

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

/**
 * What the stored files say already, where that is known, for a save that makes only the files that differ
 * (changedFiles.ts). It may only be given when a whole save of `design` would leave every stored file as it is, but for
 * those in `anew`. A record that is the same object as there then has the text that is stored.
 */
export interface Had {
  design: Obj;
  /** Marks that are not the same as they were, by their keys. */
  remarked: ReadonlySet<string>;
  /** Files that somebody else wrote since, by their names within the place. They are made all the same, to compare. */
  anew: ReadonlySet<string>;
}
/** The same for a folder with a file for each record of one list. `text` gives none for a file to be made anew. */
export interface HadList { records: readonly unknown[]; text(name: string): string | undefined }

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
  write(records: unknown[], had?: HadList): { files: Record<string, string>; index?: unknown };
  /** The records, for each the file in the folder and the place in it to name in a message, and what the user should know. Throws with the file named. */
  read(held: Held[], index: unknown): { records: unknown[]; places: string[]; warnings: string[] };
}

/** Several collections that share out their records over folders with a file for each. Names are paths, from the data folder or from `committed`. */
export interface RecordsPlace {
  records: string;
  keys: readonly string[];
  /** Folders to look through, with the folders in them. */
  folders: readonly string[];
  /** Files beside those folders. */
  files: readonly string[];
  owns(name: string): boolean;
  /** What a file holds that is never changed any more, going by its text. */
  fixed(name: string, text: string): string | undefined;
  /** Collections whose records say in their own file who changed them. */
  marked: readonly string[];
  /** The files of a design. `stored` are those there now, whose places are kept. Gives back the marks that no file took. With `had`, `still` has the beginnings of names whose files all stay as they are, and which are not in `files`. */
  write(design: Obj, stored: Record<string, string>, marks: Obj, had?: Had): { files: Record<string, string>; marks: Obj; still?: string[] };
  /** Whether a file that is not to change says the same already, where only its text differs. */
  same(name: string, stored: string, next: string): boolean;
  /** The values that a file can have, to tell others from them. */
  known(name: string): string[];
  /** Of files that are in a newer form of this place than is known: the names that are read all the same. The others are kept as they are. */
  frozen?(stored: Record<string, string>): string[] | undefined;
  /** The text of a file, where it is not laid out as the others are. */
  format?(name: string, value: unknown): string;
  /** Throws with the file named. `where` says which file and field a place in a collection is. */
  read(held: Held[]): { design: Obj; marks: Obj; warnings: string[]; where(key: string, path: string): string };
}

export type Place = (FilePlace | FolderPlace | RecordsPlace) & {
  /** It holds a part of the committed design, and not of the project itself. */
  committed?: true;
};
export const isFolder = (p: Place): p is FolderPlace & Place => 'folder' in p;
export const isRecords = (p: Place): p is RecordsPlace & Place => 'records' in p;
export const isFile = (p: Place): p is FilePlace & Place => 'file' in p;
/** What comes before the name of a file in one of these. */
export const prefixOf = (p: Place) => (p.committed ? 'committed/' : '');

export interface Layout {
  format: number;
  places: readonly Place[];
  /** The form before, with the same files, in which a folder stays that holds nothing of what came with this one. */
  before?: { format: number; unless(project: object): boolean };
}

export const PROJECT_FILE = 'project.json';
const PROJECT_KEYS_HELD = ['baselineLabel', 'baseline', 'nextRelease', 'approvals', 'approvalRecords', 'missingApprovals', 'library', 'commitDraft', 'samplingMethods', 'deviceTypes', 'busTypes', 'requirementIds', 'dispositions', 'removedIds', 'oldNames'];

/** The project as it is worked on, up to form 3. */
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
const TOGETHER: Layout = { format: 2, places: [...WORKING, { file: CHANGES_FILE, keys: ['history', 'baselines', 'committed'] }, INTEGRATION, PEOPLE] };

const design = new Set<string>([...DESIGN_KEYS, ...RECORD_KEYS]);
/** The committed design, split like the working files, so that two people's work on different records merges here where it does there. */
export const committedPlaces = (working: readonly Place[]): Place[] => working.flatMap((p): Place[] => {
  if (isRecords(p)) return p.keys.some((k) => design.has(k)) ? [{ ...p, committed: true }] : [];
  if (isFolder(p)) return design.has(p.key) ? [{ ...p, folder: `committed/${p.folder}`, committed: true }] : [];
  const keys = p.keys.filter((k) => design.has(k));
  return keys.length ? [{ file: `committed/${p.file}`, keys, committed: true }] : [];
});

const SPLIT: Layout = { format: 3, places: [...WORKING, ...committedPlaces(WORKING), HISTORY, BASELINES, INTEGRATION, PEOPLE] };

const GONE = ['messages.json', 'devices.json', 'realizations.json', 'routing.json'];
const SHARED: Place[] = [...WORKING.filter((p) => !GONE.includes(p.file)).map((p) => (p.file === PROJECT_FILE ? { ...p, keys: p.keys.filter((k) => !REMOVED.keys.includes(k)) } : p)), { file: 'subsystems.json', keys: ['subsystems'] }, RECORDS];
const INSTANCES: Layout = { format: 4, places: [...SHARED, ...committedPlaces(SHARED), REMOVED_4, HISTORY, BASELINES, INTEGRATION, PEOPLE] };

const EACH_LRU: Place[] = [...SHARED.filter((p) => !isFile(p) || p.file !== 'software.json'), SOFTWARE];
const SOFTWARE_APART: Layout = { format: 5, places: [...EACH_LRU, ...committedPlaces(EACH_LRU), REMOVED, HISTORY, BASELINES, INTEGRATION, PEOPLE] };

/** The same files, with the variables of discretes among those of signals (#338). Only a folder that holds one is in this form. */
const DISCRETES_NAMED: Layout = { ...SOFTWARE_APART, format: 6, before: { format: SOFTWARE_APART.format, unless: holdsDiscretes } };

/** The newest form. */
export const LAYOUT = DISCRETES_NAMED;
/** Every form that is read, the latest first. */
const FORMS = [DISCRETES_NAMED, SOFTWARE_APART, INSTANCES, SPLIT, TOGETHER];
/** The number a folder gets when this project is saved into it. `from` is the one it has: it never goes back, as what needed the newer one may still be asked for. */
export const formatFor = (project: object, layout: Layout, from = 0): number =>
  (layout.before && from < layout.format && !layout.before.unless(project) ? layout.before.format : layout.format);
/** One of them, by its version. A folder is read in the form it has and written in the newest, however many lie between. */
export const layoutOf = (version: number, newest: Layout = LAYOUT): Layout => (version >= newest.format ? newest : FORMS.find((x) => version >= x.format) ?? TOGETHER);
/** All of them, to know every file that is or was the workbench's own. */
export const allPlaces = (newest: Layout = LAYOUT): Place[] => [newest, ...FORMS].flatMap((x) => x.places);

/** Matches every file that can hold a part of a project, for the editor's watcher. */
export function watchPattern(newest: Layout = LAYOUT): string {
  const names = allPlaces(newest).flatMap((p) => (isFolder(p) ? [`${p.folder}/x`] : isRecords(p) ? [...p.folders.flatMap((f) => [`${f}/x`, `${f}/*/x`]), ...p.files].map((n) => prefixOf(p) + n) : [p.file]));
  const folders = [...new Set(names.flatMap((n) => (n.includes('/') ? [n.slice(0, n.lastIndexOf('/'))] : [])))];
  return `{*.json,${folders.flatMap((f) => [f, `${f}/*.json`]).join(',')}}`;
}
