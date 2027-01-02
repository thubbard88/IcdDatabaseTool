import type { BlockPort, BlockType, Project, SoftwareBlock } from '../../src/core/model/types';

/**
 * A second judge of two edits of one software model, written from the design page by the reviewer, without a look at the
 * merge or at the first judge. It asks nothing of src/core. It is slow and plain on purpose.
 */

type Model = Pick<Project, 'blocks' | 'blockTypes' | 'blockPlaces'>;
export type Flat = Map<string, string>;
const text = (x: unknown): string => JSON.stringify(x, (_k, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

/** Each value of the model by what it is of. What the page calls one value is one entry. `is` says that a record is there. */
export function flat(m: Model): Flat {
  const out: Flat = new Map();
  const put = (key: string, x: unknown) => { if (x !== undefined) out.set(key, text(x)); };
  for (const b of m.blocks ?? []) {
    const k = `${b.id}`;
    out.set(`${k}|is`, '1');
    for (const f of ['name', 'kind', 'description', 'parent', 'lrus', 'order'] as const) put(`${k}|${f}`, b[f]);
    if (b.rateHz !== undefined || b.startStep !== undefined) put(`${k}|when`, [b.rateHz, b.startStep]);
    for (const [f, v] of Object.entries(b.source ?? {})) put(`${k}|source.${f}`, v);
    for (const l of ['lowLevel', 'highLevel'] as const) for (const r of b[l] ?? []) put(`${k}|${l}.${r.id}`, r);
    for (const x of b.ports) {
      const q = `${k}|${x.id}`;
      out.set(`${q}|is`, '1');
      for (const f of ['name', 'place', 'direction', 'optional', 'calls', 'passesOn', 'call'] as const) put(`${q}|${f}`, x[f]);
      if (x.from !== undefined || x.delayed || x.rateChange) put(`${q}|line`, [x.from, x.delayed, x.rateChange]);
      if (x.type || x.initial !== undefined) put(`${q}|type`, [x.type, x.initial]);
      for (const i of x.icd ?? []) put(`${q}|${i.id}`, i);
    }
    put(`${k}|chart.start`, b.chart?.start);
    for (const s of b.chart?.states ?? []) {
      const q = `${k}|${s.id}`;
      out.set(`${q}|is`, '1');
      for (const f of ['name', 'outer', 'start'] as const) put(`${q}|${f}`, s[f]);
      for (const l of ['entry', 'during', 'exit'] as const) for (const a of s[l] ?? []) put(`${q}|${l}.${a.id}`, a);
    }
    for (const t of b.chart?.transitions ?? []) {
      const q = `${k}|${t.id}`;
      out.set(`${q}|is`, '1');
      put(`${q}|does`, [t.from, t.to, t.condition, t.units]);
      put(`${q}|order`, t.order);
    }
    for (const e of b.logic?.elements ?? []) {
      const q = `${k}|${e.id}`;
      const { id: _i, name, from, ...does } = e;
      out.set(`${q}|is`, '1');
      put(`${q}|name`, name);
      put(`${q}|does`, does);
      for (const [at, f] of Object.entries(from ?? {})) put(`${q}|from.${at}`, f);
    }
  }
  for (const t of m.blockTypes ?? []) {
    const k = t.id;
    out.set(`${k}|is`, '1');
    for (const f of ['name', 'kind', 'base', 'description'] as const) put(`${k}|${f}`, t[f]);
    if (t.header ?? t.cppName ?? t.target ?? t.initial) put(`${k}|existing`, [t.header, t.cppName, t.target, t.initial]);
    for (const x of t.members ?? []) { const q = `${k}|${x.id}`; out.set(`${q}|is`, '1'); put(`${q}|name`, x.name); put(`${q}|place`, x.place); put(`${q}|type`, [x.type, x.initial]); }
    for (const x of t.values ?? []) { const q = `${k}|${x.id}`; out.set(`${q}|is`, '1'); put(`${q}|value`, [x.name, x.number]); put(`${q}|place`, x.place); put(`${q}|description`, x.description); }
  }
  return out;
}
export const placesOf = (m: Model): Flat => new Map((m.blockPlaces ?? []).flatMap((d) => Object.entries(d.at).map(([k, at]) => [`${d.id}|${k}`, text(at)] as [string, string])));

/** What one person changed: key and new value, undefined where it is gone. */
const edits = (was: Flat, is: Flat): Map<string, string | undefined> => new Map([...new Set([...was.keys(), ...is.keys()])].filter((k) => was.get(k) !== is.get(k)).map((k) => [k, is.get(k)]));
/** The records that a key lies in, outermost first. */
const within = (key: string): string[] => key.split('|').slice(0, -1).map((_x, i, all) => `${all.slice(0, i + 1).join('|')}|is`);

/** What both touched, and what the two edits give where they did not. */
export function unionOf(base: Flat, mine: Flat, theirs: Flat): { both: string[]; union: Flat } {
  const [a, b] = [edits(base, mine), edits(base, theirs)];
  const both = new Set<string>();
  for (const [x, y] of [[a, b], [b, a]]) for (const [key, value] of x) {
    if (y.has(key) && y.get(key) !== value) both.add(key);
    // One took the record out, and the other changed something in it or put something into it.
    for (const r of within(key)) if (y.has(r) && y.get(r) === undefined && !(x.has(r) && x.get(r) === undefined)) both.add(`${r} gone, ${key}`);
  }
  const union = new Map(base);
  for (const x of [a, b]) for (const [key, value] of x) if (value === undefined) union.delete(key); else union.set(key, value);
  return { both: [...both], union };
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const blockOf = (port: string) => /^(ICD-BLK-\d+)-/.exec(port)?.[1];
interface Ready { blocks: Map<string, SoftwareBlock>; ports: Map<string, BlockPort>; types: Map<string, BlockType>; inside: (id: string) => SoftwareBlock[] }
function read(m: Model): Ready {
  const blocks = new Map((m.blocks ?? []).map((b) => [b.id, b]));
  return { blocks, ports: new Map([...blocks.values()].flatMap((b) => b.ports.map((x) => [x.id, x] as const))), types: new Map((m.blockTypes ?? []).map((t) => [t.id, t])), inside: (id) => [...blocks.values()].filter((b) => b.parent === id) };
}
/** Producer to receiver, without a delay, between the blocks inside. */
const arrows = (r: Ready, parent: string): { from: string; to: string; at: string }[] => {
  const ids = new Set(r.inside(parent).map((b) => b.id));
  return r.inside(parent).flatMap((b) => b.ports.flatMap((x) => { const f = x.from && blockOf(x.from); return x.direction === 'in' && f && ids.has(f) && r.ports.has(x.from!) && !x.delayed ? [{ from: f, to: b.id, at: x.id }] : []; }));
};
function reach(from: string, next: (x: string) => string[]): Set<string> {
  const seen = new Set<string>();
  const open = [from];
  while (open.length) for (const y of next(open.pop()!)) if (!seen.has(y)) { seen.add(y); open.push(y); }
  return seen;
}
/** Rules 1 to 3 under "Order". */
function orderIn(r: Ready, parent: string): string[] {
  const lines = arrows(r, parent);
  let left = r.inside(parent);
  const order: string[] = [];
  const downstream = new Map(left.map((b) => [b.id, reach(b.id, (x) => lines.filter((l) => l.from === x).map((l) => l.to))]));
  const first = (xs: SoftwareBlock[]) => [...xs].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || byText(a.id, b.id)).at(0);
  while (left.length) {
    const here = new Set(left.map((b) => b.id));
    const waits = (b: SoftwareBlock) => lines.filter((l) => l.to === b.id && here.has(l.from)).map((l) => l.from);
    const lowest = Math.min(...left.map((b) => b.order ?? Infinity));
    const next = first(left.filter((b) => !waits(b).length && (b.order === undefined || b.order === lowest)))
      ?? first(left.filter((b) => b.order !== undefined))
      ?? first(left.filter((b) => waits(b).every((w) => downstream.get(b.id)!.has(w) && downstream.get(w)!.has(b.id))))!;
    order.push(next.id);
    left = left.filter((b) => b !== next);
  }
  return order;
}

/** The port at which a value is made, through parents and hand-overs. */
function maker(r: Ready, id: string): string | undefined {
  const seen = new Set<string>();
  for (let at = id; ;) {
    if (seen.has(at)) return undefined;
    seen.add(at);
    const x = r.ports.get(at);
    const b = x && r.blocks.get(blockOf(at)!);
    if (!x || !b) return undefined;
    if (x.direction === 'in' && b.parent === undefined) return at;
    const next = x.direction === 'in' ? x.from : x.passesOn ?? (b.kind === 'parent' ? x.from : undefined);
    if (next === undefined) return x.direction === 'out' && b.kind !== 'parent' ? at : undefined;
    at = next;
  }
}
const rate = (r: Ready, id: string): number | undefined => { const seen = new Set<string>(); for (let b = r.blocks.get(id); b && !seen.has(b.id); b = b.parent ? r.blocks.get(b.parent) : undefined) { if (b.rateHz !== undefined) return b.rateHz; seen.add(b.id); } return undefined; };
const WORDS = new Set(['duration', 'sec', 'msec', 'after', 'before', 'true', 'false', 'abs', 'min', 'max']);
/** Everything that is wrong by the page, each with a key that stays the same as long as it is the same fault. */
export function wrongIn(m: Model): Set<string> {
  const r = read(m);
  const out = new Set<string>();
  const twice = <T,>(what: string, xs: T[], key: (x: T) => string | undefined, id: (x: T) => string) => { for (const [i, a] of xs.entries()) for (const b of xs.slice(i + 1)) if (key(a) !== undefined && key(a) === key(b) && id(a) !== id(b)) out.add(`${what}: ${[id(a), id(b)].sort().join(' ')}`); };
  for (const b of r.blocks.values()) {
    const P = b.parent === undefined ? undefined : r.blocks.get(b.parent);
    if (b.parent !== undefined && (!P || P.kind !== 'parent')) out.add(`no parent: ${b.id}`);
    if (reach(b.id, (x) => [r.blocks.get(x)?.parent].filter((y): y is string => !!y)).has(b.id)) out.add(`inside itself: ${b.id}`);
    twice('port name', b.ports, (x) => x.name.toLowerCase(), (x) => x.id);
    for (const x of b.ports) {
      const named = (t: { base: string } | undefined) => t && t.base.startsWith('ICD-') && !r.types.has(t.base);
      if (named(x.type)) out.add(`type gone: ${x.id}`);
      if (x.initial?.startsWith('ICD-') && ![...r.types.values()].some((t) => t.values?.some((v) => v.id === x.initial))) out.add(`value gone: ${x.id}`);
      if (x.passesOn && !r.ports.has(x.passesOn)) out.add(`passes on nothing: ${x.id}`);
      if (x.from === undefined) continue;
      const f = r.ports.get(x.from);
      const fb = f && r.blocks.get(blockOf(f.id)!);
      if (b.kind === 'logic' && x.direction === 'out') { if (!f && !b.logic?.elements.some((e) => e.id === x.from)) out.add(`line from nothing: ${x.id}`); continue; }
      if (!f || !fb) { out.add(`line from nothing: ${x.id}`); continue; }
      const fits = x.direction === 'in' ? (f.direction === 'out' ? fb.parent === b.parent && fb.parent !== undefined : fb.id === b.parent) : b.kind === 'parent' && (f.direction === 'out' ? fb.parent === b.id : fb.id === b.id);
      if (!fits) { out.add(`line out of place: ${x.id}`); continue; }
      if (f.type && x.type && text(f.type) !== text(x.type)) out.add(`types on a line: ${x.id}`);
      const [ra, rb] = [rate(r, f.direction === 'in' ? fb.id : fb.id), rate(r, b.id)];
      if (ra !== undefined && rb !== undefined && ra !== rb && !x.rateChange) out.add(`two rates: ${x.id}`);
    }
    if (P) {
      const [own, over] = [rate(r, b.id), rate(r, P.id)];
      if (own !== undefined && over !== undefined) {
        const ratio = over / own;
        if (Math.abs(ratio - Math.round(ratio)) > 1e-9 * ratio || ratio < 1) out.add(`rate does not go into that of the parent: ${b.id}`);
        else if (b.startStep !== undefined && b.startStep > Math.round(ratio)) out.add(`start step too large: ${b.id}`);
      }
    }
    for (const e of b.logic?.elements ?? []) {
      for (const [at, f] of Object.entries(e.from ?? {})) {
        const x = b.ports.find((y) => y.id === f);
        if (!x && !b.logic!.elements.some((y) => y.id === f)) out.add(`element reads nothing: ${e.id}.${at}`);
        if (x?.type && e.kind === 'compare' && e.type && text(x.type) !== text(e.type)) out.add(`number in another unit: ${e.id}`);
      }
    }
    const lines = (b.logic?.elements ?? []).flatMap((e) => Object.values(e.from ?? {}).map((f) => [f, e.id]));
    for (const e of b.logic?.elements ?? []) if (e.kind !== 'unit-delay' && reach(e.id, (x) => lines.filter(([f, t]) => f === x && b.logic!.elements.find((y) => y.id === t)?.kind !== 'unit-delay').map(([, t]) => t)).has(e.id)) out.add(`logic loop: ${e.id}`);
    const states = b.chart?.states ?? [];
    twice('state name', states, (s) => s.name.toLowerCase(), (s) => s.id);
    if (b.chart?.start && !states.some((s) => s.id === b.chart!.start)) out.add(`no start: ${b.id}`);
    for (const s of states) for (const a of [...(s.entry ?? []), ...(s.during ?? []), ...(s.exit ?? [])]) {
      const x = b.ports.find((y) => y.id === a.port);
      if (!x) out.add(`sets nothing: ${a.id}`);
      else if ((a.unit ?? '') !== (x.type?.unit ?? '') && /^[-\d.]+$/.test(a.value)) out.add(`number in another unit: ${a.id}`);
    }
    for (const t of b.chart?.transitions ?? []) {
      for (const s of [t.from, t.to]) if (!states.some((x) => x.id === s)) out.add(`transition without a state: ${t.id}`);
      const words = (t.condition ?? '').replace(/\w+::\w+/g, (w) => { const [ty, v] = w.split('::'); if (![...r.types.values()].some((x) => x.name === ty && x.values?.some((y) => y.name === v))) out.add(`condition names no value: ${t.id} ${w}`); return ''; }).match(/[A-Za-z_]\w*/g) ?? [];
      for (const w of words) if (!WORDS.has(w) && !b.ports.some((x) => x.name === w)) out.add(`condition names no port: ${t.id} ${w}`);
      for (const [q, u] of Object.entries(t.units ?? {})) if (b.ports.some((x) => x.id === q && (x.type?.unit ?? '') !== u)) out.add(`number in another unit: ${t.id}`);
    }
    twice('transition order', b.chart?.transitions ?? [], (t) => `${t.from} ${t.order}`, (t) => t.id);
  }
  for (const parent of [undefined, ...[...r.blocks.values()].filter((b) => b.kind === 'parent').map((b) => b.id)]) {
    const inside = [...r.blocks.values()].filter((b) => b.parent === parent);
    twice('block name', inside, (b) => b.name.toLowerCase(), (b) => b.id);
    if (parent === undefined) continue;
    twice('set order', inside, (b) => (b.order === undefined ? undefined : String(b.order)), (b) => b.id);
    const lines = arrows(r, parent);
    const next = (x: string) => lines.filter((l) => l.from === x).map((l) => l.to);
    const circles = lines.filter((l) => l.to === l.from || reach(l.to, next).has(l.from));
    // By its blocks: a port that was made anew does not make another circle.
    for (const l of circles) out.add(`loop: ${inside.map((b) => b.id).filter((id) => id === l.to || (reach(l.to, next).has(id) && reach(id, next).has(l.to))).sort().join(' ')}`);
    const order = orderIn(r, parent);
    for (const l of lines) if (!circles.includes(l) && order.indexOf(l.from) > order.indexOf(l.to)) out.add(`against the data: ${l.at}`);
    const signals = new Set([...inside.flatMap((b) => b.ports.filter((x) => x.direction === 'out')), ...r.blocks.get(parent)!.ports.filter((x) => x.direction === 'in')].filter((x) => !x.call).map((x) => maker(r, x.id)).filter((x): x is string => !!x));
    twice('signal name', [...signals].map((id) => r.ports.get(id)!), (x) => x.name, (x) => x.id);
  }
  const typeNames = [...r.types.values()];
  twice('type name', typeNames, (t) => t.name.toLowerCase(), (t) => t.id);
  for (const t of typeNames) {
    twice('member name', t.members ?? [], (x) => x.name.toLowerCase(), (x) => x.id);
    twice('value name', t.values ?? [], (x) => x.name.toLowerCase(), (x) => x.id);
    twice('value number', t.values ?? [], (x) => x.number, (x) => x.id);
    for (const x of t.members ?? []) if (x.type.base.startsWith('ICD-') && !r.types.has(x.type.base)) out.add(`type gone: ${x.id}`);
  }
  return out;
}

export interface OrderSeen { parent: string; mine: string[]; theirs: string[]; now: string[]; /** Two blocks that stand in an order that neither had. */ pairs: [string, string][] }
/** The parents in which the blocks that both versions have run in an order that neither had. */
export function newOrders(mine: Model, theirs: Model, merged: Model): OrderSeen[] {
  const [a, b, c] = [mine, theirs, merged].map(read);
  return [...c.blocks.values()].filter((p) => p.kind === 'parent' && a.blocks.has(p.id) && b.blocks.has(p.id)).flatMap((p) => {
    const orders = [a, b, c].map((r) => orderIn(r, p.id));
    const common = orders[2].filter((x) => orders[0].includes(x) && orders[1].includes(x));
    const [x, y, z] = orders.map((o) => o.filter((id) => common.includes(id)));
    if (text(z) === text(x) || text(z) === text(y)) return [];
    const pairs = z.flatMap((p1, i) => z.slice(i + 1).filter((p2) => x.indexOf(p1) > x.indexOf(p2) && y.indexOf(p1) > y.indexOf(p2)).map((p2): [string, string] => [p1, p2]));
    return [{ parent: p.id, mine: x, theirs: y, now: z, pairs }];
  });
}
export interface Judged { both: string[]; faults: string[]; orders: OrderSeen[]; union: Flat }
/** `result`: the two edits put together by the page alone is `union`; faults and order are of the model handed in. */
export function judge(base: Model, mine: Model, theirs: Model, merged: Model | undefined): Judged {
  const { both, union } = unionOf(flat(base), flat(mine), flat(theirs));
  if (!merged) return { both, faults: [], orders: [], union };
  const known = new Set([...wrongIn(mine), ...wrongIn(theirs)]);
  return { both, union, faults: [...wrongIn(merged)].filter((x) => !known.has(x)), orders: newOrders(mine, theirs, merged) };
}
