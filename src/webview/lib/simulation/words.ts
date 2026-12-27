import type { Signal } from '../../../core/model/types';

/**
 * "Stale after" and "Value on loss" are free text. Only forms that leave no doubt are read, the ones the workbench itself
 * suggests among them. Anything else is undefined: what it means is for a person.
 */

const PER_UNIT: Record<string, number> = { ms: 1, s: 1000, 'µs': 0.001, 'μs': 0.001, us: 0.001 };

/** "100 ms" as ms. A number without a unit is not read. */
export function readTime(text: string): number | undefined {
  const [, n, unit] = /^(\d+(?:\.\d+)?)\s*(ms|s|µs|μs|us)$/i.exec(text.trim()) ?? [];
  if (n === undefined) return undefined;
  const ms = Number((Number(n) * PER_UNIT[unit.toLowerCase()]).toPrecision(12));
  return ms > 0 && Number.isFinite(ms) ? ms : undefined;
}

export type OnLoss =
  /** The last value that was valid stays in use. */
  | { action: 'hold' }
  /** There is no value. */
  | { action: 'invalid' }
  /** This one is used: an engineering value, or for an enumeration its raw value. */
  | { action: 'value'; value: number | boolean };

export function readOnLoss(text: string, s: Pick<Signal, 'type' | 'unit' | 'enumValues'>): OnLoss | undefined {
  const t = text.trim().replace(/\.$/, '').replace(/\s+/g, ' ');
  if (/^((use|hold|keep) )?(the )?last valid value$/i.test(t)) return { action: 'hold' };
  if (/^mark(ed)? (it )?(as )?invalid$/i.test(t)) return { action: 'invalid' };
  if (s.type === 'bool') return /^(true|false)$/i.test(t) ? { action: 'value', value: t.toLowerCase() === 'true' } : undefined;
  if (s.type === 'enum') {
    const named = (s.enumValues ?? []).filter((v) => v.name === t);
    return named.length === 1 ? { action: 'value', value: named[0].value } : undefined;
  }
  const [, n, unit] = /^([-−+]?\d+(?:\.\d+)?)(?:\s*(\S.*))?$/.exec(t) ?? [];
  // A number in another unit is another value.
  return n === undefined || (unit !== undefined && unit !== s.unit) ? undefined : { action: 'value', value: Number(n.replace('−', '-')) };
}
