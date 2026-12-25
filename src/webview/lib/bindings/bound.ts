import type { Project, Signal, SignalBinding } from '../../model/types';
import { subscriptionId } from '../instances/form';
import { deviceById } from '../lookup';
import { subscriptionOf } from '../sources';
import { conversion, fits, inverse, type Line } from '../units';
import type { ValueRow } from './rows';

/** A value of the grid as signal bindings hold it, the binding a target has for it, and what its type and unit say. */

export function valueOf(p: Project, row: ValueRow): Pick<SignalBinding, 'device' | 'signalId' | 'subscriptionId'> {
  const device = deviceById(p, row.device)?.uid ?? row.device;
  const at = { device, signalId: row.signal.id };
  if (row.role === 'Sends') return at;
  // Where no record of it is held yet, the subscription has the ID it will be stored under.
  return { ...at, subscriptionId: subscriptionOf(p, row.messages[0].id, row.device) ?? subscriptionId(row.messages[0].id, device) };
}

const keyOf = (target: string, b: Pick<SignalBinding, 'device' | 'signalId' | 'subscriptionId'>) => JSON.stringify([target, b.device, b.signalId, b.subscriptionId ?? null]);
const indexes = new WeakMap<SignalBinding[], Map<string, SignalBinding[]>>();

/** The bindings of one target for one value: one, or several after a Git merge. */
export function bindingsOf(p: Project, target: string, row: ValueRow): SignalBinding[] {
  const all = p.signalBindings;
  if (!all) return [];
  let index = indexes.get(all);
  if (!index) {
    indexes.set(all, index = new Map());
    for (const b of all) {
      if (b.field !== undefined && b.field !== 'value') continue;
      const key = keyOf(b.target, b);
      const known = index.get(key);
      if (known) known.push(b);
      else index.set(key, [b]);
    }
  }
  return index.get(keyOf(target, valueOf(p, row))) ?? [];
}

/** How the unit of a variable stands to that of the signal (section 7). `line` is ICD value = variable × scale + offset. */
export type Units =
  | { kind: 'none' | 'not-stated' | 'unknown' | 'incompatible'; line?: undefined }
  | { kind: 'from-units' | 'stated'; line: Line };

export function unitsOf(signal: Signal, b: Pick<SignalBinding, 'unit' | 'conversion'>): Units {
  // Boolean and enumeration signals have no unit and no conversion.
  if (signal.type !== 'float' && signal.type !== 'uint') return { kind: 'none' };
  if (b.conversion) return { kind: 'stated', line: b.conversion };
  if (!b.unit) return { kind: signal.unit ? 'not-stated' : 'none' };
  const c = conversion(b.unit, signal.unit);
  if ('problem' in c) return { kind: c.problem === 'unit-unknown' ? 'unknown' : 'incompatible' };
  return { kind: 'from-units', line: c };
}

const figure = (n: number) => String(Number(n.toPrecision(6)));

/** "100 m/s is 194.384 kt" for a value that is sent; the other way for one that is received. */
export function worked(signal: Signal, b: Pick<SignalBinding, 'unit' | 'conversion'>, role: ValueRow['role']): string | undefined {
  const { line } = unitsOf(signal, b);
  if (!line) return undefined;
  const way = role === 'Sends' ? line : inverse(line);
  if (!way) return undefined;
  const [from, to] = role === 'Sends' ? [b.unit, signal.unit] : [signal.unit, b.unit];
  return [`100`, from, 'is', figure(100 * way.scale + way.offset), to].filter(Boolean).join(' ');
}

export interface Finding {
  state: 'problem' | 'unchecked';
  note: string;
  say: string;
}

/** What is wrong with the unit or type of a binding, or was not checked. */
export function findingOf(signal: Signal, b: SignalBinding): Finding | undefined {
  const units = unitsOf(signal, b);
  const icd = signal.unit || 'none';
  if (units.kind === 'unknown') return { state: 'problem', note: 'unit not known', say: `The workbench cannot convert ${b.unit} and the ICD unit ${icd}. State a conversion.` };
  if (units.kind === 'incompatible') return { state: 'problem', note: 'units do not match', say: `${b.unit} and ${icd} are different quantities. Correct the unit, or state a conversion.` };
  if (b.type && signal.min !== undefined && signal.max !== undefined) {
    // What the variable has to hold, which is the range of the signal taken back through the conversion.
    const back = units.line ? inverse(units.line) : { scale: 1, offset: 0 };
    if (back) {
      const ends = [signal.min, signal.max].map((x) => x * back.scale + back.offset);
      if (fits(b.type, Math.min(...ends), Math.max(...ends)) === 'range-too-small') return { state: 'problem', note: 'range too small for the type', say: `${b.type} cannot hold the range of the signal.` };
    }
  }
  if (units.kind === 'not-stated') return { state: 'unchecked', note: 'unit not stated', say: `No unit is stated, so ${icd} is assumed.` };
  if (!b.type) return { state: 'unchecked', note: 'type not stated', say: 'The type is not stated.' };
  if (fits(b.type, 0, 0) === 'type-not-checked') return { state: 'unchecked', note: 'type not checked', say: `${b.type} is not a type that the workbench checks.` };
  return undefined;
}
