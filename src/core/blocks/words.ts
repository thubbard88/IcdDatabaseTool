import type { Design } from '../model/types';
import type { Change } from '../diff';

/**
 * What people know the blocks, their types and the parts of both by. Every reference between them is a permanent ID, which
 * says nothing to a person, so whatever shows a change, a question or a problem takes the names from here.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
type Software = Pick<Design, 'blocks' | 'blockTypes'>;
/** `own` is the name inside the block or type, and `full` the one that says of which: "altitude" and "nav_filter.altitude". */
export interface PartName { full: string; own: string }

/** The name of each block and type, and of each part of one, by its ID. `of` gives the name of an LRU, by its ID. */
export function namesOfSoftware(d: Software, of: (lru: string) => string = (id) => id): Map<string, PartName> {
  const out = new Map<string, PartName>();
  const put = (id: string, own: string, owner?: string, by = '.') => { if (!out.has(id)) out.set(id, { own, full: owner === undefined ? own : `${owner}${by}${own}` }); };
  for (const b of d.blocks ?? []) {
    put(b.id, b.name);
    for (const x of b.ports) {
      put(x.id, x.name, b.name);
      for (const y of x.call?.parameters ?? []) put(y.id, y.name, `${b.name}.${x.name}`);
      for (const y of x.icd ?? []) put(y.id, y.lru === undefined ? 'for all LRUs' : `for ${of(y.lru)}`, `${b.name}.${x.name}`, ' ');
    }
    for (const x of b.logic?.elements ?? []) put(x.id, x.name || x.kind, b.name);
    for (const x of b.chart?.states ?? []) put(x.id, x.name, b.name);
  }
  // These are called by what they name, so that has its name first.
  for (const b of d.blocks ?? []) {
    const own = (id: string) => out.get(id)?.own ?? 'something that is gone';
    for (const x of b.chart?.transitions ?? []) put(x.id, `${own(x.from)} to ${own(x.to)}`, b.name);
    for (const x of b.chart?.states ?? []) for (const y of [...(x.entry ?? []), ...(x.during ?? []), ...(x.exit ?? [])]) put(y.id, own(y.port), `${b.name}.${x.name}`);
  }
  for (const t of d.blockTypes ?? []) {
    put(t.id, t.name);
    for (const x of t.members ?? []) put(x.id, x.name, t.name);
    for (const x of t.values ?? []) put(x.id, x.name, t.name, '::');
  }
  return out;
}

export const isSoftware = (c: Pick<Change, 'path'>): boolean => c.path[0] === 'blocks' || c.path[0] === 'blockTypes';

const OWN_ID = /^ICD-(?:BLK|BTY)-[\w-]+$/;
const ANY_ID = /^ICD-[A-Z]+-[\w-]+$/;

/** A value without the IDs of its parts, and with names where it refers to something. A text that only has an ID in it stays as it was typed. */
function said(v: unknown, name: (id: string) => string, key = ''): unknown {
  // What a requirement is called in its tool is no ID of ours.
  if (typeof v === 'string') return key !== 'id' && ANY_ID.test(v) ? name(v) : v;
  if (Array.isArray(v)) return v.map((x) => said(x, name, key));
  if (!isObj(v)) return v;
  return Object.fromEntries(Object.entries(v).flatMap(([k, x]) => (k === 'id' && typeof x === 'string' && OWN_ID.test(x) ? [] : [[OWN_ID.test(k) ? name(k) : k, said(x, name, k)]])));
}

/** A change of a block or a type as it is shown: each part on the way to the value by its name, and the values in names. `had` and `has` name what there was before and is after. */
export function softwareSaid(c: Change, parts: (id: string) => PartName | undefined, had: (id: string) => string, has: (id: string) => string): { at: string[]; change: Change } {
  const [collection, id, ...rest] = c.path;
  return {
    at: [collection, id, ...rest.map((x) => parts(x)?.own ?? x)],
    change: { ...c, ...(c.before === undefined ? {} : { before: said(c.before, had, rest.at(-1)) }), ...(c.after === undefined ? {} : { after: said(c.after, has, rest.at(-1)) }) },
  };
}
