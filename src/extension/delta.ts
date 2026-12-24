import { keyOf } from '../webview/lib/diff';

/**
 * What differs between two versions of a value, small when little does. Unlike the changes in lib/diff.ts, which are for
 * people and for merging, this gives the second version back exactly, order included, and in one pass over it.
 */
export type Delta =
  | { v: unknown }
  | { o: Record<string, Delta>; gone?: string[] }
  | { l: Piece[] };
/** Of a list: some of the elements before, from a place and how many; one of them with a delta; or a new one. */
type Piece = [from: number, count: number] | { at: number; d: Delta } | { v: unknown };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Undefined when nothing differs. A key without a value counts as none. */
export function deltaOf(before: unknown, after: unknown, name = ''): Delta | undefined {
  if (Object.is(before, after)) return undefined;
  if (Array.isArray(before) && Array.isArray(after)) {
    const places = new Map<string, number>();
    before.forEach((x, i) => { const k = keyOf(name, x); if (k !== undefined && !places.has(k)) places.set(k, i); });
    const l: Piece[] = [];
    after.forEach((x, i) => {
      const k = keyOf(name, x);
      const at = k === undefined ? i : places.get(k);
      if (at === undefined || at >= before.length) { l.push({ v: x }); return; }
      const d = deltaOf(before[at], x, name);
      const last = l[l.length - 1];
      if (d) l.push({ at, d });
      else if (Array.isArray(last) && last[0] + last[1] === at) last[1] += 1;
      else l.push([at, 1]);
    });
    const [first] = l;
    return before.length === after.length && (!l.length || (l.length === 1 && Array.isArray(first) && first[0] === 0)) ? undefined : { l };
  }
  if (isObj(before) && isObj(after)) {
    const o: Record<string, Delta> = {};
    for (const k of Object.keys(after)) {
      if (after[k] === undefined) continue;
      const d = deltaOf(before[k], after[k], k);
      if (d) o[k] = d;
    }
    const gone = Object.keys(before).filter((k) => before[k] !== undefined && after[k] === undefined);
    return Object.keys(o).length || gone.length ? { o, ...(gone.length ? { gone } : {}) } : undefined;
  }
  return { v: after };
}

/** The second version from the first. Throws when the delta is not one of it. */
export function withDelta(before: unknown, d: Delta): unknown {
  if ('v' in d) return d.v;
  if ('o' in d) {
    if (!isObj(before)) throw new Error('There is no such object.');
    const next: Obj = { ...before };
    for (const k of d.gone ?? []) delete next[k];
    for (const [k, x] of Object.entries(d.o)) next[k] = withDelta(before[k], x);
    return next;
  }
  if (!Array.isArray(before)) throw new Error('There is no such list.');
  const has = (at: number) => { if (!(at >= 0 && at < before.length)) throw new Error('There is no such element.'); };
  return d.l.flatMap((x): unknown[] => {
    if (Array.isArray(x)) { has(x[0]); has(x[0] + x[1] - 1); return before.slice(x[0], x[0] + x[1]) as unknown[]; }
    if ('v' in x) return [x.v];
    has(x.at);
    return [withDelta(before[x.at], x.d)];
  });
}

/** JSON has no NaN and no infinity, and an edit can hold one: it is refused only when it is saved. */
export const toText = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (typeof x === 'number' && !Number.isFinite(x) ? { $number: String(x) } : x));
export const fromText = (text: string): unknown => JSON.parse(text, (_k, x: unknown) => (isObj(x) && typeof x.$number === 'string' ? Number(x.$number) : x));
