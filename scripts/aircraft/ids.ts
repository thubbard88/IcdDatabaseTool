import type { NewId, NewIdKind } from '../../src/core/instances/types';

/** IDs from a seeded sequence, so that every run gives the same ones. None is one that the start data holds anywhere. */

const PREFIX: Partial<Record<NewIdKind | 'bus' | 'discrete' | 'binding' | 'target' | 'configuration', string>> = {
  signal: 'ICD-SIG-', device: 'ICD-DEV-', deviceType: 'ICD-LRU-', message: 'ICD-MSG-', realization: 'ICD-PHY-', definition: 'ICD-DEF-', interface: 'ICD-IFC-',
  bus: 'ICD-BUS-', discrete: 'ICD-DSC-', binding: 'ICD-BND-', target: 'ICD-TGT-', configuration: 'ICD-CFG-',
};
const PART: Partial<Record<NewIdKind, string>> = { revision: 'R', output: 'O', input: 'I', encoding: 'E', encodingFrame: 'F', frame: 'F' };

export function ids(everything: string) {
  let state = 0x1cd2024;
  const given = new Set<string>();
  const parts = new Map<string, number>();
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };
  const record = (prefix: string): string => {
    let id;
    do id = prefix + (100000 + Math.floor(random() * 900000)); while (given.has(id) || everything.includes(id));
    given.add(id);
    return id;
  };
  const newId: NewId = (kind, within) => {
    const part = PART[kind];
    if (!part) return record(PREFIX[kind]!);
    const key = `${within}-${part}`;
    const n = (parts.get(key) ?? 0) + 1;
    parts.set(key, n);
    return key + n;
  };
  return { newId, record: (kind: keyof typeof PREFIX) => record(PREFIX[kind]!), of: record };
}
export type Ids = ReturnType<typeof ids>;
