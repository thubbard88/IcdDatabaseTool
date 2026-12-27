import type { ConnectorType, Project } from '../../core/model/types';
import { MAX_LETTERS, totalContacts } from './connectorFace';

/** The built-in connector library, and validation for a user-added type. */

const dsub = (id: string, rows: number[], highDensity = false): ConnectorType => ({
  id, label: id + (highDensity ? ' high density' : ''), family: 'D-sub', standard: 'MIL-DTL-24308', shape: 'D', rows, labels: 'numbers',
});

const d38999 = (id: string, series3: string, rows: number[], labels: 'numbers' | 'letters'): ConnectorType => ({
  id, label: `D38999 ${id} (${series3})`, family: 'D38999', standard: 'MIL-DTL-38999, MIL-STD-1560', shape: 'round', rows, labels,
});

export const BUILT_IN_TYPES: readonly ConnectorType[] = [
  dsub('DE-9', [5, 4]), dsub('DA-15', [8, 7]), dsub('DB-25', [13, 12]), dsub('DC-37', [19, 18]), dsub('DD-50', [17, 16, 17]),
  dsub('DE-15', [5, 5, 5], true), dsub('DA-26', [9, 9, 8], true), dsub('DB-44', [15, 15, 14], true), dsub('DC-62', [21, 21, 20], true), dsub('DD-78', [20, 19, 20, 19], true),
  d38999('9-35', 'A35', [5, 1], 'numbers'), d38999('9-98', 'A98', [3], 'letters'), d38999('11-35', 'B35', [9, 4], 'numbers'), d38999('11-98', 'B98', [5, 1], 'letters'),
  d38999('13-35', 'C35', [13, 7, 2], 'numbers'), d38999('13-98', 'C98', [8, 2], 'letters'), d38999('15-19', 'D19', [12, 6, 1], 'letters'), d38999('15-35', 'D35', [18, 12, 6, 1], 'numbers'),
  d38999('17-26', 'E26', [14, 9, 3], 'letters'), d38999('17-35', 'E35', [22, 16, 11, 5, 1], 'numbers'),
];

export const FAMILIES = ['D-sub', 'D38999', 'Custom'] as const;
export const FAMILY_GROUP: Record<ConnectorType['family'], string> = {
  'D-sub': 'D-sub, MIL-DTL-24308', D38999: 'Circular, MIL-DTL-38999', Custom: 'Custom',
};

/** Built-ins followed by the project's custom types. */
export const connectorLibrary = (p: Pick<Project, 'connectorTypes'>): ConnectorType[] => [...BUILT_IN_TYPES, ...p.connectorTypes];

export const findType = (lib: ConnectorType[], id: string) => lib.find((t) => t.id === id);

export const MAX_ROW = 40;
export const MAX_CONTACTS = 128;

export interface TypeForm {
  name: string;
  standard: string;
  shape: ConnectorType['shape'];
  /** Contacts per row, comma separated: "5, 4". */
  rows: string;
  labels: ConnectorType['labels'];
  /** Own labels, comma separated, when labels is "list". */
  list: string;
}

export const EMPTY_TYPE_FORM: TypeForm = { name: '', standard: '', shape: 'D', rows: '', labels: 'numbers', list: '' };

const splitList = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

/** Checks a user-added type against the library. Returns the type, or a message saying what to fix. */
export function validateType(f: TypeForm, lib: ConnectorType[]): { ok: true; type: ConnectorType } | { ok: false; error: string } {
  const bad = (error: string) => ({ ok: false as const, error });
  const name = f.name.trim();
  if (!name) return bad('Give the connector type a name.');
  if (lib.some((t) => t.id.toLowerCase() === name.toLowerCase())) return bad('A type with that name already exists.');
  const rows = splitList(f.rows);
  if (!rows.length || rows.some((x) => !/^\d+$/.test(x) || +x < 1 || +x > MAX_ROW)) {
    return bad(`Enter contacts per row as numbers from 1 to ${MAX_ROW}, such as 5, 4.`);
  }
  const type: ConnectorType = { id: name, label: name, family: 'Custom', standard: f.standard.trim() || 'Not set', shape: f.shape, rows: rows.map(Number), labels: f.labels };
  const n = totalContacts(type);
  if (n > MAX_CONTACTS) return bad(`That is ${n} contacts. The most allowed is ${MAX_CONTACTS}.`);
  if (f.labels === 'letters' && n > MAX_LETTERS) return bad(`Letters run out after ${MAX_LETTERS} contacts. Use numbers or your own list.`);
  if (f.labels === 'list') {
    const list = splitList(f.list);
    if (list.length !== n) return bad(`The list has ${list.length} labels for ${n} contacts.`);
    if (new Set(list).size !== n) return bad('Each label can be used only once.');
    type.list = list;
  }
  return { ok: true, type };
}
