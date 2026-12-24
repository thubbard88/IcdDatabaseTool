import { createHash } from 'node:crypto';
import { keyOf } from '../model/keys';
import { isShared, PROJECT_KEYS, STORED_KEYS } from './checked';
import { TABLES, type Form } from './postgresTables';

/** Maps what is stored to rows and back, and works out which rows a save has to touch. Pure: no database here. */

/** Everything held for a project, by name, including parts this version does not know. Of any shape: `checked` looks at that. */
export type Content = Record<string, unknown>;

export interface Part {
  name: string;
  kind: 'value' | Form;
  /** JSON text; null unless the kind is "value". */
  value: string | null;
}
export interface Row {
  record: string;
  copy: number;
  position: number;
  /** JSON text. */
  data: string;
}
/** Rows by the table they are in. */
export type Rows = Record<string, Row[]>;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const sameKey = (r: { record: string; copy: number }) => JSON.stringify([r.record, r.copy]);

interface Revised { id: string; revisions: Record<string, unknown>[] }
/** Only what can be put together again: no element without a revision, and no two in a row with one ID. */
const isRevised = (v: unknown): v is Revised[] => Array.isArray(v) && v.every((x: unknown, i) => isObj(x) && typeof x.id === 'string' && Object.keys(x).length === 2
  && Array.isArray(x.revisions) && x.revisions.length > 0 && x.revisions.every((r) => isObj(r) && typeof r.id === 'string') && (v[i - 1] as Revised | undefined)?.id !== x.id);

/** How a part is stored. One without a table, or not of the shape its table is for, is one value: nothing is refused or bent here. */
function kindOf(name: string, value: unknown): 'value' | Form {
  const form = Object.hasOwn(TABLES, name) ? TABLES[name].form : undefined;
  return form === 'list' && Array.isArray(value) ? 'list' : form === 'map' && isObj(value) ? 'map' : form === 'revised' && isRevised(value) ? 'revised' : 'value';
}

/** The content as JSON keeps it: no undefined, nothing shared with what was given. */
export const plain = (content: object): Content => JSON.parse(JSON.stringify(content)) as Content;

/** Identifies exactly this content. Not the order of the parts, which means nothing. */
export function revisionOf(content: Content): string {
  const hash = createHash('sha256');
  for (const name of Object.keys(content).sort()) {
    const text = JSON.stringify(content[name]);
    hash.update(`${JSON.stringify(name)}:${text.length}:${text}\n`);
  }
  return hash.digest('hex').slice(0, 24);
}

/** The parts that this version does not know. */
export const unknownIn = (content: Content): Content => Object.fromEntries(Object.entries(content).filter(([k]) => !((isShared(content) ? STORED_KEYS : PROJECT_KEYS) as string[]).includes(k)));

export function toParts(content: Content): Part[] {
  return Object.entries(content).map(([name, value]) => {
    const kind = kindOf(name, value);
    return { name, kind, value: kind === 'value' ? JSON.stringify(value) : null };
  });
}

/**
 * Positions for records in their new order. A record keeps the one it has
 * where it can, so that a commit put in front of a thousand others writes one
 * row and not all of them.
 */
export function positions(old: (number | undefined)[]): number[] {
  const out: number[] = [];
  let last = -Infinity;
  for (let i = 0; i < old.length; i++) {
    const own = old[i];
    if (own !== undefined && own > last) {
      out.push(last = own);
      continue;
    }
    // A run without a usable position goes between its neighbours.
    let end = i + 1;
    while (end < old.length && !(old[end] !== undefined && old[end]! > last)) end += 1;
    const n = end - i;
    const next = end < old.length ? old[end]! : Infinity;
    const step = last === -Infinity || next === Infinity ? 1 : (next - last) / (n + 1);
    const from = last !== -Infinity ? last : next !== Infinity ? next - n - 1 : -1;
    for (let k = 1; k <= n; k++) out.push(from + k * step);
    last = out[out.length - 1];
    i = end - 1;
  }
  // No room left between two neighbours: number them all afresh.
  return out.every((x, i) => Number.isFinite(x) && (i === 0 || x > out[i - 1])) ? out : old.map((_, i) => i);
}

/** The rows of every table for this content, keeping positions from the rows stored now. */
export function toRows(content: Content, stored: Rows): Rows {
  const out: Rows = {};
  for (const [name, { table }] of Object.entries(TABLES)) {
    const value = content[name];
    const kind = kindOf(name, value);
    const seen = new Map<string, number>();
    const records = kind === 'list' ? (value as unknown[]).map((x) => [keyOf(name, x) ?? '', x] as const) : kind === 'map' ? Object.entries(value as object)
      : kind === 'revised' ? (value as Revised[]).flatMap((x) => x.revisions.map((revision) => [revision.id as string, { of: x.id, revision }] as const)) : [];
    const rows = records.map(([record, x]) => {
      const copy = seen.get(record) ?? 0;
      seen.set(record, copy + 1);
      return { record, copy, data: JSON.stringify(x) };
    });
    const before = new Map((stored[table] ?? []).map((r) => [sameKey(r), r.position]));
    const places = positions(rows.map((r) => before.get(sameKey(r))));
    out[table] = rows.map((r, i) => ({ ...r, position: places[i] }));
  }
  return out;
}

export function fromRows(parts: Part[], rows: Rows): Content {
  return Object.fromEntries(parts.map(({ name, kind, value }) => {
    if (kind === 'value') return [name, JSON.parse(value!)];
    if (!Object.hasOwn(TABLES, name)) throw new Error(`The database keeps "${name}" in a table that this version does not know.`);
    const held = [...(rows[TABLES[name].table] ?? [])].sort((a, b) => a.position - b.position || (a.record < b.record ? -1 : a.record > b.record ? 1 : a.copy - b.copy));
    if (kind === 'revised') {
      const all: Revised[] = [];
      for (const { of, revision } of held.map((r) => JSON.parse(r.data) as { of: string; revision: Record<string, unknown> })) {
        if (all.at(-1)?.id === of) all.at(-1)!.revisions.push(revision);
        else all.push({ id: of, revisions: [revision] });
      }
      return [name, all];
    }
    return [name, kind === 'map' ? Object.fromEntries(held.map((r) => [r.record, JSON.parse(r.data)])) : held.map((r) => JSON.parse(r.data))];
  }));
}

/** What to write so that a table holds `next`: rows to remove, and rows to put in or replace. Rows that stay the same are in neither. */
export function rowChanges(stored: Row[], next: Row[]): { gone: Row[]; put: Row[] } {
  const now = new Map(stored.map((r) => [sameKey(r), r]));
  const wanted = new Set(next.map(sameKey));
  return {
    gone: stored.filter((r) => !wanted.has(sameKey(r))),
    put: next.filter((r) => { const old = now.get(sameKey(r)); return !old || old.position !== r.position || old.data !== r.data; }),
  };
}

export function partChanges(stored: Part[], next: Part[]): { gone: Part[]; put: Part[] } {
  const now = new Map(stored.map((p) => [p.name, p]));
  const wanted = new Set(next.map((p) => p.name));
  return {
    gone: stored.filter((p) => !wanted.has(p.name)),
    put: next.filter((p) => { const old = now.get(p.name); return !old || old.kind !== p.kind || old.value !== p.value; }),
  };
}

/** Text PostgreSQL cannot hold: the character NUL, and half of a character that takes two. In JSON both are written as \u escapes. */
const UNSTORABLE = /(?<!\\)(?:\\\\)*\\u(?:0000|d[89a-f][0-9a-f]{2})/;

/** Names the first record with text that the database would refuse. */
export function unstorable(parts: Part[], rows: Rows): string | undefined {
  for (const p of parts) if (UNSTORABLE.test(JSON.stringify(p.name) + (p.value ?? ''))) return p.name;
  for (const [table, held] of Object.entries(rows)) {
    const bad = held.find((r) => UNSTORABLE.test(r.data) || UNSTORABLE.test(JSON.stringify(r.record)));
    if (bad) return `${Object.entries(TABLES).find(([, t]) => t.table === table)![0]} ${bad.record}`;
  }
  return undefined;
}
