import { contentSum, recordSum } from './contentSum';
import { deltaOf, fromText, toText, withDelta, type Delta } from './delta';
import { keyOf } from './diff';

/**
 * What an edit made of a project, record by record, on its way from the page to the host in the place of the whole project.
 * Always against a stored revision, never against the edit before: a message that is lost or late then does no harm.
 * `was` and `whole` find a set that is put on something else than it was made from. Then nothing of it is used, and the
 * whole project is asked for. See docs/design/change-sets.md.
 */

export interface ChangeSet {
  v: 1;
  /** Revision that it starts from. */
  base: string;
  records: RecordChange[];
  /** Lists with other members, or in another order: what differs in the list of their IDs. */
  order?: Record<string, Delta>;
  /** Sum of the project after it. */
  whole: number;
}
export type RecordChange =
  /** Changed: the sum of what it was, and what differs. */
  | { at: At; was: number; d: Delta }
  | { at: At; v: unknown }
  | { at: At; was: number; gone: true };
/** A record of the design, one of the committed design, a value of the project, or one of the committed design. */
export type At = [collection: string, id: string] | ['committed', collection: string, id: string] | [key: string] | ['committed', key: string];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The host marks who changed what, so a page says nothing of that. */
const MARKS = 'lastChanged';
/** Above this many, and a quarter of all records, the whole project is no more work. */
const FEW = 100;

/** Places in a list by the ID of the record. Undefined when the list is not one of records, each with an ID of its own. */
const placesIn = (list: string, xs: unknown): Map<string, number> | undefined => {
  if (!Array.isArray(xs)) return undefined;
  const had = tables.get(xs);
  if (had?.list === list) return had.places;
  const places = new Map<string, number>();
  let good = true;
  for (let i = 0; good && i < xs.length; i++) {
    const k = keyOf(list, xs[i]);
    good = k !== undefined && !places.has(k);
    if (good) places.set(k!, i);
  }
  const found = good ? places : undefined;
  tables.set(xs, { list, places: found });
  return found;
};
const tables = new WeakMap<object, { list: string; places: Map<string, number> | undefined }>();

const sumOf = (p: Obj): number => { const { [MARKS]: _marks, ...rest } = p; return contentSum(rest); };

/** The second list of IDs from the first. Undefined when it is the same. */
function orderOf(before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>): Delta | undefined {
  const l: Extract<Delta, { l: unknown }>['l'] = [];
  for (const id of after.keys()) {
    const at = before.get(id);
    const last = l[l.length - 1];
    if (at === undefined) l.push({ v: id });
    else if (Array.isArray(last) && last[0] + last[1] === at) last[1] += 1;
    else l.push([at, 1]);
  }
  const [first] = l;
  return before.size === after.size && (!l.length || (l.length === 1 && Array.isArray(first) && first[0] === 0)) ? undefined : { l };
}

/** What makes `after` of `before`, the project stored as `base`. Undefined when the whole project is the better way. Both as they are kept. */
export function changeSetOf(before: object, after: object, base: string): ChangeSet | undefined {
  // One with a fault goes in another form: see `toSend`.
  if ('definitions' in before !== 'definitions' in after) return undefined;
  const records: RecordChange[] = [];
  const order: Record<string, Delta> = {};
  let all = 0;
  const go = (a: Obj, b: Obj, under: ['committed'] | []) => {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const [x, y] = [a[k], b[k]];
      if (Array.isArray(y)) all += y.length;
      if (x === y || (k === MARKS && !under.length)) continue;
      if (k === 'committed' && !under.length && isObj(x) && isObj(y)) { go(x, y, ['committed']); continue; }
      const [was, is] = [placesIn(k, x), placesIn(k, y)];
      if (!was || !is) {
        const at = [...under, k] as At;
        const d = deltaOf(x, y, k);
        if (d) records.push(y === undefined ? { at, was: recordSum(x), gone: true } : x === undefined ? { at, v: y } : { at, was: recordSum(x), d });
        continue;
      }
      const [from, to] = [x as unknown[], y as unknown[]];
      for (const [id, i] of is) {
        const [at, own] = [[...under, k, id] as At, was.get(id)];
        if (own === undefined) records.push({ at, v: to[i] });
        else {
          const d = deltaOf(from[own], to[i]);
          if (d) records.push({ at, was: recordSum(from[own]), d });
        }
      }
      for (const [id, i] of was) if (!is.has(id)) records.push({ at: [...under, k, id] as At, was: recordSum(from[i]), gone: true });
      const moved = orderOf(was, is);
      if (moved) order[[...under, k].join('/')] = moved;
    }
  };
  go(before as Obj, after as Obj, []);
  if (records.length > FEW && records.length > all / 4) return undefined;
  return { v: 1, base, records, ...(Object.keys(order).length ? { order } : {}), whole: sumOf(after as Obj) };
}

class Misfit extends Error {}
const must = (good: boolean, what: string) => { if (!good) throw new Misfit(what); };

/** The changes of one design, or of the project around it, by where they are. */
interface Part { values: Map<string, RecordChange>; lists: Map<string, Map<string, RecordChange>> }

function withPart(before: Obj, { values, lists }: Part, order: ReadonlyMap<string, Delta>): Obj {
  const next = { ...before };
  const was = (c: RecordChange, x: unknown) => { if ('was' in c) must(x !== undefined && recordSum(x) === c.was, `${c.at.join('/')} is another one`); else must(x === undefined, `${c.at.join('/')} is there already`); };
  const made = (c: RecordChange, x: unknown) => ('v' in c ? c.v : 'd' in c ? withDelta(x, c.d) : undefined);
  for (const [k, c] of values) {
    was(c, before[k]);
    if ('gone' in c) delete next[k]; else next[k] = made(c, before[k]);
  }
  for (const k of new Set([...lists.keys(), ...order.keys()])) {
    const [xs, places] = [before[k], placesIn(k, before[k])];
    if (!Array.isArray(xs) || !places) throw new Misfit(`${k} is no list of records`);
    const changes = lists.get(k) ?? new Map<string, RecordChange>();
    for (const [id, c] of changes) was(c, xs[places.get(id) ?? -1]);
    const own = order.get(k);
    const ids = own ? withDelta([...places.keys()], own) as string[] : [...places.keys()];
    next[k] = ids.map((id) => {
      const [c, i] = [changes.get(id), places.get(id)];
      must(c ? !('gone' in c) : i !== undefined, `${k}/${id} is not there`);
      return c ? made(c, xs[i ?? -1]) : xs[i!];
    });
    const count = [...changes.values()].reduce((n, c) => n + ('v' in c ? 1 : 'gone' in c ? -1 : 0), xs.length);
    must(ids.length === count, `${k} has another number of records`);
  }
  return next;
}

/** The project that the set makes of `before`, with the same objects for all that it does not touch. Or why it does not fit: then nothing of it is to be used. */
export function withChangeSet<P extends object>(before: P, base: string, set: ChangeSet): { made: P } | { misfit: string } {
  try {
    must(set.v === 1, 'it is of another version');
    must(set.base === base, 'it starts from another revision');
    const parts: [Part, Part] = [{ values: new Map(), lists: new Map() }, { values: new Map(), lists: new Map() }];
    for (const c of set.records) {
      const under = c.at[0] === 'committed' && c.at.length > 1;
      const [k, id] = under ? c.at.slice(1) : c.at;
      const { values, lists } = parts[under ? 1 : 0];
      const into = id === undefined ? values : lists.get(k) ?? new Map<string, RecordChange>();
      if (id !== undefined) lists.set(k, into);
      must(!into.has(id ?? k), `${c.at.join('/')} is in it twice`);
      into.set(id ?? k, c);
    }
    const orders = Object.entries(set.order ?? {});
    const inner = 'committed/';
    const [top, below] = [orders.filter(([k]) => !k.startsWith(inner)), orders.filter(([k]) => k.startsWith(inner)).map(([k, d]): [string, Delta] => [k.slice(inner.length), d])];
    let next = withPart(before as Obj, parts[0], new Map(top));
    if (parts[1].values.size || parts[1].lists.size || below.length) {
      must(isObj(next.committed), 'nothing is committed');
      next = { ...next, committed: withPart(next.committed as Obj, parts[1], new Map(below)) };
    }
    must(sumOf(next) === set.whole, 'the sum of the whole is another one');
    return { made: next as P };
  } catch (e) {
    return { misfit: (e as Error).message };
  }
}

/** As text it keeps a number that JSON does not know, which an edit can hold and only a save refuses. */
export const setToText = (set: ChangeSet): string => toText(set);
/** Undefined for what is no set. */
export function setFromText(text: string): ChangeSet | undefined {
  try {
    const set = fromText(text) as ChangeSet;
    return isObj(set) && Array.isArray(set.records) ? set : undefined;
  } catch {
    return undefined;
  }
}
