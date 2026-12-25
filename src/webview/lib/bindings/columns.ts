import type { Project, SignalBinding, Target } from '../../model/types';
import { bindingsOf, valueOf } from './bound';
import { allTargets, BUILT_IN_TARGETS } from './data';
import { addBinding, changeBinding, isObserver, OBSERVED, removeBinding, type Edited } from './edit';
import type { Bound, Kind } from './resolve/convert';
import { withMapping, type MappingField, type ValueRow } from './rows';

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
  read: (p: Project, row: ValueRow, field: string) => string;
  write: (p: Project, row: ValueRow, field: string, value: string) => Written;
  /** What is bound, as the resolver reads it (lib/bindings/resolve/convert.ts), and how many bindings there are. */
  bound: (p: Project, row: ValueRow) => { bound: Bound; kind: Kind; count: number } | undefined;
}

const ofMapping = {
  read: (_: Project, row: ValueRow, field: string) => row.mapping?.[field as MappingField] ?? '',
  write: (p: Project, row: ValueRow, field: string, value: string): Written => ({ project: withMapping(p, row, field as MappingField, field === 'unit' ? value.trim() : value) }),
};

const [FSW, SIM] = BUILT_IN_TARGETS;

export const FLIGHT_SOFTWARE: Column = {
  key: 'fsw', target: FSW.id, prefix: FSW.key, name: FSW.name, mark: 'in the ICD', needed: true,
  fields: [{ key: 'variable', label: 'Software variable' }, { key: 'type', label: 'Software type' }, { key: 'unit', label: 'Software unit' }, { key: 'requirement', label: 'Software requirement' }],
  details: ['type', 'unit', 'requirement'],
  shown: () => true,
  ...ofMapping,
  bound: (_, { mapping: m }) => (m?.variable ? { bound: { path: m.variable, type: m.type, unit: m.unit }, kind: 'flight', count: 1 } : undefined),
};

export const SIMULATION: Column = {
  key: 'simulation', target: SIM.id, prefix: SIM.key, name: SIM.name, needed: false,
  fields: [{ key: 'simulation', label: 'Simulation signal' }],
  details: [],
  shown: (p) => p.mappings.some((m) => m.simulation),
  ...ofMapping,
  bound: (_, { mapping: m }) => (m?.simulation ? { bound: { path: m.simulation }, kind: 'simulation', count: 1 } : undefined),
};

const written = (r: Edited): Written => (r.refused === undefined ? { project: r.project } : { refused: r.refused });

/** One field of the binding a target has for a value. An empty path removes the binding; Undo brings it back. */
function withBinding(p: Project, target: string, row: ValueRow, field: string, value: string): Written {
  const had = bindingsOf(p, target, row)[0];
  const text = field === 'path' ? (value.trim() ? value : '') : value.trim();
  if (!had) {
    if (!text) return { project: p };
    const first: Omit<SignalBinding, 'id'> = { target, ...valueOf(p, row), path: '', ...(isObserver(p, target) ? OBSERVED : {}) };
    return written(addBinding(p, { ...first, ...patchOf(first, field, text) }));
  }
  if (field === 'path' && !text) return written(removeBinding(p, had.id));
  return written(changeBinding(p, had.id, patchOf(had, field, text)));
}

function patchOf(had: Omit<SignalBinding, 'id'>, field: string, text: string): Partial<SignalBinding> {
  if (field !== 'scale' && field !== 'offset') return { [field]: text || undefined };
  if (!text) return { conversion: undefined };
  return { conversion: { scale: 1, offset: 0, ...had.conversion, [field]: Number(text) } };
}

const targetColumn = (t: Target): Column => ({
  key: t.id, target: t.id, prefix: t.key ?? '', name: t.name ?? t.id, apart: true, needed: false,
  fields: [{ key: 'path', label: 'Path' }, { key: 'type', label: 'Type' }, { key: 'unit', label: 'Unit' }, { key: 'requirement', label: 'Requirement' }, { key: 'note', label: 'Note' }],
  details: ['type', 'unit'],
  shown: () => true,
  read: (p, row, field) => {
    const b = bindingsOf(p, t.id, row)[0];
    if (field === 'scale' || field === 'offset') return String(b?.conversion?.[field] ?? '');
    return (b?.[field as 'path' | 'type' | 'unit' | 'requirement' | 'note']) ?? '';
  },
  write: (p, row, field, value) => withBinding(p, t.id, row, field, value),
  bound: (p, row) => {
    const all = bindingsOf(p, t.id, row);
    return all[0] && { bound: all[0], kind: 'binding', count: all.length };
  },
});

/** A column for each target that is not retired, in the order of the targets. */
export function columnsOf(p: Project): Column[] {
  return allTargets(p).filter((t) => !t.retired).map((t) => {
    const builtIn = t.id === FSW.id ? FLIGHT_SOFTWARE : t.id === SIM.id ? SIMULATION : undefined;
    return builtIn ? { ...builtIn, name: t.name ?? builtIn.name, prefix: t.key ?? builtIn.prefix } : targetColumn(t);
  });
}
