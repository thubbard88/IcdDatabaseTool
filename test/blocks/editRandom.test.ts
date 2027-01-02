// @vitest-environment node
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import * as edit from '../../src/core/blocks/edit';
import type { ChangedType, Result } from '../../src/core/blocks/edit';
import { blockById, blockOfPort, blocksOf, portById } from '../../src/core/blocks/find';
import type { BlockKind, BlockPort, DataType, Project, SoftwareBlock } from '../../src/core/model/types';
import { numbers } from '../../src/core/newNumbers';
import { designOf } from '../../src/core/stored/migrate';
import { stored } from '../../src/core/stored/names';
import { sampleProject } from '../../src/webview/model/sample';
import { fromFiles, toFiles } from '../present';
import { withBlocks } from './fixture';

/*
 * Issues #429 and #441: random edits of random models, also broken ones as a Git merge can leave them. What must hold after every edit
 * is worked out here by itself, and not by the functions of edit.ts. A failure names the seed. SEEDS=500 runs more of them.
 */

const SEEDS = Number(process.env.SEEDS ?? 30);
const EDITS = 80;

type Random = (below: number) => number;
/** mulberry32 */
function randomFrom(seed: number): Random {
  let a = seed * 7919 + 1;
  return (below) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}

/** Any write to it throws. What is frozen already is not gone through again. */
function frozen<T>(x: T): T {
  if (typeof x === 'object' && x !== null && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(frozen); }
  return x;
}

/* ---------- What must hold ---------- */

const portsOf = (p: Project) => blocksOf(p).flatMap((b) => b.ports);
const typesOf = (p: Project) => p.blockTypes ?? [];

/** Every record with an ID, by its ID. */
function records(p: Project): Map<string, object> {
  const all = new Map<string, object>();
  for (const b of blocksOf(p)) {
    all.set(b.id, b);
    for (const x of b.ports) { all.set(x.id, x); for (const a of x.call?.parameters ?? []) all.set(a.id, a); }
    for (const e of b.logic?.elements ?? []) all.set(e.id, e);
    for (const s of b.chart?.states ?? []) all.set(s.id, s);
    for (const t of b.chart?.transitions ?? []) all.set(t.id, t);
  }
  for (const t of typesOf(p)) { all.set(t.id, t); for (const x of [...(t.members ?? []), ...(t.values ?? [])]) all.set(x.id, x); }
  return all;
}

const isBasic = (base: string) => !base.startsWith('ICD-');
/** Every reference to something that is not there, as text. */
function dangling(p: Project): string[] {
  const there = records(p);
  const out: string[] = [];
  const ref = (at: string, id: string | undefined) => { if (id !== undefined && !there.has(id)) out.push(`${at} -> ${id}`); };
  const type = (at: string, t: DataType | undefined) => { if (t && !isBasic(t.base)) ref(at, t.base); };
  const value = (at: string, text: string | undefined) => { if (text?.startsWith('ICD-')) ref(at, text); };
  for (const b of blocksOf(p)) {
    ref(`${b.id} parent`, b.parent);
    for (const x of b.ports) {
      ref(`${x.id} from`, x.from); ref(`${x.id} calls`, x.calls); ref(`${x.id} passesOn`, x.passesOn);
      type(`${x.id} type`, x.type); value(`${x.id} initial`, x.initial); type(`${x.id} returns`, x.call?.returns);
      for (const a of x.call?.parameters ?? []) type(a.id, a.type);
    }
    for (const e of b.logic?.elements ?? []) { Object.values(e.from ?? {}).forEach((f) => ref(`${e.id} from`, f)); type(e.id, e.type); value(`${e.id} start`, e.start); e.value?.forEach((v) => value(`${e.id} value`, v)); }
    for (const s of b.chart?.states ?? []) for (const a of [...(s.entry ?? []), ...(s.during ?? []), ...(s.exit ?? [])]) ref(`${a.id} port`, a.port);
    for (const t of b.chart?.transitions ?? []) Object.keys(t.units ?? {}).forEach((u) => ref(`${t.id} units`, u));
  }
  for (const t of typesOf(p)) for (const m of t.members ?? []) { type(m.id, m.type); value(`${m.id} initial`, m.initial); }
  for (const d of p.blockPlaces ?? []) { ref('places', d.id); Object.keys(d.at).forEach((k) => ref(`places ${d.id}`, k)); }
  return out;
}

/** Why the line that this port stores has no meaning, by the table in section 3 of the design page. */
function wrongLine(p: Project, to: BlockPort): string | undefined {
  const b = blockById(p, blockOfPort(to.id)!)!;
  if (to.calls !== undefined && to.from !== undefined) return 'has two lines';
  if (to.calls !== undefined) {
    const next = portById(p, to.calls);
    if (!next) return 'calls nothing';
    const c = blockById(p, blockOfPort(next.id)!)!;
    if (!to.call || !next.call || b === c) return 'is no call';
    const ok = to.direction === 'in' ? next.direction === 'in' && c.parent === b.id
      : next.direction === 'in' ? b.parent !== undefined && b.parent === c.parent : b.parent === c.id;
    return ok ? undefined : 'calls a block that is no neighbour';
  }
  if (to.from === undefined) return to.delayed || to.rateChange ? 'has marks without a line' : undefined;
  if (to.call) return 'is a call port with a value';
  if (to.direction === 'out' && to.delayed) return 'is a delayed out port';
  const element = b.logic?.elements.some((e) => e.id === to.from);
  if (to.direction === 'out' && b.kind === 'logic') return element || b.ports.some((x) => x.id === to.from && x.direction === 'in') ? undefined : 'comes from outside the logic diagram';
  const from = portById(p, to.from);
  if (!from) return 'comes from nothing';
  if (from.call) return 'comes from a call port';
  const a = blockById(p, blockOfPort(from.id)!)!;
  if (to.direction === 'out') {
    if (b.kind !== 'parent') return 'goes to the out port of a block that is no parent';
    return (from.direction === 'in' && a === b) || (from.direction === 'out' && a !== b && a.parent === b.id) ? undefined : 'does not lie inside the parent';
  }
  if (b.parent === undefined) return 'goes to an in port of a root';
  if (a === b) return from.direction === 'out' && to.delayed ? undefined : 'joins a block to itself without a delay';
  return (from.direction === 'out' && a.parent === b.parent) || (from.direction === 'in' && a.id === b.parent) ? undefined : 'joins blocks that are no neighbours';
}
const wrongLines = (p: Project) => portsOf(p).filter((x) => wrongLine(p, x)).map((x) => x.id);

const insideItself = (p: Project, id: string): boolean => {
  const seen = new Set<string>();
  for (let at = blockById(p, id)?.parent; at !== undefined && !seen.has(at); at = blockById(p, at)?.parent) { if (at === id) return true; seen.add(at); }
  return false;
};

const FORM = /^ICD-(BLK-\d{6}(-P\d{6}(-A\d{6})?|-S\d{6}(-A\d{6})?|-[ET]\d{6})?|BTY-\d{6}(-[MV]\d{6})?)$/;
const news = (after: string[], before: string[]) => { const had = new Set(before); return after.filter((x) => !had.has(x)); };

function check(name: string, p: Project, r: Result, ever: Set<string>, sort = 'whole'): void {
  if ('refused' in r) {
    expect(Object.keys(r)).toEqual(['refused']);
    expect(r.refused).toMatch(/^[^]{8,}\.$/);
    expect(r.refused).not.toMatch(/ICD-(BLK|BTY)/);
    return;
  }
  const q = r.project;
  const [was, is] = [records(p), records(q)];
  // What is the same is the same object, and so is the project when nothing changed.
  for (const [id, x] of was) if (is.has(id) && is.get(id) !== x) expect(isDeepStrictEqual(is.get(id), x), `${id} is a copy`).toBe(false);
  if (q !== p) expect(isDeepStrictEqual(q, p), 'the project is a copy').toBe(false);
  for (const key of Object.keys(p) as (keyof Project)[]) if (!['blocks', 'blockTypes', 'blockPlaces', 'removedIds'].includes(key)) expect(q[key]).toBe(p[key]);
  for (const d of q.blockPlaces ?? []) { const old = p.blockPlaces?.find((x) => x.id === d.id); if (old && old !== d) expect(isDeepStrictEqual(old, d)).toBe(false); }
  // Lists by ID. None is there when it is empty.
  for (const list of [q.blocks, q.blockTypes, q.blockPlaces]) if (list) expect(list.length).toBeGreaterThan(0);
  const lists = [q.blocks, q.blockTypes, q.blockPlaces, ...blocksOf(q).map((b) => b.ports), ...portsOf(q).map((x) => x.call?.parameters), ...typesOf(q).flatMap((t) => [t.members, t.values])];
  for (const list of lists) { const ids = (list ?? []).map((x) => x.id); expect(ids.every((id, i) => i === 0 || ids[i - 1] < id), `sorted: ${ids.join()}`).toBe(true); }
  // What went is noted, by its own ID or that of what it was in.
  const noted = (id: string): boolean => !!q.removedIds?.[id] || (FORM.test(id.slice(0, id.lastIndexOf('-'))) && noted(id.slice(0, id.lastIndexOf('-'))));
  expect([...was.keys()].filter((id) => !is.has(id) && !noted(id)), 'IDs that went and are not noted').toEqual([]);
  // New IDs.
  for (const id of is.keys()) if (!was.has(id)) { expect(id).toMatch(FORM); expect(ever.has(id), `${id} was given before`).toBe(false); }
  // Nothing new that leads nowhere, no new line without a meaning, and no block that is inside itself now.
  // A copy of what was broken, and a line led through a new block, are broken in the same way at other places.
  if (sort === 'whole' || (name !== 'pasteBlocks' && name !== 'wrapBlocks')) {
    expect(news(dangling(q), dangling(p)), 'references to what is gone').toEqual([]);
    expect(news(wrongLines(q), wrongLines(p)).map((id) => `${id} ${wrongLine(q, portById(q, id)!)}`), 'lines without a meaning').toEqual([]);
  }
  expect(news(blocksOf(q).filter((b) => insideItself(q, b.id)).map((b) => b.id), blocksOf(p).filter((b) => insideItself(p, b.id)).map((b) => b.id))).toEqual([]);
  // All that went is named, and nothing else.
  const gone = r.gone ?? [];
  const named = (what: string, id: string) => gone.some((g) => g.what === what && g.id === id);
  for (const b of blocksOf(p)) {
    if (!is.has(b.id)) expect(named('block', b.id), `block ${b.id} in gone`).toBe(true);
    for (const x of b.ports) {
      const now = is.get(x.id) as BlockPort | undefined;
      if (!now) expect(named('port', x.id), `port ${x.id} in gone`).toBe(true);
      const line = x.from ?? x.calls;
      // A line that crosses the edge of a new parent stays, through a port of it.
      if (line !== undefined && (now?.from ?? now?.calls) !== line && !(name === 'wrapBlocks' && (now?.from ?? now?.calls) !== undefined)) expect(named('line', x.id), `line ${x.id} in gone`).toBe(true);
      if (now && x.passesOn !== undefined && now.passesOn === undefined && name !== 'setPort') expect(named('port', x.id), `passes on ${x.id} in gone`).toBe(true);
      if (now && x.icd && !now.icd) expect(named('port', x.id)).toBe(true);
    }
    const kept = is.get(b.id) as SoftwareBlock | undefined;
    for (const key of ['order', 'startStep', 'lrus'] as const) if (name === 'moveBlock' && kept && b[key] !== undefined && kept[key] === undefined) expect(named('block', b.id)).toBe(true);
  }
  for (const g of gone) expect(g.text).not.toMatch(/ICD-(BLK|BTY)|undefined/);
  // A new name changes the name and the text of charts, and nothing else.
  if (name === 'renamePort' || name === 'renameType') {
    const plain = (x: Project) => ({ blocks: blocksOf(x).map((b) => ({ ...b, chart: undefined, ports: b.ports.map((y) => ({ ...y, name: '' })) })), types: typesOf(x).map((t) => ({ ...t, name: '', values: t.values?.map((v) => ({ ...v, name: '' })) })) });
    expect(isDeepStrictEqual(plain(q), plain(p))).toBe(true);
    for (const b of blocksOf(p)) if (!b.chart) expect(name === 'renamePort' && b.ports.some((x) => (is.get(x.id) as BlockPort).name !== x.name) ? b : blockById(q, b.id)).toBe(b);
  }
}

/* ---------- Random edits ---------- */

const NAMES = ['alpha', 'beta', 'gamma', 'Delta', 'alarm', 'mode', 'x1', 'class', 'Mode', 'Standby', 'step', 'a b'];
const KINDS: BlockKind[] = ['parent', 'parent', 'code', 'chart', 'logic'];

function randomEdit(p: Project, first: Project, n: Random, from: ReturnType<typeof numbers>): [string, Result] {
  const one = <T,>(list: readonly T[]): T => list[n(list.length)];
  const maybe = <T,>(x: T): T | undefined => (n(3) ? x : undefined);
  const block = () => (n(40) && blocksOf(p).length ? one(blocksOf(p)).id : 'ICD-BLK-999999');
  const port = () => (n(40) && portsOf(p).length ? one(portsOf(p)).id : 'ICD-BLK-999999-P999999');
  const name = () => (n(2) ? one(NAMES) : `n${n(1000)}`);
  const type = (): DataType => ({ base: n(3) || !typesOf(p).length ? one(['bool', 'double', 'uint8', 'nothing']) : one(typesOf(p)).id, ...(n(6) === 0 && { length: n(5) }), ...(n(4) === 0 && { unit: 'm' }) });
  const values = typesOf(p).flatMap((t) => t.values?.map((v) => v.id) ?? []);
  const initial = () => (n(3) || !values.length ? one(['0', 'true', '1.5', 'nan']) : one(values));
  const known = portsOf(p).flatMap((x) => x.call?.parameters ?? []);
  const call = () => ({ parameters: Array.from({ length: n(3) }, (_, i) => ({ id: n(2) && known.length ? one(known).id : '', name: `p${i}`, place: i + 1, type: type(), direction: one(['in', 'out'] as const) })), returns: maybe(type()) });
  const entry = (i: number) => ({ name: `e${i}`, place: i + 1 });
  switch (n(26)) {
    case 22: case 23: {
      const parents = blocksOf(p).filter((b) => b.kind === 'parent' && blocksOf(p).some((x) => x.parent === b.id));
      if (!parents.length) return ['none', { project: p }];
      const outer = one(parents).id;
      const chosen = blocksOf(p).filter((b) => b.parent === outer && n(2)).map((b) => b.id);
      return ['wrapBlocks', edit.wrapBlocks(p, chosen, name(), from)];
    }
    case 24: case 25: {
      // Else the model only grows.
      if (blocksOf(p).length > 30) return ['none', { project: p }];
      // Now and then from an earlier state, as a person pastes after more edits.
      const taken = n(4) ? p : first;
      const ids = [0, 1].slice(n(2)).map(() => (blocksOf(taken).length ? one(blocksOf(taken)).id : 'ICD-BLK-999999'));
      const r = edit.pasteBlocks(p, { from: taken, ids, parent: maybe(block()) }, from);
      if ('project' in r) {
        // No requirement gets a second owner.
        const owned = (x: Project) => blocksOf(x).flatMap((b) => b.lowLevel?.map((q) => q.id) ?? []).sort();
        expect(owned(r.project)).toEqual(owned(p));
        expect(r.project.blocks!.length).toBeGreaterThan(blocksOf(p).length);
      }
      return ['pasteBlocks', r];
    }
    case 0: case 1: return ['addBlock', edit.addBlock(p, { name: name(), kind: one(KINDS), parent: maybe(block()) }, from)];
    case 2: return ['renameBlock', edit.renameBlock(p, block(), name())];
    case 3: return ['setBlockKind', edit.setBlockKind(p, block(), one(KINDS))];
    case 4: return ['moveBlock', edit.moveBlock(p, block(), n(4) ? block() : undefined)];
    case 5: {
      const id = block();
      const listed = edit.whatGoesWith(p, id);
      // Most of them only now and then, or the model stays small.
      if (n(3)) return ['renameBlock', edit.renameBlock(p, id, name())];
      const r = edit.removeBlock(p, id);
      if ('project' in r) expect(r.gone).toEqual(listed);
      return ['removeBlock', r];
    }
    case 6: case 7: case 8: return ['addPort', edit.addPort(p, block(), { name: name(), direction: one(['in', 'out'] as const), ...(n(4) ? { type: maybe(type()) } : { call: call() }) }, from)];
    case 9: {
      const id = port();
      const own = blockById(p, blockOfPort(id)!)?.ports ?? [];
      return ['setPort', edit.setPort(p, id, { ...(n(3) === 0 && { type: maybe(type()) }), ...(n(5) === 0 && { call: maybe(call()) }), ...(n(3) === 0 && { optional: maybe(true as const) }), ...(n(3) === 0 && { passesOn: maybe(own.length ? one(own).id : id) }), ...(n(3) === 0 && { initial: maybe(initial()) }) }, from)];
    }
    case 10: return ['renamePort', edit.renamePort(p, port(), name())];
    case 11: return ['movePort', edit.movePort(p, port(), n(8))];
    case 12: return ['removePort', edit.removePort(p, port())];
    case 13: case 14: case 15: {
      const marks = { ...(n(3) === 0 && { delayed: n(3) > 0 }), ...(n(3) === 0 && { rateChange: n(3) > 0 }) };
      const [a, b] = [port(), port()];
      const r = edit.joinPorts(p, a, b, marks);
      if ('project' in r) {
        // The line that was asked for, in the place of none.
        const line = portById(r.project, r.id!)!;
        expect(wrongLine(r.project, line)).toBeUndefined();
        expect([line.from ?? line.id, line.calls ?? line.id]).toEqual([a, b]);
        const before = portById(p, r.id!)!;
        expect([undefined, line.from ?? line.calls]).toContain(before.from ?? before.calls);
      }
      return ['joinPorts', r];
    }
    case 16: return ['removeLine', edit.removeLine(p, port())];
    case 17: return n(2) ? ['setRate', edit.setRate(p, block(), maybe(n(100)), maybe(n(4)))] : ['setOrder', edit.setOrder(p, block(), maybe(n(4)))];
    case 18: return ['addBlockType', edit.addBlockType(p, n(2) ? { name: name(), kind: 'struct', members: [0, 1].slice(n(2)).map((i) => ({ ...entry(i), type: type(), ...(n(2) && { initial: initial() }) })) } : { name: name(), kind: 'enum', base: 'uint8', values: [0, 1].map((i) => ({ ...entry(i), number: String(i) })) }, from)];
    case 19: {
      if (!typesOf(p).length) return ['none', { project: p }];
      const t = one(typesOf(p)) as ChangedType;
      if (n(2)) return ['renameType', edit.setBlockType(p, { ...t, name: name(), ...(t.values && { values: t.values.map((v) => (n(2) ? { ...v, name: `v${n(100)}` } : v)) }) }, from)];
      const less = <T,>(list: T[] | undefined) => list?.filter(() => n(3));
      return ['setBlockType', edit.setBlockType(p, { ...t, ...(t.members && { members: [...less(t.members)!, { id: one([...t.members.map((m) => m.id), 'x']), name: 'extra', place: 9, type: type() }] }), ...(t.values && { values: less(t.values) }) }, from)];
    }
    case 20: return ['removeBlockType', edit.removeBlockType(p, typesOf(p).length ? one(typesOf(p)).id : 'ICD-BTY-999999')];
    default: {
      const id = block();
      const keys = blocksOf(p).filter((b) => b.parent === id).map((b) => b.id);
      return ['setPlaces', edit.setPlaces(p, id, Object.fromEntries(keys.map((k) => [k, maybe({ x: n(9), y: n(9) })])))];
    }
  }
}

/** As a Git merge or a hand can leave it: references to anything or nothing, and blocks inside each other. The shape stays right. */
function broken(p: Project, n: Random): Project {
  const one = <T,>(list: readonly T[]): T => list[n(list.length)];
  const ids = { block: [...blocksOf(p).map((b) => b.id), 'ICD-BLK-888888'], port: [...portsOf(p).map((x) => x.id), 'ICD-BLK-888888-P888888'] };
  const blocks = blocksOf(p).map((b) => ({
    ...b,
    ...(n(4) === 0 && { parent: one(ids.block) }), ...(n(6) === 0 && { kind: one(KINDS) }), ...(n(6) === 0 && { name: one(NAMES) }), ...(n(6) === 0 && { lrus: ['gone'] }),
    ports: b.ports.map((x) => ({
      ...x,
      ...(n(5) === 0 && { from: one(ids.port) }), ...(n(9) === 0 && { calls: one(ids.port) }), ...(n(9) === 0 && { passesOn: one([...b.ports.map((y) => y.id), 'ICD-BLK-888888-P888888']) }), ...(n(9) === 0 && { delayed: true as const }),
      ...(n(9) === 0 && { type: { base: 'ICD-BTY-888888' } }), ...(n(9) === 0 && { initial: 'ICD-BTY-888888-V888888' }), ...(n(9) === 0 && { place: 1 }), ...(n(9) === 0 && { call: { parameters: [] } }),
    })),
  }));
  return blocks.length ? { ...p, blocks: blocks as Project['blocks'] } : p;
}

/** A project as it comes from a folder. */
const clean = ((): Project => { const p = sampleProject(); return fromFiles(toFiles(stored({ ...p, committed: designOf(stored(p)), commitDraft: '' }))); })();
const kept = (p: Project) => [p.blocks, p.blockTypes, p.blockPlaces, p.removedIds];

describe('random edits', () => {
  it.each(['whole', 'broken'])('keep a %s model in order', (sort) => {
    const done = new Map<string, number>();
    for (let seed = 1; seed <= SEEDS; seed++) {
      const n = randomFrom(seed);
      const from = numbers(n);
      let p = frozen(withBlocks(clean));
      const first = p;
      const ever = new Set(records(p).keys());
      for (let i = 0; i < EDITS; i++) {
        if (sort === 'broken' && i % 20 === 15) p = frozen(broken(p, n));
        let name = '?';
        try {
          const [made, r] = randomEdit(p, first, n, from);
          name = made;
          check(name, p, r, ever, sort);
          if ('refused' in r) continue;
          if (r.project !== p) done.set(name, (done.get(name) ?? 0) + 1);
          p = frozen(r.project);
          for (const id of records(p).keys()) ever.add(id);
        } catch (e) { throw new Error(`Seed ${seed}, edit ${i}, ${name}: ${(e as Error).message}`, { cause: e }); }
      }
      // What the edits made can be written and read again.
      expect(kept(fromFiles(toFiles(p))), `seed ${seed}`).toEqual(kept(p));
    }
    // Each edit was made, and not only refused.
    const all = ['addBlock', 'renameBlock', 'setBlockKind', 'moveBlock', 'removeBlock', 'addPort', 'setPort', 'renamePort', 'movePort', 'removePort', 'joinPorts', 'removeLine', 'setRate', 'setOrder', 'addBlockType', 'renameType', 'setBlockType', 'removeBlockType', 'setPlaces', 'wrapBlocks', 'pasteBlocks'];
    expect(all.filter((name) => !done.get(name))).toEqual([]);
  }, 120_000);
});
