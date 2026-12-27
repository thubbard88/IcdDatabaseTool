import { differenceKey, NEW, OUT, type Comparison, type Decisions } from '../../../core/supplier/compare';
import { BY_VALUE, entriesOf, isIn, type Entry, type Filter } from './list';

/** One answer for many rows of a sheet: which rows it is about, and the answer itself, which can be taken back. */

export interface ValueAt { key: string; /** Why the value of the supplier cannot be taken. */ cannot?: string; left: boolean }
/** The values that differ and are not kept from an earlier import: all of a list by kind, and of any other list all there are. */
export const valuesIn = (entries: Entry[], f: Filter): ValueAt[] => entries.flatMap((x) => (x.row?.held ? x.row.differences
  .filter((d) => !d.earlier && d.field !== 'deviation' && (!BY_VALUE.includes(f) || isIn({ key: '', row: { ...x.row!, differences: [d] } }, f, new Set())))
  .map((d) => ({ key: differenceKey(x.row!.held!.key, d.field), ...(d.cannot ? { cannot: d.cannot } : {}), left: d.is === 'open' && d.reason === undefined })) : []));
/** Rows that the project has no signal for, and of which nobody has said yet what they are. */
export const freshIn = (entries: Entry[]) => entries.flatMap((x) => (x.row?.fresh ? [x.row] : []));

const all = <T,>(keys: string[], value: T): Record<string, T> => Object.fromEntries(keys.map((k) => [k, value]));
export const answeredAs = (answers: Record<string, string>) => (x: Decisions): Decisions => ({ ...x, answers: { ...x.answers, ...answers } });
export const areNew = (rows: string[]) => answeredAs(all(rows, NEW));
export const leftOut = (rows: string[], reason: string) => (x: Decisions): Decisions => ({ ...x, answers: { ...x.answers, ...all(rows, OUT) }, out: { ...x.out, ...all(rows, reason) } });
export const goneAs = (keys: string[], to: Decisions['gone'][string]) => (x: Decisions): Decisions => ({ ...x, gone: { ...x.gone, ...all(keys, to) } });
/** `null` takes the values of the supplier. */
export const keptAs = (keys: string[], reason: string | null) => (x: Decisions): Decisions => ({ ...x, keep: { ...x.keep, ...all(keys, reason) } });

/** The supplier's value for each that is left, and each new row as a new signal. */
export function takeAll(x: Decisions, c: Comparison): Decisions {
  const entries = entriesOf(c);
  return areNew(freshIn(entries).map((r) => r.row.key))(keptAs(valuesIn(entries, 'all').flatMap((v) => (v.left && !v.cannot ? [v.key] : [])), null)(x));
}

const PARTS = ['answers', 'out', 'keep', 'gone'] as const;
/** The answers without what one act gave. What was said after it stays. The same object when nothing of the act is left. */
export function takenBack(now: Decisions, before: Decisions, after: Decisions): Decisions {
  let out = now;
  for (const part of PARTS) {
    const [is, was, gave]: Record<string, unknown>[] = [now[part], before[part], after[part]];
    const back = Object.keys(gave).filter((k) => gave[k] !== was[k] && is[k] === gave[k]);
    if (!back.length) continue;
    const next = { ...is };
    for (const k of back) if (Object.hasOwn(was, k)) next[k] = was[k]; else delete next[k];
    out = { ...out, [part]: next };
  }
  return out;
}
