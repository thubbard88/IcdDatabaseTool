import type { Project, SoftwareBlock } from '../../src/core/model/types';

/**
 * What the page says about two people, worked out a second time: which fields are one value, and in which order blocks run. It is
 * written from the tables of docs/design/software-blocks.md and uses nothing of src/core but the types, so that the merge is not
 * held against itself. It is slow and simple.
 */

type Obj = Record<string, unknown>;
const json = (x: unknown): string => JSON.stringify(x, (_k, v) => (typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Obj).filter(([, y]) => y !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))) : v)) ?? 'none';
const pick = (x: object, ...keys: string[]) => json(Object.fromEntries(keys.map((k) => [k, (x as Obj)[k]])));

/** Each thing that is one value, by where it is. A record that is there has an entry of its own, so that one that went is seen. */
export function valuesOf(p: Pick<Project, 'blocks' | 'blockTypes'>): Map<string, string> {
  const out = new Map<string, string>();
  const put = (at: string, x: object, groups: string[][]) => { out.set(at, 'there'); for (const g of groups) out.set(`${at}/${g.join('+')}`, pick(x, ...g)); };
  for (const b of p.blocks ?? []) {
    put(b.id, b, [['name'], ['kind'], ['description'], ['parent'], ['lrus'], ['rateHz', 'startStep'], ['order'], ['lowLevel'], ['highLevel']]);
    for (const [k, v] of Object.entries(b.source ?? {})) out.set(`${b.id}/source/${k}`, json(v));
    for (const x of b.ports) {
      const at = `${b.id}/${x.id}`;
      put(at, x, [['name'], ['place'], ['direction'], ['from', 'delayed', 'rateChange'], ['type', 'initial'], ['optional'], ['passesOn'], ['calls'], ['call']]);
      for (const y of x.icd ?? []) out.set(`${at}/${y.id}`, json(y));
    }
    for (const e of b.logic?.elements ?? []) {
      const { id, name, from, ...does } = e as unknown as Obj & { id: string; from?: Obj };
      const at = `${b.id}/${id}`;
      out.set(at, 'there'); out.set(`${at}/name`, json(name)); out.set(`${at}/does`, json(does));
      for (const [k, v] of Object.entries(from ?? {})) out.set(`${at}/line ${k}`, json(v));
    }
    if (b.chart) out.set(`${b.id}/start`, json(b.chart.start));
    for (const s of b.chart?.states ?? []) {
      put(`${b.id}/${s.id}`, s, [['name'], ['outer'], ['start']]);
      for (const when of ['entry', 'during', 'exit'] as const) for (const a of s[when] ?? []) out.set(`${b.id}/${s.id}/${when}/${a.id}`, pick(a, 'port', 'value', 'unit'));
    }
    for (const t of b.chart?.transitions ?? []) put(`${b.id}/${t.id}`, t, [['from', 'to', 'condition', 'units'], ['order']]);
  }
  for (const t of p.blockTypes ?? []) {
    put(t.id, t, [['name'], ['kind'], ['description'], ['base'], ['header', 'cppName', 'target', 'initial']]);
    for (const m of t.members ?? []) put(`${t.id}/${m.id}`, m, [['name'], ['place'], ['type', 'initial']]);
    for (const v of t.values ?? []) put(`${t.id}/${v.id}`, v, [['name', 'number'], ['place'], ['description']]);
  }
  return out;
}

export interface Judged {
  /** Values that both changed, and not to the same, and records that one removed and the other changed. */
  both: string[];
  /** What the two together are, where nothing is in `both`: each value from whoever changed it. */
  result: Map<string, string>;
}
export function judge(base: Project, one: Project, other: Project): Judged {
  const [was, a, b] = [base, one, other].map(valuesOf);
  const changed = (x: Map<string, string>) => [...new Set([...was.keys(), ...x.keys()])].filter((k) => was.get(k) !== x.get(k));
  const [ours, theirs] = [changed(a), changed(b)];
  const both = ours.filter((k) => theirs.includes(k) && a.get(k) !== b.get(k));
  const removedBy = (x: Map<string, string>, mine: string[], others: string[]) => mine.filter((k) => was.get(k) === 'there' && !x.has(k)).flatMap((k) => others.filter((y) => y.startsWith(`${k}/`) && (x === a ? b : a).has(k)));
  both.push(...removedBy(a, ours, theirs), ...removedBy(b, theirs, ours));
  const result = new Map(was);
  for (const [x, keys] of [[a, ours], [b, theirs]] as const) for (const k of keys) { const v = x.get(k); if (v === undefined) result.delete(k); else result.set(k, v); }
  return { both: [...new Set(both)], result };
}

/** Section 5, "Order", steps 1 to 3, word by word. */
export function orderIn(p: Project, parent: string): string[] {
  const inside = p.blocks!.filter((b) => b.parent === parent).sort((a, b) => (a.id < b.id ? -1 : 1)) as SoftwareBlock[];
  const owner = new Map(p.blocks!.flatMap((b) => b.ports.filter((x) => x.direction === 'out' && !x.call).map((x) => [x.id, b.id] as const)));
  const ids = new Set(inside.map((b) => b.id));
  const feeds = new Map(inside.map((b) => [b.id, new Set(b.ports.filter((x) => x.direction === 'in' && !x.call && x.from !== undefined && !x.delayed).map((x) => owner.get(x.from!)).filter((x): x is string => x !== undefined && ids.has(x)))]));
  const reaches = (from: string, to: string): boolean => {
    const seen = new Set<string>();
    const left = [...feeds.get(to)!];
    while (left.length) { const x = left.pop()!; if (x === from) return true; if (!seen.has(x)) { seen.add(x); left.push(...feeds.get(x)!); } }
    return false;
  };
  const sameLoop = (a: string, b: string) => a === b || (reaches(a, b) && reaches(b, a));
  const out: string[] = [];
  while (out.length < inside.length) {
    const left = inside.filter((b) => !out.includes(b.id));
    const lowest = Math.min(...left.map((b) => b.order ?? Infinity));
    const waits = (b: SoftwareBlock) => [...feeds.get(b.id)!].filter((x) => !out.includes(x));
    const ready = left.filter((b) => !waits(b).length && (b.order === undefined || b.order === lowest));
    const first = ready.find((b) => b.order !== undefined) ?? ready[0]
      ?? left.find((b) => b.order !== undefined && b.order === lowest) ?? left.find((b) => waits(b).every((x) => sameLoop(x, b.id)))!;
    out.push(first.id);
  }
  return out;
}

/** The parents in which the blocks that all three have run in an order that neither of the two had. */
export function newOrders(one: Project, other: Project, result: Project): string[] {
  return [...new Set((result.blocks ?? []).flatMap((b) => b.parent ?? []))].filter((parent) => {
    const all = [result, one, other].map((p) => orderIn(p, parent));
    const [now, a, b] = all.map((x) => x.filter((id) => all.every((y) => y.includes(id))));
    return now.some((x, i) => now.slice(i + 1).some((y) => a.indexOf(x) > a.indexOf(y) && b.indexOf(x) > b.indexOf(y)));
  });
}
