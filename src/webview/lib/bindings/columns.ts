import type { Project, SignalBinding, SoftwareMapping, Target } from '../../../core/model/types';
import { bindingsOf, valueOf } from './bound';
import { allTargets, BUILT_IN_TARGETS } from './data';
import { signalVariables, withDiscreteName } from '../discreteVariables';
import { bindingsOfDiscrete, discreteAt } from './discretes';
import { addBinding, changeBinding, isObserver, NOTHING_ELSE, OBSERVED, removeBinding, type Edited } from './edit';
import type { Bound, Kind } from './resolve/convert';
import { portWithId } from './fixPaths';
import { placeRecords } from './paths';
import { isDiscrete, isNoPath, withMapping, type AnyRow, type DiscreteRow, type MappingField, type PathRow, type ValueRow } from './rows';
import { isBinding, waitingAt } from './waiting';

/** The targets of Signal bindings, as columns: what each is called, and how a cell of it is read and written. */

export interface ColumnField {
  key: string;
  /** Beside the box that holds it. */
  label: string;
}

/** The project with a cell written, or why it is not. */
export type Written = { project: Project; refused?: never } | { refused: string; project?: never };

export interface Column {
  key: string;
  /** The ID of its target, and the key of that target, which quick entry takes as a prefix. */
  target: string;
  prefix: string;
  name: string;
  /** A mark beside the name. */
  mark?: string;
  /** Saving what is in it changes no design. */
  apart?: boolean;
  /** A value without one is open: the cell asks for it, and the column head counts it. */
  needed: boolean;
  /** The first is the path, which the cell shows and edits. */
  fields: [ColumnField, ...ColumnField[]];
  /** The fields shown in a cell below the path. */
  details: string[];
  /** Whether the project has the column at all. */
  shown: (p: Project) => boolean;
  read: (p: Project, row: AnyRow, field: string) => string;
  write: (p: Project, row: AnyRow, field: string, value: string) => Written;
  /** What is bound, as the resolver reads it (lib/bindings/resolve/convert.ts), and how many bindings there are. */
  bound: (p: Project, row: AnyRow) => { bound: Bound; kind: Kind; count: number } | undefined;
}

/** Why nothing is entered. The page has the way to where a path is made beside it. */
export const NO_PATH = 'Nothing carries this signal here yet, so there is no path that a name could be for.';
const SEVERAL = 'This signal has several paths, and it is not said which one the name is for. Enter it in the row of its path.';

/** A column of the design. A discrete has a name there and nothing else. */
const ofMapping = {
  read: (_: Project, row: AnyRow, field: string) => row.mapping?.[field as MappingField] ?? '',
  write: (p: Project, row: AnyRow, field: string, value: string): Written => {
    if (isDiscrete(row)) {
      if (field === 'variable' || field === 'simulation') return { project: withDiscreteName(p, row.device, row.discrete.id, { [field]: value }) };
      return value.trim() ? { refused: NOTHING_ELSE } : { project: p };
    }
    if (isNoPath(row)) return { refused: NO_PATH };
    const text = field === 'unit' ? value.trim() : value;
    const project = withMapping(p, row, field as MappingField, text);
    return project === p && text !== '' && text !== (row.mapping?.[field as MappingField] ?? '') ? { refused: SEVERAL } : { project };
  },
};
/** All variables of a path, the one that is shown first. Several only after a Git merge, or where an old one says no path. */
export function mappingsOf(p: Project, row: ValueRow): SoftwareMapping[] {
  const { mapping, path } = row;
  if (!mapping) return [];
  return [mapping, ...(path ? placeRecords(p, signalVariables(p)).on.get(path.key) ?? [] : []).filter((m) => m !== mapping)];
}

const [FSW, SIM] = BUILT_IN_TARGETS;
const ofDiscreteRow = (p: Project, row: DiscreteRow, target: string, kind: Kind) => {
  const all = bindingsOfDiscrete(p, target, row);
  return all[0] && { bound: { path: all[0].path }, kind, count: all.length };
};

export const FLIGHT_SOFTWARE: Column = {
  key: 'fsw', target: FSW.id, prefix: FSW.key, name: FSW.name, mark: 'in the ICD', needed: true,
  fields: [{ key: 'variable', label: 'Software variable' }, { key: 'type', label: 'Software type' }, { key: 'unit', label: 'Software unit' }, { key: 'requirement', label: 'Software requirement' }],
  details: ['type', 'unit', 'requirement'],
  shown: () => true,
  ...ofMapping,
  bound: (p, row) => {
    const m = row.mapping;
    if (isDiscrete(row)) return ofDiscreteRow(p, row, FSW.id, 'flight');
    return m?.variable ? { bound: { path: m.variable, type: m.type, unit: m.unit }, kind: 'flight', count: mappingsOf(p, row).length } : undefined;
  },
};

export const SIMULATION: Column = {
  key: 'simulation', target: SIM.id, prefix: SIM.key, name: SIM.name, needed: false,
  fields: [{ key: 'simulation', label: 'Simulation signal' }],
  details: [],
  shown: (p) => p.mappings.some((m) => m.simulation),
  ...ofMapping,
  bound: (p, row) => (isDiscrete(row) ? ofDiscreteRow(p, row, SIM.id, 'simulation') : row.mapping?.simulation ? { bound: { path: row.mapping.simulation }, kind: 'simulation', count: 1 } : undefined),
};

const written = (r: Edited): Written => (r.refused === undefined ? { project: r.project } : { refused: r.refused });

/** The bindings that a target has for a row: those of its path, or where nothing carries the value, those that wait. */
export const bindingsHere = (p: Project, target: string, row: AnyRow): SignalBinding[] =>
  isDiscrete(row) ? bindingsOfDiscrete(p, target, row) : (isNoPath(row) ? waitingAt(p, (row as PathRow).value).flatMap((x) => (isBinding(x.record) && x.record.target === target ? [x.record] : [])) : bindingsOf(p, target, row));

/** What a binding says of where it belongs, and the project in which its port has an ID. */
function placed(p: Project, row: AnyRow): { project: Project; at: Partial<SignalBinding> } {
  if (!row.path) return { project: p, at: {} };
  const { project, port } = portWithId(p, row.path.device, row.path.port);
  return { project, at: { frameId: row.path.frameId, port, unassigned: undefined, via: undefined } };
}
/** Fields of the binding of a row. Every edit of it says its path, also where it said none before. */
export function changeHere(p: Project, row: AnyRow, id: string, patch: Partial<SignalBinding>): Edited {
  const { project, at } = placed(p, row);
  return changeBinding(project, id, { ...at, ...patch });
}

/** One field of the binding a target has for a row. An empty path removes the binding; Undo brings it back. */
function withBinding(p: Project, target: string, row: AnyRow, field: string, value: string): Written {
  if (isNoPath(row)) return { refused: NO_PATH };
  const had = (isDiscrete(row) ? bindingsOfDiscrete(p, target, row) : bindingsOf(p, target, row))[0];
  const text = field === 'path' ? (value.trim() ? value : '') : value.trim();
  if (!had) {
    if (!text) return { project: p };
    const { project, at } = placed(p, row);
    const first: Omit<SignalBinding, 'id'> = { target, ...(isDiscrete(row) ? discreteAt(p, row) : valueOf(p, row)), ...at, path: '', ...(isObserver(p, target) ? OBSERVED : {}) };
    return written(addBinding(project, { ...first, ...patchOf(first, field, text) }));
  }
  if (field === 'path' && !text) return written(removeBinding(p, had.id));
  return written(changeHere(p, row, had.id, patchOf(had, field, text)));
}

function patchOf(had: Omit<SignalBinding, 'id'>, field: string, text: string): Partial<SignalBinding> {
  if (field !== 'scale' && field !== 'offset') return { [field]: text || undefined };
  if (!text) return { conversion: undefined };
  return { conversion: { scale: 1, offset: 0, ...had.conversion, [field]: Number(text) } };
}

const targetColumn = (t: Target): Column => ({
  key: t.id, target: t.id, prefix: t.key ?? '', name: t.name ?? t.id, apart: true, needed: false,
  fields: [{ key: 'path', label: 'Name' }, { key: 'type', label: 'Type' }, { key: 'unit', label: 'Unit' }, { key: 'requirement', label: 'Requirement' }, { key: 'note', label: 'Note' }],
  details: ['type', 'unit'],
  shown: () => true,
  read: (p, row, field) => {
    const b = bindingsHere(p, t.id, row)[0];
    if (field === 'scale' || field === 'offset') return String(b?.conversion?.[field] ?? '');
    return (b?.[field as 'path' | 'type' | 'unit' | 'requirement' | 'note']) ?? '';
  },
  write: (p, row, field, value) => withBinding(p, t.id, row, field, value),
  bound: (p, row) => {
    const all = bindingsHere(p, t.id, row);
    return all[0] && { bound: all[0], kind: 'binding', count: all.length };
  },
});

const columnFor = (t: Target): Column => {
  const builtIn = t.id === FSW.id ? FLIGHT_SOFTWARE : t.id === SIM.id ? SIMULATION : undefined;
  return builtIn ? { ...builtIn, name: t.name ?? builtIn.name, prefix: t.key ?? builtIn.prefix } : targetColumn(t);
};
/** A column for each target that is not retired, in the order of the targets. */
export const columnsOf = (p: Project): Column[] => allTargets(p).filter((t) => !t.retired).map(columnFor);
/** The column of one target, also of a retired one, which no page shows. */
export function columnOfTarget(p: Project, id: string): Column | undefined {
  const t = allTargets(p).find((x) => x.id === id);
  return t && columnFor(t);
}
