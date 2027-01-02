// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { addBlock, addPort, removePort, type Result } from '../../src/core/blocks/edit';
import { blockById, blocksOf } from '../../src/core/blocks/find';
import * as logic from '../../src/core/blocks/logic/edit';
import { ELEMENTS } from '../../src/core/blocks/logic/elements';
import { logicOf } from '../../src/core/blocks/logic/record';
import { logicFaults } from '../../src/core/blocks/logic/rules';
import type { LogicElement, Project } from '../../src/core/model/types';
import { numbers } from '../../src/core/newNumbers';
import { fromFiles, toFiles } from '../present';
import { BLOCK, withBlocks } from './fixture';

/*
 * Issue 450: random edits of a logic diagram, also of one with lines that lead nowhere, as a Git merge can leave them. What must
 * hold after every edit is worked out here by itself. A failure names the seed. SEEDS=500 runs more of them.
 */

const SEEDS = Number(process.env.SEEDS ?? 20);
const EDITS = 60;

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

function frozen<T>(x: T): T {
  if (typeof x === 'object' && x !== null && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(frozen); }
  return x;
}

const elementsIn = (p: Project) => blocksOf(p).flatMap((b) => b.logic?.elements ?? []);
const idsIn = (p: Project) => new Set([...elementsIn(p).map((e) => e.id), ...blocksOf(p).flatMap((b) => [b.id, ...b.ports.map((x) => x.id)])]);
/** Every line that begins at nothing, as text. */
const dangling = (p: Project) => {
  const there = idsIn(p);
  return blocksOf(p).flatMap((b) => [
    ...(b.logic?.elements ?? []).flatMap((e) => Object.entries(e.from ?? {}).filter(([, from]) => !there.has(from)).map(([at]) => `${e.id}.${at}`)),
    ...b.ports.filter((x) => x.from !== undefined && !there.has(x.from)).map((x) => x.id),
  ]);
};

function check(what: string, p: Project, r: Result, ever: Set<string>): void {
  if ('refused' in r) {
    expect(r.refused, what).toMatch(/^[^]{8,}\.$/);
    expect(r.refused, what).not.toMatch(/ICD-(BLK|BTY)|undefined/);
    return;
  }
  const q = r.project;
  for (const key of Object.keys(p) as (keyof Project)[]) if (!['blocks', 'blockPlaces', 'removedIds'].includes(key)) expect(q[key], what).toBe(p[key]);
  for (const b of blocksOf(q)) {
    const ids = (b.logic?.elements ?? []).map((e) => e.id);
    expect(ids.every((id, i) => i === 0 || ids[i - 1] < id), `${what}: sorted ${ids.join()}`).toBe(true);
    expect(b.logic?.elements.length ?? 1, what).toBeGreaterThan(0);
  }
  for (const e of elementsIn(q)) expect(Object.keys(e.from ?? {}).length || !e.from, what).toBeTruthy();
  const [was, is] = [idsIn(p), idsIn(q)];
  expect([...was].filter((id) => !is.has(id) && !q.removedIds?.[id]), `${what}: gone and not noted`).toEqual([]);
  for (const id of is) if (!was.has(id)) expect(ever.has(id), `${what}: ${id} was given before`).toBe(false);
  const before = new Set(dangling(p));
  expect(dangling(q).filter((x) => !before.has(x)), `${what}: new lines from nothing`).toEqual([]);
  for (const g of r.gone ?? []) expect(g.text, what).not.toMatch(/ICD-(BLK|BTY)|undefined/);
  // What the screen reads never throws.
  for (const b of blocksOf(q)) if (b.kind === 'logic') logicFaults(logicOf(q, b.id), 0.1);
}

function randomEdit(p: Project, n: Random, from: ReturnType<typeof numbers>): [string, Result] {
  const one = <T,>(list: readonly T[]): T => list[n(list.length)];
  const maybe = <T,>(x: T): T | undefined => (n(3) ? x : undefined);
  const block = blockById(p, BLOCK.monitor)!;
  const elements = block.logic?.elements ?? [];
  const element = () => (n(20) && elements.length ? one(elements).id : 'gone');
  const source = () => one([element(), ...block.ports.map((x) => x.id)]);
  const port = () => one([...block.ports.map((x) => x.id), 'gone']);
  const change = (): logic.Change => one([
    { name: maybe(one(['high', 'limit', ''])) }, { inputs: n(7) }, { op: maybe(one(['>', '<', '==', '!=', 'x'])) }, { value: maybe([one(['5', '0', 'true', 'x'])]) },
    { tolerance: maybe(one(['0.1', 'x'])) }, { start: maybe(one(['0', '1', 'true'])) }, { wins: one(['set', 'reset']) }, { edge: one(['rising', 'both']) },
    { time: maybe({ value: one([-1, 0, 2, NaN]), unit: one(['ms', 's'] as const) }) }, { type: maybe({ base: one(['bool', 'double', 'nothing']), ...(n(3) === 0 && { unit: 'm' }) }) },
  ] as unknown as logic.Change[]);
  switch (n(10)) {
    case 0: case 1: return ['addElement', logic.addElement(p, BLOCK.monitor, n(20) ? one(ELEMENTS).kind : 'gone', from)];
    case 2: return ['setElement', logic.setElement(p, BLOCK.monitor, element(), change())];
    case 3: return ['removeElements', logic.removeElements(p, BLOCK.monitor, [element(), ...(n(4) ? [] : [element()])])];
    case 4: case 5: return ['joinLogic', logic.joinLogic(p, BLOCK.monitor, source(), n(4) ? { element: element(), at: n(4) } : { port: port() })];
    case 6: return ['removeLogicLine', logic.removeLogicLine(p, BLOCK.monitor, n(3) ? `${element()}.${n(3) + 1}` : port())];
    case 7: return ['confirmNumbers', logic.confirmNumbers(p, BLOCK.monitor, element())];
    case 8: return ['addPort', addPort(p, BLOCK.monitor, { name: `n${n(1000)}`, direction: one(['in', 'out'] as const), type: { base: one(['bool', 'double']), ...(n(5) === 0 && { length: 3 }) } }, from)];
    default: return n(3) ? ['addElement', logic.addElement(p, BLOCK.monitor, one(ELEMENTS).kind, from)] : ['removePort', removePort(p, port())];
  }
}

/** As a merge can leave it: a line from nothing, and an element of a kind that this version does not have. */
function broken(p: Project, n: Random): Project {
  return {
    ...p,
    blocks: blocksOf(p).map((b) => (b.logic ? {
      ...b,
      logic: { elements: b.logic.elements.map((e): LogicElement => ({ ...e, ...(n(3) === 0 && { from: { '1': 'gone' } }), ...(n(5) === 0 && { kind: 'later' as never }) })) },
    } : b)),
  };
}

describe('random edits of a logic diagram', () => {
  it(`keep what must hold, ${SEEDS} seeds of ${EDITS} edits`, () => {
    let done = 0;
    for (let seed = 0; seed < SEEDS; seed++) {
      const n = randomFrom(seed);
      const from = numbers(n);
      let p = frozen(seed % 2 ? broken(withBlocks(), n) : withBlocks());
      const ever = idsIn(p);
      for (let i = 0; i < EDITS; i++) {
        const [name, r] = randomEdit(p, n, from);
        check(`seed ${seed}, edit ${i}, ${name}`, p, r, ever);
        if ('project' in r) { if (r.project !== p) done++; p = frozen(r.project); }
        idsIn(p).forEach((id) => ever.add(id));
      }
      // What was made can be stored and read again.
      if (seed % 2 === 0) expect(fromFiles(toFiles(p)).blocks, `seed ${seed}`).toEqual(p.blocks);
    }
    expect(done).toBeGreaterThan(SEEDS * 15);
  });

  it('refuses in a sentence where there is no logic block', () => {
    const p = withBlocks();
    const made = addBlock(p, { name: 'x', kind: 'code', parent: BLOCK.exec });
    if ('refused' in made) throw new Error(made.refused);
    for (const id of ['gone', made.id!]) {
      for (const r of [logic.addElement(made.project, id, 'NOT'), logic.setElement(made.project, id, 'x', {}), logic.removeElements(made.project, id, ['x']), logic.joinLogic(made.project, id, 'x', { port: 'y' }), logic.removeLogicLine(made.project, id, 'x')]) {
        expect('refused' in r && r.refused).toMatch(/\.$/);
      }
    }
  });
});
