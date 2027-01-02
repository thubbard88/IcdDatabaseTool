import type { BlockKind, BlockPort, Chart, DataType, LogicElement, Project, SoftwareBlock } from '../../src/core/model/types';
import * as edit from '../../src/core/blocks/edit';
import { numbers } from '../../src/core/newNumbers';
import { commitChanges, pendingChanges } from '../../src/core/changes';
import { changeId } from '../../src/core/diff';
import { designOf } from '../../src/core/stored/migrate';
import { stored } from '../../src/core/stored/names';
import { sampleProject } from '../../src/webview/model/sample';

/** Random models without a fault, and random edits of a person, as the screens make them. By the reviewer of #462. */
export type Dice = { below: (n: number) => number; pick: <T>(xs: readonly T[]) => T; chance: (one: number) => boolean };
export function dice(seed: number): Dice {
  let s = (seed * 2654435761) >>> 0;
  const below = (n: number) => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * n); };
  return { below, pick: (xs) => xs[below(xs.length)], chance: (one) => below(one) === 0 };
}
const bool: DataType = { base: 'bool' };
const FT: DataType = { base: 'double', unit: 'ft' };
const MODE = 'ICD-BTY-500001';
const STATE = 'ICD-BTY-500002';

/** A root, a parent in it, and blocks of all kinds in both, joined without a loop. */
export function randomModel(d: Dice): Project {
  const p = sampleProject();
  const blocks: SoftwareBlock[] = [];
  const used = new Set<number>();
  const id = () => { for (;;) { const n = 100000 + d.below(900000); if (!used.has(n)) { used.add(n); return `ICD-BLK-${n}`; } } };
  const names = ['filter', 'nav', 'monitor', 'modes', 'guide', 'mixer', 'limits', 'voter', 'pump', 'tank'];
  let signal = 0;
  const parent = (name: string, over?: string): SoftwareBlock => {
    const me: SoftwareBlock = { id: id(), name, kind: 'parent', ...(over ? { parent: over } : { rateHz: 100, lrus: [p.devices[0].uid!] }), ports: [] };
    const give = (b: string, n: number, name2: string, direction: 'in' | 'out', type: DataType): BlockPort => ({ id: `${b}-P${100000 + n}`, name: name2, place: n, direction, type });
    me.ports.push(give(me.id, 1, 'height', 'in', FT), give(me.id, 2, 'ready', 'in', bool));
    blocks.push(me);
    const count = over ? 2 + d.below(3) : 4 + d.below(4);
    const made: BlockPort[] = [...me.ports];
    for (let i = 0; i < count; i++) {
      const kind: BlockKind = d.pick(['code', 'code', 'logic', 'chart']);
      const b: SoftwareBlock = { id: id(), name: names.splice(d.below(names.length), 1)[0] ?? `more_${blocks.length}`, kind, parent: me.id, ports: [] };
      b.ports.push(give(b.id, 1, 'value', 'in', FT), give(b.id, 2, 'go', 'in', bool));
      for (const x of b.ports) {
        const from = made.filter((y) => JSON.stringify(y.type) === JSON.stringify(x.type));
        if (from.length && !d.chance(5)) x.from = d.pick(from).id;
      }
      b.ports.push(give(b.id, 3, `on_${++signal}`, 'out', bool));
      if (kind === 'code') { b.ports.push(give(b.id, 4, `alt_${signal}`, 'out', FT)); b.source = { form: 'class', path: `src/${b.name}.cpp`, symbol: `nav::B${signal}` }; }
      if (kind === 'logic') {
        b.logic = { elements: [
          { id: `${b.id}-E100001`, kind: 'compare', from: { 1: b.ports[0].id }, op: '>', value: ['50'], type: FT },
          { id: `${b.id}-E100002`, kind: 'AND', inputs: 2, from: { 1: `${b.id}-E100001`, 2: b.ports[1].id } },
          { id: `${b.id}-E100003`, kind: 'on-delay', from: { 1: `${b.id}-E100002` }, time: { value: 2, unit: 's' } },
        ] };
        b.ports[2].from = `${b.id}-E100003`;
      }
      if (kind === 'chart') {
        b.ports.push(give(b.id, 4, `mode_${signal}`, 'out', { base: MODE }));
        b.ports[3].initial = `${MODE}-V100001`;
        const [s1, s2, s3] = [1, 2, 3].map((n) => `${b.id}-S10000${n}`);
        b.chart = { start: s1, states: [{ id: s1, name: 'Off', entry: [{ id: `${s1}-A100001`, port: b.ports[2].id, value: 'false' }] }, { id: s2, name: 'On', entry: [{ id: `${s2}-A100001`, port: b.ports[2].id, value: 'true' }] }, { id: s3, name: 'Hold' }],
          transitions: [{ id: `${b.id}-T100001`, from: s1, to: s2, condition: 'go && value > 50', units: { [b.ports[0].id]: 'ft' }, order: 1 }, { id: `${b.id}-T100002`, from: s2, to: s1, condition: '!go', order: 1 }, { id: `${b.id}-T100003`, from: s2, to: s3, condition: 'duration(go, sec) > 2', order: 2 }] } satisfies Chart;
      }
      if (d.chance(4)) b.order = i + 1;
      blocks.push(b);
      made.push(...b.ports.filter((x) => x.direction === 'out'));
    }
    return me;
  };
  const root = parent('exec');
  const inner = parent('inner', root.id);
  for (const x of inner.ports) x.from = d.pick(blocks.filter((b) => b.parent === root.id && b.id !== inner.id).flatMap((b) => b.ports).concat(root.ports).filter((y) => (y.direction === 'out' || y.id.startsWith(root.id)) && JSON.stringify(y.type) === JSON.stringify(x.type))).id;
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);
  const made = { ...p, blocks: blocks.sort(byId), blockTypes: [{ id: MODE, name: 'Mode', kind: 'enum', base: 'uint8', values: [{ id: `${MODE}-V100001`, name: 'Standby', place: 1, number: '0' }, { id: `${MODE}-V100002`, name: 'Active', place: 2, number: '1' }] }, { id: STATE, name: 'NavState', kind: 'struct', members: [{ id: `${STATE}-M100001`, name: 'height', place: 1, type: FT }, { id: `${STATE}-M100002`, name: 'speed', place: 2, type: { base: 'double', unit: 'kt' } }] }] } as unknown as Project;
  const placed = { ...made, blockPlaces: [root, inner].map((x) => ({ id: x.id, at: Object.fromEntries(blocks.filter((b) => b.parent === x.id).map((b, i) => [b.id, { x: 40 + 200 * (i % 4), y: 40 + 120 * Math.floor(i / 4) }])) })).sort(byId) };
  return { ...placed, committed: designOf(stored(placed)), commitDraft: '' };
}

const changeIn = (p: Project, id: string, change: (b: SoftwareBlock) => void): Project => ({ ...p, blocks: p.blocks!.map((b) => { if (b.id !== id) return b; const next = structuredClone(b) as SoftwareBlock; change(next); return next; }) as Project['blocks'] });
const ok = (r: edit.Result): Project | undefined => ('refused' in r ? undefined : r.project);
type Act = (p: Project, d: Dice, n: ReturnType<typeof numbers>) => Project | undefined;
const any = (p: Project, d: Dice, kind?: BlockKind) => { const of = (p.blocks ?? []).filter((b) => b.parent !== undefined && (!kind || b.kind === kind)); return of.length ? d.pick(of) : undefined; };
const sixth = (d: Dice) => 100000 + d.below(900000);
/** A line as a person draws it: no loop that they would see, as the check is on the diagram before them. */
const draw: Act = (p, d) => {
  const b = any(p, d);
  const inPorts = b?.ports.filter((x) => x.direction === 'in' && !x.call);
  if (!b || !inPorts?.length) return undefined;
  const to = d.pick(inPorts);
  const from = p.blocks!.flatMap((x) => (x.parent === b.parent && x.id !== b.id ? x.ports.filter((y) => y.direction === 'out') : x.id === b.parent ? x.ports.filter((y) => y.direction === 'in') : [])).filter((y) => JSON.stringify(y.type) === JSON.stringify(to.type));
  if (!from.length) return undefined;
  const free = to.from === undefined ? p : ok(edit.removeLine(p, to.id));
  return free && ok(edit.joinPorts(free, d.pick(from).id, to.id, d.chance(3) ? { delayed: true } : {}));
};
export const ACTS: Record<string, Act> = {
  'draws a line': draw,
  'draws a line again': draw,
  'takes a line out': (p, d) => { const b = any(p, d); const x = b?.ports.find((y) => y.direction === 'in' && y.from); return x && ok(edit.removeLine(p, x.id)); },
  'turns a delay': (p, d) => { const b = any(p, d); const x = b?.ports.find((y) => y.direction === 'in' && y.from); return b && x && changeIn(p, b.id, (c) => { const y = c.ports.find((z) => z.id === x.id)!; if (y.delayed) delete y.delayed; else y.delayed = true; }); },
  'renames a block': (p, d) => { const b = any(p, d); return b && ok(edit.renameBlock(p, b.id, d.pick(['alpha', 'beta', 'gamma', `n${d.below(99)}`]))); },
  'renames a port': (p, d) => { const b = any(p, d); return b?.ports.length ? ok(edit.renamePort(p, d.pick(b.ports).id, d.pick(['level', 'flag', `p${d.below(99)}`]))) : undefined; },
  'removes a block': (p, d) => { const b = any(p, d); return b && ok(edit.removeBlock(p, b.id)); },
  'adds a block': (p, d, n) => {
    const parent = d.pick(p.blocks!.filter((b) => b.kind === 'parent'));
    const r = edit.addBlock(p, { name: d.pick(['alpha', 'beta', `new${d.below(50)}`]), kind: 'code', parent: parent.id }, n);
    if ('refused' in r) return undefined;
    const i = edit.addPort(r.project, r.id!, { name: 'value', direction: 'in', type: FT }, n);
    if ('refused' in i) return undefined;
    const from = i.project.blocks!.filter((b) => b.parent === parent.id && b.id !== r.id).flatMap((b) => b.ports).filter((x) => x.direction === 'out' && JSON.stringify(x.type) === JSON.stringify(FT));
    const lined = from.length ? ok(edit.joinPorts(i.project, d.pick(from).id, i.id!)) ?? i.project : i.project;
    return ok(edit.addPort(lined, r.id!, { name: d.pick(['extra', `x${d.below(50)}`]), direction: 'out', type: FT }, n));
  },
  'moves a block': (p, d) => { const b = any(p, d); const to = d.pick(p.blocks!.filter((x) => x.kind === 'parent')); return b && to.id !== b.parent ? ok(edit.moveBlock(p, b.id, to.id)) : undefined; },
  'sets a rate': (p, d) => { const b = any(p, d); const r = b && ok(edit.setRate(p, b.id, d.pick([100, 50, 25, undefined]), d.pick([undefined, 2]))); return r && { ...r, blocks: r.blocks!.map((x) => ({ ...x, ports: x.ports.map((y) => { const f = y.from && /^ICD-BLK-\d+/.exec(y.from)![0]; const rate = (id: string): number | undefined => { const z = r.blocks!.find((w) => w.id === id); return z?.rateHz ?? (z?.parent ? rate(z.parent) : undefined); }; if (x.kind === 'logic' && y.direction === 'out') return y; return f && rate(f) !== rate(x.id) ? { ...y, rateChange: true as const } : y; }) })) as Project['blocks'] }; },
  'sets an order': (p, d) => { const b = any(p, d); const taken = new Set(p.blocks!.filter((x) => x.parent === b?.parent).map((x) => x.order)); const o = d.pick([1, 2, 3, 4, 5, 6, undefined]); return b && (o === undefined || !taken.has(o)) ? ok(edit.setOrder(p, b.id, o)) : undefined; },
  'changes a unit': (p, d) => { const b = any(p, d); const x = b?.ports.find((y) => y.type?.unit); return x && ok(edit.setPort(p, x.id, { type: { base: 'double', unit: d.pick(['m', 'km', 'ft']) } })); },
  'sets a first value': (p, d) => { const b = any(p, d); const x = b?.ports.filter((y) => y.direction === 'out').at(-1); return x && x.type?.base === 'double' ? ok(edit.setPort(p, x.id, { initial: String(d.below(9)) })) : undefined; },
  'moves a port': (p, d) => { const b = any(p, d); return b?.ports.length ? ok(edit.movePort(p, d.pick(b.ports).id, 1 + d.below(4))) : undefined; },
  'adds a port': (p, d, n) => { const b = any(p, d, 'code'); return b && ok(edit.addPort(p, b.id, { name: d.pick(['extra', `y${d.below(50)}`]), direction: d.pick(['in', 'out']), type: FT }, n)); },
  'removes a port': (p, d) => { const b = any(p, d); return b?.ports.length ? ok(edit.removePort(p, d.pick(b.ports).id)) : undefined; },
  'changes a comparison': (p, d) => { const b = any(p, d, 'logic'); return b && changeIn(p, b.id, (c) => { const e = c.logic!.elements.find((x) => x.kind === 'compare'); if (e) { const port = c.ports.find((x) => x.id === e.from?.[1]); if (d.chance(2)) e.op = d.pick(['<', '>=']); else e.value = [String(50 + d.below(20))]; if (port?.type) e.type = port.type; } }); },
  'changes a time': (p, d) => { const b = any(p, d, 'logic'); return b && changeIn(p, b.id, (c) => { const e = c.logic!.elements.find((x) => x.time); if (e) e.time = d.pick([{ value: 500, unit: 'ms' as const }, { value: 3, unit: 's' as const }]); }); },
  'adds an element': (p, d) => { const b = any(p, d, 'logic'); return b && changeIn(p, b.id, (c) => { const out = c.ports.find((x) => x.direction === 'out'); if (!out?.from) return; const e: LogicElement = { id: `${c.id}-E${sixth(d)}`, kind: 'NOT', from: { 1: out.from } }; c.logic!.elements.push(e); c.logic!.elements.sort((a, z) => (a.id < z.id ? -1 : 1)); out.from = e.id; }); },
  'takes an element out': (p, d) => { const b = any(p, d, 'logic'); return b && changeIn(p, b.id, (c) => { const e = d.pick(c.logic!.elements); const before = e.from?.[1]; c.logic!.elements = c.logic!.elements.filter((x) => x !== e); for (const x of c.logic!.elements) for (const [k, f] of Object.entries(x.from ?? {})) if (f === e.id) { if (before) x.from![k] = before; else delete x.from![k]; } for (const x of c.ports) if (x.from === e.id) { if (before) x.from = before; else delete x.from; } }); },
  'changes a condition': (p, d) => { const b = any(p, d, 'chart'); return b && changeIn(p, b.id, (c) => { const t = c.chart!.transitions[0]; const [v, g] = ['P100001', 'P100002'].map((x) => c.ports.find((y) => y.id.endsWith(x))); if (!t || !v || !g) return; const unit = v.type?.unit; t.condition = d.pick([`${v.name} > ${60 + d.below(9)}`, `!${g.name}`]); if (t.condition.startsWith(v.name) && unit) t.units = { [v.id]: unit }; else delete t.units; }); },
  'leads a transition elsewhere': (p, d) => { const b = any(p, d, 'chart'); return b && changeIn(p, b.id, (c) => { const t = c.chart!.transitions.at(-1); if (t) t.to = d.pick(c.chart!.states).id; }); },
  'adds a transition': (p, d) => { const b = any(p, d, 'chart'); return b && changeIn(p, b.id, (c) => { const from = d.pick(c.chart!.states).id; const g = c.ports.find((x) => x.id.endsWith('P100002')); c.chart!.transitions.push({ id: `${c.id}-T${sixth(d)}`, from, to: d.pick(c.chart!.states).id, condition: g ? g.name : 'true', order: 1 + Math.max(0, ...c.chart!.transitions.filter((t) => t.from === from).map((t) => t.order)) }); c.chart!.transitions.sort((a, z) => (a.id < z.id ? -1 : 1)); }); },
  'removes a state': (p, d) => { const b = any(p, d, 'chart'); return b && b.chart!.states.length > 1 ? changeIn(p, b.id, (c) => { const s = c.chart!.states.pop()!; c.chart!.transitions = c.chart!.transitions.filter((t) => t.from !== s.id && t.to !== s.id); }) : undefined; },
  'changes an action': (p, d) => { const b = any(p, d, 'chart'); return b && changeIn(p, b.id, (c) => { const a = c.chart!.states[0].entry?.[0]; if (a) a.value = a.value === 'true' ? 'false' : 'true'; }); },
  'adds a value': (p, d, n) => { const t = p.blockTypes?.find((x) => x.id === MODE); return t && ok(edit.setBlockType(p, { ...t, values: [...t.values!, { name: d.pick(['Fault', `V${d.below(50)}`]), place: t.values!.length + 1, number: String(t.values!.length + d.below(2)) }] }, n)); },
  'renames a value': (p, d, n) => { const t = p.blockTypes?.find((x) => x.id === MODE); return t && ok(edit.setBlockType(p, { ...t, values: t.values!.map((v, i) => (i ? v : { ...v, name: d.pick(['Idle', 'Rest']) })) }, n)); },
  'changes a member': (p, d, n) => { const t = p.blockTypes?.find((x) => x.id === STATE); return t && ok(edit.setBlockType(p, { ...t, members: t.members!.map((v, i) => (i === d.below(2) ? { ...v, type: { ...v.type, unit: d.pick(['m', 'km']) } } : v)) }, n)); },
  'describes a block': (p, d) => { const b = any(p, d); return b && ok(edit.setBlock(p, b.id, { description: `Says ${d.below(9)}` })); },
  'makes a block anew': (p, d) => { const b = any(p, d); if (!b) return undefined; const gone = ok(edit.removeBlock(p, b.id)); const id = `ICD-BLK-${sixth(d)}`; return gone && { ...gone, blocks: [...gone.blocks!, JSON.parse(JSON.stringify(b).split(b.id).join(id)) as SoftwareBlock].sort((a, z) => (a.id < z.id ? -1 : 1)) as Project['blocks'] }; },
  'adds a copy': (p, d) => { const b = any(p, d); if (!b) return undefined; const id = `ICD-BLK-${sixth(d)}`; const copy = JSON.parse(JSON.stringify(b).split(b.id).join(id)) as SoftwareBlock; copy.name = `copy${d.below(50)}`; delete copy.order; for (const x of copy.ports) if (x.direction === 'out') x.name = `c${d.below(900)}`; return { ...p, blocks: [...p.blocks!, copy].sort((a, z) => (a.id < z.id ? -1 : 1)) as Project['blocks'] }; },
  'makes a port anew': (p, d) => { const b = any(p, d); const x = b?.ports.length ? d.pick(b.ports) : undefined; return b && x && changeIn(p, b.id, (c) => { const id = `${c.id}-P${sixth(d)}`; const text = JSON.stringify(c).split(x.id).join(id); Object.assign(c, JSON.parse(text)); c.ports.sort((a, z) => (a.id < z.id ? -1 : 1)); }); },
  'adds a call': (p, d, n) => { const [a, b] = [any(p, d, 'code'), any(p, d, 'code')]; if (!a || !b || a === b || a.parent !== b.parent) return undefined; const call = { parameters: [] }; const name = `ask${d.below(99)}`; const one = edit.addPort(p, a.id, { name, direction: 'out', call }, n); if ('refused' in one) return undefined; const two = edit.addPort(one.project, b.id, { name, direction: 'in', call }, n); return 'refused' in two ? undefined : ok(edit.joinPorts(two.project, one.id!, two.id!)); },
  'hands a value on': (p, d) => { const b = any(p, d, 'code'); const [i, o] = [b?.ports.find((x) => x.direction === 'in' && x.type?.unit), b?.ports.find((x) => x.direction === 'out' && x.type?.unit)]; return i && o && ok(edit.setPort(p, o.id, { passesOn: i.id })); },
  'moves the parent': (p, d) => { const all = p.blocks!.filter((b) => b.kind === 'parent'); const [a, b] = [d.pick(all), d.pick(all)]; return a.parent && a !== b ? ok(edit.moveBlock(p, a.id, b.id)) : undefined; },
  'adds a parent': (p, _d, n) => { const root = p.blocks!.find((b) => b.kind === 'parent' && b.parent === undefined); return root && ok(edit.addBlock(p, { name: `group${_d.below(50)}`, kind: 'parent', parent: root.id }, n)); },
  'says who runs it': (p, d) => { const root = p.blocks!.find((b) => b.parent === undefined); return root && ok(edit.setBlock(p, root.id, { lrus: [d.pick(p.devices).uid!, d.pick(p.devices).uid!].filter((x, i, all) => all.indexOf(x) === i).sort() })); },
  'binds a root port': (p, d) => { const root = p.blocks!.find((b) => b.parent === undefined); return root && changeIn(p, root.id, (c) => { c.ports[0].icd = [{ id: `${c.ports[0].id}-B100001`, signal: d.pick(p.signals).id }]; }); },
  'uses the struct': (p, d, n) => { const b = any(p, d, 'code'); return b && p.blockTypes?.some((t) => t.id === STATE) ? ok(edit.addPort(p, b.id, { name: `s${d.below(99)}`, direction: 'out', type: { base: STATE } }, n)) : undefined; },
  'removes the struct': (p) => ok(edit.removeBlockType(p, STATE)),
  'uses a value': (p, d) => { const b = any(p, d, 'chart'); return b && changeIn(p, b.id, (c) => { const x = c.ports.find((y) => y.type?.base === MODE); if (x) x.initial = `${MODE}-V100002`; }); },
  'removes a value': (p, d, n) => { const t = p.blockTypes?.find((x) => x.id === MODE); return t && ok(edit.setBlockType(p, { ...t, values: t.values!.filter((v) => v.id !== `${MODE}-V100002`) }, n)); },
  'changes a source': (p, d) => { const b = any(p, d, 'code'); return b?.source && ok(edit.setSource(p, b.id, { ...b.source, ...d.pick([{ path: `src/p${d.below(9)}.cpp` }, { target: '//a:b' }, { symbol: 'nav::Other' }]) })); },
  'moves it on the diagram': (p, d) => { const b = any(p, d); return b && ok(edit.setPlaces(p, b.parent!, { [b.id]: { x: d.below(900), y: d.below(900) } })); },
};
export const NAMES = Object.keys(ACTS);
/** One to `most` edits one after the other. What is refused is left out, as a person would see the refusal. */
export function edited(p: Project, d: Dice, most: number, commits = false): { project: Project; did: string[] } {
  const n = numbers((below) => d.below(below));
  const did: string[] = [];
  let now = p;
  for (let left = 1 + d.below(most), tries = 0; left && tries < 40; tries++) {
    const name = d.pick(NAMES);
    const next = ACTS[name](now, d, n);
    if (!next || next === now) continue;
    now = next; did.push(name); left--;
  }
  if (commits) { const c = commitChanges(now, pendingChanges(now).map(changeId), { message: did.join(', '), author: 'A. Writer', date: '2026-05-06T07:08:09.000Z' }); return { project: c, did: [...did, 'commits'] }; }
  return { project: now, did };
}
