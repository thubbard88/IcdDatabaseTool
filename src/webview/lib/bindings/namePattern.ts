import type { Signal, SoftwareMapping } from '../../../core/model/types';
import { refusedName } from '../codeNames';
import { fits } from '../units';
import type { SignalPath } from './paths';
import type { DiscreteRow, ValueRow } from './rows';

/** The words of a pattern such as `eicas_{signal}_{bus}`, the name that it gives a path, and what a name may be in C. */

/** What a pattern can hold, each in lower case with underscores. */
export const PLACEHOLDERS = ['signal', 'bus', 'lru', 'from', 'port', 'unit', 'message'] as const;
export const DEFAULT_PATTERN = '{lru}_{signal}_{bus}';

const slug = (text: string) => text.replace(/°/g, 'deg').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
const SOFTWARE_TYPES: Record<Signal['type'], string> = { float: 'float32', bool: 'boolean', enum: 'uint8', uint: 'uint16' };
/** The software type for a signal: the usual one of its kind, or for whole numbers the first that holds all its values. */
export function softwareType(s: Signal): string {
  const usual = SOFTWARE_TYPES[s.type];
  const values = s.type === 'enum' ? (s.enumValues ?? []).map((v) => v.value) : s.type === 'uint' ? [s.min, s.max].filter((x) => x !== undefined) : [];
  if (!values.length) return usual;
  return [usual, 'uint16', 'int16', 'uint32', 'int32', 'uint64', 'int64'].find((t) => fits(t, Math.min(...values), Math.max(...values)) === 'fits') ?? usual;
}

/**
 * What a new name states of its variable where nothing is stated yet, typed or made by Fill many: what the flight software
 * of the path says, else what follows from the signal. Only a number has a unit.
 */
export function newTypeAndUnit(s: Signal, mapping?: Pick<SoftwareMapping, 'type' | 'unit'>): { type: string; unit?: string } {
  const icd = s.type === 'float' || s.type === 'uint' ? s.unit || undefined : undefined;
  return { type: mapping?.type || softwareType(s), unit: icd && (mapping?.unit || icd) };
}

/** Why a variable of flight software cannot be called this in C, or undefined. A member of a struct or an array is one too: adc_in.cas[2]. */
export function variableProblem(path: string): string | undefined {
  const why = path.split('.').map((part) => refusedName(part.replace(/(\[\d+\])+$/, ''), false)).find(Boolean);
  return why && `${path} cannot be a name in C: ${why}.`;
}

/** Why the pattern cannot be used, or undefined. */
export function patternProblem(pattern: string): string | undefined {
  if (!pattern.trim()) return 'Type a pattern.';
  const unknown = [...pattern.matchAll(/\{([^{}]*)\}/g)].find((m) => !(PLACEHOLDERS as readonly string[]).includes(m[1]));
  return unknown ? `${unknown[0]} is not known. Use ${PLACEHOLDERS.map((x) => `{${x}}`).join(', ')}.` : undefined;
}

/**
 * The name that the pattern gives one path. With `shared` it is one name for all paths of the value, so what tells them
 * apart, the bus and the port, is left out with the sign before it.
 */
export function patternName(pattern: string, device: string, { row, on }: { row: ValueRow | DiscreteRow; on?: SignalPath }, shared = false): string {
  const discrete = 'discrete' in row;
  const words: Record<(typeof PLACEHOLDERS)[number], string> = {
    signal: discrete ? row.discrete.name : row.signal.name, bus: discrete ? row.link : on!.bus, lru: device, from: row.from ?? device,
    port: on?.portName ?? '', unit: row.signal?.unit ?? '',
    message: row.messages.find((m) => m.id === on?.messageId)?.name ?? row.messages[0]?.name ?? '',
  };
  // A discrete has no port, unit or message: each is left out with the sign before it.
  const none = discrete ? /[_.-]?\{(port|unit|message)\}/g : shared ? /[_.-]?\{(bus|port)\}/g : undefined;
  const used = none ? pattern.trim().replace(none, '').replace(/^[_.-]+/, '') : pattern.trim();
  return used.replace(/\{(\w+)\}/g, (_, k: (typeof PLACEHOLDERS)[number]) => slug(words[k]));
}
