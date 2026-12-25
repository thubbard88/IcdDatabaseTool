import type { Project } from '../../model/types';
import { withMapping, type MappingField, type ValueRow } from './rows';

/** The targets of Signal bindings, as columns: what each is called, and how a cell of it is read and written. */

export interface ColumnField {
  key: string;
  /** Beside the box that holds it. */
  label: string;
}

export interface Column {
  key: string;
  name: string;
  /** A mark beside the name. */
  mark?: string;
  /** A value without one is open: the cell asks for it, and the column head counts it. */
  needed: boolean;
  /** The first is the path, which the cell shows and edits. */
  fields: [ColumnField, ...ColumnField[]];
  /** Whether the project has the column at all. */
  shown: (p: Project) => boolean;
  read: (p: Project, row: ValueRow, field: string) => string;
  write: (p: Project, row: ValueRow, field: string, value: string) => Project;
}

const ofMapping = {
  read: (_: Project, row: ValueRow, field: string) => row.mapping?.[field as MappingField] ?? '',
  write: (p: Project, row: ValueRow, field: string, value: string) => withMapping(p, row, field as MappingField, value),
};

export const FLIGHT_SOFTWARE: Column = {
  key: 'fsw', name: 'Flight software', mark: 'in the ICD', needed: true,
  fields: [{ key: 'variable', label: 'Software variable' }, { key: 'type', label: 'Software type' }, { key: 'requirement', label: 'Software requirement' }],
  shown: () => true,
  ...ofMapping,
};

export const SIMULATION: Column = {
  key: 'simulation', name: 'Simulation', needed: false,
  fields: [{ key: 'simulation', label: 'Simulation signal' }],
  shown: (p) => p.mappings.some((m) => m.simulation),
  ...ofMapping,
};

export const COLUMNS: Column[] = [FLIGHT_SOFTWARE, SIMULATION];
