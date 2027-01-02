// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { fullOrder, loops, rateCrossings, rateOf, ratioOf, resolvedOrder } from '../../src/core/blocks/order';
import type { BlockPort, SoftwareBlock } from '../../src/core/model/types';
import { BLOCK, PORT, withBlocks } from './fixture';

const id = (n: number) => `ICD-BLK-${String(100000 + n)}`;
const out = (n: number, k = 1) => `${id(n)}-P${String(900000 + k)}`;
const into = (n: number, k = 1) => `${id(n)}-P${String(100000 + k)}`;

interface In { from?: string; delayed?: true; rateChange?: true; calls?: string }
/** A block with one out port, and an in port for each line that it receives. */
function block(n: number, parent: number | undefined, ins: (number | In)[] = [], more: Partial<SoftwareBlock> = {}): SoftwareBlock {
  const ports: BlockPort[] = ins.map((x, i) => ({ id: into(n, i + 1), name: `in${i + 1}`, place: i + 1, direction: 'in', ...(typeof x === 'number' ? { from: out(x) } : x) }));
  ports.push({ id: out(n), name: `out${n}`, place: 100, direction: 'out' });
  return { id: id(n), name: `b${n}`, kind: 'code', ...(parent === undefined ? {} : { parent: id(parent) }), ports, ...more };
}
const root = (more: Partial<SoftwareBlock> = {}) => block(0, undefined, [], { kind: 'parent', ...more });
const model = (...blocks: SoftwareBlock[]) => ({ blocks });
const order = (p: { blocks: SoftwareBlock[] }, n = 0) => resolvedOrder(p, id(n)).order;

describe('the order', () => {
  it('runs a producer before its receivers, whatever the IDs say', () => {
    const p = model(root(), block(1, 0, [2]), block(2, 0, [3]), block(3, 0));
    expect(order(p)).toEqual([id(3), id(2), id(1)]);
    expect(resolvedOrder(p, id(0)).against).toEqual([]);
  });

  it('breaks a tie by the ID and not by the place in a list', () => {
    const blocks = [root(), block(3, 0), block(1, 0), block(2, 0)];
    expect(order(model(...blocks))).toEqual([id(1), id(2), id(3)]);
    expect(order(model(...[...blocks].reverse()))).toEqual([id(1), id(2), id(3)]);
  });

  it('keeps a set order and reports the line that contradicts it', () => {
    const p = model(root(), block(1, 0, [], { order: 2 }), block(2, 0, [1], { order: 1 }));
    expect(resolvedOrder(p, id(0))).toEqual({ order: [id(2), id(1)], against: [into(2)] });
    expect(loops(p, id(0))).toEqual([]);
  });

  it('runs the ready block with a set order before those without one', () => {
    // 3 has order 7, 2 has order 5: 2 must be first of the two, and both come before the free 1.
    expect(order(model(root(), block(1, 0), block(2, 0, [], { order: 5 }), block(3, 0, [], { order: 7 })))).toEqual([id(2), id(3), id(1)]);
  });

  it('waits with a set order for the producer without one', () => {
    const p = model(root(), block(1, 0, [2], { order: 1 }), block(2, 0), block(3, 0, [], { order: 2 }));
    expect(order(p)).toEqual([id(2), id(1), id(3)]);
    expect(resolvedOrder(p, id(0)).against).toEqual([]);
  });

  it('takes the lowest set order when set orders and lines block each other', () => {
    // 1 (order 1) waits for 2 (order 2), which may not run before 1.
    const p = model(root(), block(1, 0, [2], { order: 1 }), block(2, 0, [], { order: 2 }));
    expect(resolvedOrder(p, id(0))).toEqual({ order: [id(1), id(2)], against: [into(1)] });
  });

  it('gives equal set orders to the lower ID first', () => {
    expect(order(model(root(), block(2, 0, [], { order: 1 }), block(1, 0, [], { order: 1 })))).toEqual([id(1), id(2)]);
  });

  it('does not wait for a delayed line, a call, or a port of the parent', () => {
    const parent = root({ ports: [{ id: into(0), name: 'x', place: 1, direction: 'in' }, { id: out(0), name: 'y', place: 2, direction: 'out', from: out(1) }] });
    const p = model(parent,
      block(1, 0, [{ from: out(2), delayed: true }, { from: into(0) }]),
      block(2, 0, [{ calls: into(1) }]));
    expect(resolvedOrder(p, id(0))).toEqual({ order: [id(1), id(2)], against: [] });
  });

  it('counts a block inside that is a parent as one block', () => {
    const inner = block(1, 0, [2], { kind: 'parent', ports: [{ id: into(1), name: 'a', place: 1, direction: 'in', from: out(2) }, { id: out(1), name: 'b', place: 2, direction: 'out', from: out(3) }] });
    const p = model(root(), inner, block(2, 0), block(3, 1, [{ from: into(1) }]), block(4, 0, [1]));
    expect(order(p)).toEqual([id(2), id(1), id(4)]);
    expect(order(p, 1)).toEqual([id(3)]);
  });
});

describe('loops', () => {
  const three = (delayed?: true) => model(root(), block(1, 0, [{ from: out(3), ...(delayed && { delayed }) }]), block(2, 0, [1]), block(3, 0, [2]));

  it('names the three blocks of a loop, and leaves its lines out of `against`', () => {
    expect(loops(three(), id(0))).toEqual([[id(1), id(2), id(3)]]);
    expect(resolvedOrder(three(), id(0))).toEqual({ order: [id(1), id(2), id(3)], against: [] });
  });

  it('says nothing when a delay breaks the loop', () => {
    expect(loops(three(true), id(0))).toEqual([]);
    expect(order(three(true))).toEqual([id(1), id(2), id(3)]);
  });

  it('finds a block that feeds itself, unless the port is delayed', () => {
    expect(loops(model(root(), block(1, 0, [1])), id(0))).toEqual([[id(1)]]);
    expect(loops(model(root(), block(1, 0, [{ from: out(1), delayed: true }])), id(0))).toEqual([]);
  });

  it('gives one list for each group, not one for each circle', () => {
    const p = model(root(), block(5, 0, [6]), block(6, 0, [5]), block(1, 0, [2, 3]), block(2, 0, [1, 3]), block(3, 0, [1, 2]));
    expect(loops(p, id(0))).toEqual([[id(1), id(2), id(3)], [id(5), id(6)]]);
  });

  it('runs what only reads from a loop after the block that it reads from, whatever its ID', () => {
    // 1 reads from the loop of 2 and 3. 4 and 5 are a loop, in which 4 reads from 6, which feeds itself. So 5 waits only for its own loop, and 4 does not.
    const p = model(root(), block(1, 0, [2]), block(2, 0, [3]), block(3, 0, [2]), block(4, 0, [5, 6]), block(5, 0, [4]), block(6, 0, [6]));
    expect(resolvedOrder(p, id(0))).toEqual({ order: [2, 1, 3, 5, 6, 4].map(id), against: [] });
  });

  it('takes a set order before it looks for a loop, and reports the line that this turns round', () => {
    const p = model(root(), block(1, 0, [2], { order: 1 }), block(2, 0, [3]), block(3, 0, [2]));
    expect(resolvedOrder(p, id(0))).toEqual({ order: [1, 2, 3].map(id), against: [into(1)] });
  });
});

describe('rates', () => {
  const p = model(root({ rateHz: 100 }), block(1, 0, [], { kind: 'parent', rateHz: 50 }), block(2, 1), block(3, 2), block(4, 0, [], { rateHz: 30 }), block(5, 0, [], { rateHz: 200 }), block(6, 0, [], { rateHz: 100 / 3, startStep: 9 }));

  it('takes the rate of the block around where a block has none', () => {
    expect([0, 1, 2, 3].map((n) => rateOf(p, id(n)))).toEqual([100, 50, 50, 50]);
    expect(rateOf(model(root(), block(1, 0)), id(1))).toBeUndefined();
    expect(rateOf(model(root({ rateHz: 100 }), block(1, 0, [], { rateHz: 0 })), id(1))).toBeUndefined();
    expect(rateOf(p, 'ICD-BLK-999999')).toBeUndefined();
  });

  it('gives the ratio only as a whole number from 1', () => {
    expect([1, 2, 4, 5, 6].map((n) => ratioOf(p, id(n)))).toEqual([2, 1, undefined, undefined, 3]);
    expect(ratioOf(p, id(0))).toBeUndefined();
    expect(ratioOf(model(root(), block(1, 0, [], { rateHz: 10 })), id(1))).toBeUndefined();
  });

  it('allows the ratio a slack of 1e-9, relative', () => {
    const near = (rateHz: number) => ratioOf(model(root({ rateHz: 100 }), block(1, 0, [], { rateHz })), id(1));
    expect(near(25 * (1 + 5e-10))).toBe(4);
    expect(near(25 * (1 + 5e-9))).toBeUndefined();
  });

  it('does not let a start step change the order', () => {
    const q = model(root({ rateHz: 100 }), block(1, 0, [2], { rateHz: 50, startStep: 7 }), block(2, 0, [], { rateHz: 50, startStep: 1 }));
    expect(order(q)).toEqual([id(2), id(1)]);
  });

  const fast = (mark: boolean, delayed?: true) => model(root({ rateHz: 100 }), block(1, 0), block(2, 0, [{ from: out(1), ...(mark && { rateChange: true }), ...(delayed && { delayed }) }], { rateHz: 25 }));

  it('finds a line between two rates, and not one that is marked as a rate change', () => {
    expect(rateCrossings(fast(false), id(0))).toEqual([into(2)]);
    expect(rateCrossings(fast(false, true), id(0))).toEqual([into(2)]);
    expect(rateCrossings(fast(true), id(0))).toEqual([]);
  });

  it('takes the mark on the out port of a parent, which a block inside feeds', () => {
    const marked = (rateChange?: true) => model(
      root({ rateHz: 100, ports: [{ id: out(0), name: 'y', place: 1, direction: 'out', from: out(1), ...(rateChange && { rateChange }) }] }),
      block(1, 0, [], { rateHz: 25 }));
    expect(rateCrossings(marked(), id(0))).toEqual([out(0)]);
    expect(rateCrossings(marked(true), id(0))).toEqual([]);
  });

  it('compares a port of the parent with the rate of the parent', () => {
    const parent = root({ rateHz: 100, ports: [{ id: into(0), name: 'x', place: 1, direction: 'in' }, { id: out(0), name: 'y', place: 2, direction: 'out', from: out(1) }] });
    const q = model(parent, block(1, 0, [{ from: into(0) }], { rateHz: 50 }), block(2, 0, [{ from: into(0) }]));
    expect(rateCrossings(q, id(0))).toEqual([out(0), into(1)]);
  });

  it('gives a line out of a parent the rate of that parent, not of the block deep inside', () => {
    const inner = block(1, 0, [], { kind: 'parent', ports: [{ id: out(1), name: 'b', place: 1, direction: 'out', from: out(3) }] });
    const q = model(root({ rateHz: 100 }), inner, block(3, 1, [], { rateHz: 10 }), block(2, 0, [1]));
    expect(rateCrossings(q, id(0))).toEqual([]);
    expect(rateCrossings(q, id(1))).toEqual([out(1)]);
  });

  it('leaves out calls, and lines whose rates are not known', () => {
    expect(rateCrossings(model(root({ rateHz: 100 }), block(1, 0), block(2, 0, [{ calls: into(1) }], { rateHz: 50 })), id(0))).toEqual([]);
    expect(rateCrossings(model(root(), block(1, 0), block(2, 0, [1], { rateHz: 50 })), id(0))).toEqual([]);
  });
});

describe('the full order', () => {
  it('numbers three levels, each parent before what is inside', () => {
    const p = model(root(),
      block(1, 0, [4], { kind: 'parent' }), block(2, 1, [], { kind: 'parent' }), block(3, 2), block(5, 2), block(6, 1),
      block(4, 0));
    expect(fullOrder(p, id(0))).toEqual([
      { block: id(4), number: '1' }, { block: id(1), number: '2' }, { block: id(2), number: '2.1' },
      { block: id(3), number: '2.1.1' }, { block: id(5), number: '2.1.2' }, { block: id(6), number: '2.2' },
    ]);
  });

  it('reads the program of the fixture', () => {
    const p = withBlocks();
    expect(fullOrder(p, BLOCK.exec)).toEqual([{ block: BLOCK.filter, number: '1' }, { block: BLOCK.monitor, number: '2' }, { block: BLOCK.modes, number: '3' }]);
    expect(resolvedOrder(p, BLOCK.exec).against).toEqual([]);
    expect(loops(p, BLOCK.exec)).toEqual([]);
    // The line to the monitor is marked. The one from it to the chart, and to the out port of exec, is not.
    expect(rateCrossings(p, BLOCK.exec)).toEqual([PORT.execAlarm, PORT.modesAlarm]);
  });
});

describe('wrong data', () => {
  it('ends on a parent inside itself, lines from nothing, and an order that is no number', () => {
    const p = model(block(1, 2, [2]), block(2, 1, [1, { from: 'ICD-BLK-999999-P100001' }], { order: Number.NaN }), block(3, 3, [3]), block(4, 9));
    for (const n of [1, 2, 3, 9, 100]) {
      expect(() => [resolvedOrder(p, id(n)), loops(p, id(n)), rateOf(p, id(n)), ratioOf(p, id(n)), rateCrossings(p, id(n)), fullOrder(p, id(n))]).not.toThrow();
    }
    expect(resolvedOrder({}, id(0))).toEqual({ order: [], against: [] });
    expect(fullOrder(p, id(9))).toEqual([]);
  });
});

/* ---------- The words of the page, as simple and slow as can be, to hold the fast code against ---------- */

function slow(blocks: SoftwareBlock[], parent: string) {
  const inside = blocks.filter((b) => b.parent === parent).map((b) => b.id).sort();
  const blockWith = (portId: string) => blocks.find((b) => b.ports.some((x) => x.id === portId))!;
  const set = (b: string) => blocks.find((x) => x.id === b)!.order;
  // 1. A line makes its producer run before its receiver, unless the in port is delayed. Only lines between blocks inside.
  const lines = blocks.filter((b) => b.parent === parent).flatMap((b) => b.ports.flatMap((x) => {
    if (x.direction !== 'in' || x.from === undefined || x.delayed) return [];
    const from = blockWith(x.from);
    return from.parent === parent && from.ports.find((y) => y.id === x.from)!.direction === 'out' ? [{ id: x.id, from: from.id, to: b.id }] : [];
  }));
  const reaches = (from: string) => {
    const seen = new Set<string>();
    const next = lines.filter((l) => l.from === from).map((l) => l.to);
    while (next.length) { const b = next.pop()!; if (!seen.has(b)) { seen.add(b); next.push(...lines.filter((l) => l.from === b).map((l) => l.to)); } }
    return seen;
  };
  const reach = new Map(inside.map((b) => [b, reaches(b)]));
  const placed: string[] = [];
  const left = () => inside.filter((b) => !placed.includes(b));
  const lowest = (list: string[]) => [...list].sort((a, b) => (set(a) ?? Infinity) - (set(b) ?? Infinity) || (a < b ? -1 : 1))[0];
  while (left().length) {
    // 2. Ready: all producers placed, and no block with a lower set order left.
    const ready = left().filter((b) => lines.every((l) => l.to !== b || placed.includes(l.from))
      && (set(b) === undefined || left().every((o) => (set(o) ?? Infinity) >= set(b)!)));
    // 3. If none is ready, the lowest set order that is left. Without one, the lowest ID of those that wait only for blocks of their own loop.
    const ordered = left().filter((b) => set(b) !== undefined);
    const inLoop = left().filter((b) => lines.every((l) => l.to !== b || placed.includes(l.from) || reach.get(b)!.has(l.from)));
    placed.push(lowest([ready, ordered, inLoop].find((list) => list.length)!));
  }
  // 4. Receiver placed before its producer, and not on a circle.
  const against = lines.filter((l) => placed.indexOf(l.to) < placed.indexOf(l.from) && !reach.get(l.to)!.has(l.from)).map((l) => l.id).sort();
  const circles = inside.filter((b) => reach.get(b)!.has(b)).map((b) => inside.filter((o) => reach.get(b)!.has(o) && reach.get(o)!.has(b)));
  return { order: placed, against, loops: circles.filter((g, i) => circles.findIndex((h) => h[0] === g[0]) === i), lines };
}

/** The same numbers for the same seed on every computer. */
function random(seed: number) {
  let s = seed >>> 0;
  return (below: number) => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296 * below) | 0;
  };
}

/** A parent with up to `most` blocks, some of them parents themselves. With `free`, there is no loop and no set order. */
function randomModel(seed: number, free: boolean, most = 8, orders = !free): SoftwareBlock[] {
  const pick = random(seed);
  const count = 1 + pick(most);
  // The IDs and the direction of the data have nothing to do with each other.
  const ns: number[] = [];
  while (ns.length < count) { const n = 1 + pick(900); if (!ns.includes(n)) ns.push(n); }
  const blocks = [block(0, undefined, [], { kind: 'parent', ports: [{ id: into(0), name: 'x', place: 1, direction: 'in' }, { id: out(0), name: 'y', place: 2, direction: 'out', from: out(ns[pick(count)]) }] })];
  ns.forEach((n, i) => {
    const sources = free ? ns.slice(0, i) : ns;
    const ins = Array.from({ length: pick(4) }, (): In => {
      const what = pick(10);
      if (what === 0) return { from: into(0) };
      if (what === 1) return { calls: into(ns[pick(count)]) };
      if (!sources.length || what === 2) return {};
      return { from: out(sources[pick(sources.length)]), ...(pick(5) === 0 && { delayed: true }) };
    });
    const parent = pick(6) === 0;
    blocks.push(block(n, 0, ins, { ...(parent && { kind: 'parent' }), ...(orders && pick(3) === 0 && { order: 1 + pick(4) }) }));
    if (parent) blocks.push(block(n + 1000, n, [{ from: into(n) }]));
  });
  return blocks;
}

const shuffled = <T,>(list: T[], pick: (n: number) => number): T[] => {
  const all = [...list];
  for (let i = all.length - 1; i > 0; i--) { const j = pick(i + 1); [all[i], all[j]] = [all[j], all[i]]; }
  return all;
};

describe('random small models', () => {
  it('give what the words of the page give, in whatever order the lists are', () => {
    const met = { against: 0, loops: 0 };
    for (let seed = 1; seed <= 5000; seed++) {
      const blocks = randomModel(seed, false);
      const want = slow(blocks, id(0));
      const pick = random(seed + 1_000_000);
      const mixed = shuffled(blocks, pick).map((b) => ({ ...b, ports: shuffled(b.ports, pick) }));
      for (const p of [{ blocks }, { blocks: mixed }]) {
        expect({ seed, ...resolvedOrder(p, id(0)), loops: loops(p, id(0)) }).toEqual({ seed, order: want.order, against: want.against, loops: want.loops });
      }
      met.against += want.against.length ? 1 : 0;
      met.loops += want.loops.length ? 1 : 0;
    }
    // The models are not all simple ones.
    expect(met.against).toBeGreaterThan(200);
    expect(met.loops).toBeGreaterThan(500);
  });

  it('give the same with many blocks ready at once', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const blocks = randomModel(seed, seed % 2 === 0, 60);
      const want = slow(blocks, id(0));
      expect({ seed, ...resolvedOrder({ blocks }, id(0)), loops: loops({ blocks }, id(0)) }).toEqual({ seed, order: want.order, against: want.against, loops: want.loops });
    }
  });

  it('without set orders, have no line against the data, however many loops there are', () => {
    let looped = 0;
    for (let seed = 1; seed <= 3000; seed++) {
      const blocks = randomModel(seed, false, 12, false);
      const want = slow(blocks, id(0));
      expect({ seed, ...resolvedOrder({ blocks }, id(0)) }).toEqual({ seed, order: want.order, against: [] });
      looped += want.loops.length ? 1 : 0;
    }
    expect(looped).toBeGreaterThan(1000);
  });

  it('without loops and set orders, put every producer before its receivers', () => {
    let lines = 0;
    for (let seed = 1; seed <= 3000; seed++) {
      const p = { blocks: randomModel(seed, true) };
      const got = resolvedOrder(p, id(0));
      expect({ seed, loops: loops(p, id(0)), against: got.against }).toEqual({ seed, loops: [], against: [] });
      for (const l of slow(p.blocks, id(0)).lines) {
        expect(got.order.indexOf(l.from), `seed ${seed}, line ${l.id}`).toBeLessThan(got.order.indexOf(l.to));
        lines++;
      }
    }
    expect(lines).toBeGreaterThan(3000);
  });
});

describe('large models', () => {
  const pick = random(7);
  /** 2,000 blocks under 20 parents or all under the root, each with five in ports. */
  const large = (parents: number) => {
    const blocks = [root({ rateHz: 100 })];
    for (let g = 1; g <= parents; g++) blocks.push(block(g, 0, [], { kind: 'parent' }));
    const each = 2000 / Math.max(1, parents);
    for (let g = parents ? 1 : 0; g <= parents; g++) {
      const first = 1000 + g * 2000;
      for (let i = 0; i < each; i++) {
        blocks.push(block(first + i, g, Array.from({ length: 5 }, () => ({ from: out(first + pick(each)), ...(pick(3) === 0 && { delayed: true }) })), i % 7 === 0 ? { order: 1 + pick(50), rateHz: 50 } : {}));
      }
    }
    return { blocks };
  };

  it.each([0, 20])('resolve 2,000 blocks and 10,000 lines in under 200 ms, under %i parents', (parents) => {
    const p = large(parents);
    const began = performance.now();
    const all = fullOrder(p, id(0));
    for (let g = 0; g <= parents; g++) { loops(p, id(g)); rateCrossings(p, id(g)); }
    for (const b of p.blocks) ratioOf(p, b.id);
    const took = performance.now() - began;
    expect(all).toHaveLength(2000 + parents);
    expect(took, `${Math.round(took)} ms`).toBeLessThan(200);
  });

  it('takes 2,000 blocks in a row and in one circle', () => {
    const chain = (closed: boolean) => model(root(), ...Array.from({ length: 2000 }, (_, i) => block(i + 1, 0, i ? [i] : closed ? [2000] : [])));
    expect(order(chain(false))).toHaveLength(2000);
    expect(loops(chain(false), id(0))).toEqual([]);
    expect(loops(chain(true), id(0))[0]).toHaveLength(2000);
  });

  it('takes 2,000 blocks one inside the other', () => {
    const p = model(root({ rateHz: 100 }), ...Array.from({ length: 2000 }, (_, i) => block(i + 1, i, [], { kind: 'parent' })));
    const all = fullOrder(p, id(0));
    expect(all[1999].number).toBe(Array(2000).fill('1').join('.'));
    expect(rateOf(p, id(2000))).toBe(100);
  });
});
