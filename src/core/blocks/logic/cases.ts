import type { DataType, Enumeration, ValueType } from './basics';

/** The cases that stand in the definition of each element (#448), and what they need. */

/**
 * One element by itself. `in` and `out` are types as in a trace, such as "boolean[8]". A row is "<in> | <out>", one for each
 * step: a boolean is 0 or 1, a vector [1,0,1], a NaN nan, and a value of an enumeration its number.
 */
export interface ElementCase<O> {
  says: string;
  options: Omit<O, 'kind'>;
  /** The time of one step in seconds. Needed where time matters. */
  dt?: number;
  in: readonly string[];
  out: string;
  rows: readonly string[];
}

/** The enumeration of the cases. Its numbers have a gap, as they may have. */
export const MODE: Enumeration = {
  id: 'ICD-BTY-000001', name: 'Mode', base: 'uint8',
  values: [{ id: 'ICD-BTY-000001-V000001', name: 'Standby', number: '0' }, { id: 'ICD-BTY-000001-V000002', name: 'Active', number: '1' }, { id: 'ICD-BTY-000001-V000003', name: 'Failed', number: '4' }],
};
export const [STANDBY, ACTIVE, FAILED] = MODE.values.map((v) => v.id);

/** Reads a type in a case: a word of ValueType or "Mode", and the length of a vector. */
export function caseType(text: string): DataType {
  const [, word, length] = /^(\w+)(?:\[(\d+)\])?$/.exec(text)!;
  return { base: word === MODE.name ? MODE : word as ValueType, ...(length ? { length: Number(length) } : {}) };
}

/** The ports of a gate. */
export const flags = (n: number): string[] => Array.from({ length: n }, () => 'boolean');
