// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { arrange, type Diagram } from '../../../src/core/blocks/arrange';
import { badShapes, crossings, faults, overlaps, sharedParts } from './check';
import { block, diagram, randomDiagram, shuffled } from './models';

const chain = diagram([block('a'), block('b'), block('c')], ['in:u > a.0', 'a.0 > b.0', 'b.0 > c.0', 'c.0 > out:y']);
const fanOut = diagram([block('a'), block('b'), block('c'), block('d')], ['a.0 > b.0', 'a.0 > c.0', 'a.0 > d.0']);
const fanIn = diagram([block('a'), block('b'), block('c'), block('d', 3)], ['a.0 > d.0', 'b.0 > d.1', 'c.0 > d.2']);
const delayLoop = diagram([block('a', 2), block('b'), block('c')], ['in:u > a.0', 'a.0 > b.0', 'b.0 > c.0', 'c.0 > a.1 !', 'c.0 > out:y']);
const openLoop = diagram([block('a'), block('b'), block('c')], ['a.0 > b.0', 'b.0 > c.0', 'c.0 > a.0']);
const selfLoop = diagram([block('a', 2), block('b')], ['a.0 > a.1 !', 'a.0 > b.0']);
const unconnected = diagram([block('a'), block('b'), block('c', 0, 0)], []);
const placed = diagram(
  [block('a', 1, 2, { place: { x: 400, y: 0 } }), block('wall', 1, 1, { place: { x: 200, y: -40 }, height: 300 }), block('b', 2, 1, { place: { x: 0, y: 40 } }), block('c')],
  ['a.0 > b.0', 'a.1 > b.1', 'b.0 > a.0', 'a.0 > c.0', 'in:u > wall.0', 'wall.0 > out:y'],
);
const fifty = randomDiagram(50, 50, 80);

const MODELS: [string, Diagram][] = [
  ['a chain', chain], ['one out port to several blocks', fanOut], ['several blocks into one', fanIn], ['a loop through a delay', delayLoop],
  ['a loop without a delay', openLoop], ['a line from a block to itself', selfLoop], ['blocks without lines', unconnected], ['blocks at places a person chose', placed], ['fifty blocks', fifty],
  ['nothing', { blocks: [], lines: [], inPorts: [], outPorts: [] }],
];

describe.each(MODELS)('%s', (_name, d) => {
  it('is arranged without a line through a block or on another line', () => {
    expect(faults(d, arrange(d))).toEqual([]);
  });
  it('gives the same picture on every run', () => {
    expect(arrange(structuredClone(d))).toEqual(arrange(d));
  });
});

/** The picture by ids, whatever the order of its lists is. */
const byIds = (d: Diagram) => {
  const a = arrange(d);
  const of = <T extends { id: string }>(list: T[]) => Object.fromEntries(list.map((x) => [x.id, x]));
  return { blocks: of(a.blocks), inPorts: of(a.inPorts), outPorts: of(a.outPorts), lines: of(a.lines), trunks: a.trunks };
};

describe('two people who change one diagram', () => {
  it('see the same picture when only the order of the lists differs', () => {
    const models = [...MODELS.map(([, d]) => d), ...Array.from({ length: 50 }, (_, s) => randomDiagram(s + 1, 2 + (s % 15), s % 30, s % 3 === 0 ? 40 : 0))];
    models.forEach((d, i) => expect(byIds(shuffled(d, i + 1)), `model ${i}`).toEqual(byIds(d)));
  });
});

const xOf = (d: Diagram) => Object.fromEntries(arrange(d).blocks.map((b) => [b.id, b.x]));

describe('columns and rows', () => {
  it('puts a block to the right of its producers', () => {
    const x = xOf(chain);
    expect(x.a).toBeLessThan(x.b);
    expect(x.b).toBeLessThan(x.c);
  });

  it('puts a block to the right of the last of its producers', () => {
    const x = xOf(diagram([block('a'), block('b'), block('c', 2)], ['a.0 > b.0', 'a.0 > c.0', 'b.0 > c.1']));
    expect(x.c).toBeGreaterThan(x.b);
  });

  it('does not count a delayed line, also where its ids come first', () => {
    const x = xOf(diagram([block('a'), block('b')], ['a.0 > b.0 !', 'b.0 > a.0']));
    expect(x.b).toBeLessThan(x.a);
  });

  it('breaks a loop without a delay at the line that closes it, walking from the first id', () => {
    const x = xOf(openLoop);
    expect(x.a).toBeLessThan(x.b);
    expect(x.b).toBeLessThan(x.c);
  });

  it('orders the rows so that lines do not cross', () => {
    const { blocks } = arrange(diagram([block('a'), block('b'), block('c'), block('d')], ['a.0 > d.0', 'b.0 > c.0']));
    const y = Object.fromEntries(blocks.map((b) => [b.id, b.y]));
    expect(y.d).toBeLessThan(y.c);
  });

  it('orders equal blocks by their ids, not by their place in the list', () => {
    const y = Object.fromEntries(arrange({ ...fanOut, blocks: [...fanOut.blocks].reverse() }).blocks.map((b) => [b.id, b.y]));
    expect(y.b).toBeLessThan(y.c);
    expect(y.c).toBeLessThan(y.d);
  });

  it('puts the ports of the parent at the left and right edge', () => {
    const a = arrange(chain);
    expect(a.inPorts[0].x).toBeLessThan(Math.min(...a.blocks.map((b) => b.x)));
    expect(a.outPorts[0].x).toBeGreaterThan(Math.max(...a.blocks.map((b) => b.x + 100)));
  });

  it('goes on to the right of a producer that a person placed far right', () => {
    const x = xOf(diagram([block('a', 1, 1, { place: { x: 1000, y: 0 } }), block('b')], ['a.0 > b.0']));
    expect(x.b).toBeGreaterThan(1100);
  });

  it('leaves room for lines beside a block that a person placed', () => {
    const a = arrange(diagram([block('a', 1, 1, { place: { x: 150, y: 0 } }), block('b')], []));
    expect(a.blocks[1].y).toBeGreaterThanOrEqual(100);
  });

  it('puts a block without lines in the column of the blocks that only a port of the parent feeds', () => {
    const x = xOf(diagram([block('a'), block('b')], ['in:u > a.0']));
    expect(x.b).toBe(x.a);
  });

  it('keeps the places of a person exactly', () => {
    const a = arrange(placed);
    for (const [i, b] of placed.blocks.entries()) if (b.place) expect({ x: a.blocks[i].x, y: a.blocks[i].y }).toEqual(b.place);
  });
});

describe('lines', () => {
  it('runs straight between two level ports', () => {
    expect(arrange(chain).lines[1].points).toHaveLength(2);
  });

  it('gives the lines of one out port a shared trunk and a dot at each branch', () => {
    const { trunks, lines } = arrange(fanOut);
    expect(trunks).toHaveLength(1);
    expect(trunks[0].lines).toEqual(['l0', 'l1', 'l2']);
    expect(trunks[0].points.length).toBeGreaterThan(1);
    expect(trunks[0].points[0]).toEqual(lines[0].points[0]);
    expect(trunks[0].dots).toHaveLength(2);
  });

  it('gives no dot to a single line', () => {
    expect(arrange(chain).trunks.flatMap((t) => t.dots)).toEqual([]);
  });

  it('takes a line that goes back above or below the blocks', () => {
    const a = arrange(delayLoop);
    const ys = a.lines[3].points.map((p) => p.y);
    const tops = a.blocks.map((b) => b.y);
    expect(Math.min(...ys) < Math.min(...tops) || Math.max(...ys) > Math.max(...tops) + 60).toBe(true);
  });

  const placedAt = (id: string, x: number, y: number) => block(id, 1, 1, { place: { x, y } });

  it('takes a line back around the blocks, not through a gap between them', () => {
    const a = arrange(diagram([placedAt('a', 400, 100), placedAt('b', 0, 100), placedAt('top', 200, 0), placedAt('low', 200, 200)], ['a.0 > b.0 !']));
    const ys = a.lines[0].points.map((p) => p.y);
    expect(Math.min(...ys) < 0 || Math.max(...ys) > 260).toBe(true);
  });

  it('shares the way back between two lines of one out port', () => {
    const a = arrange(diagram([placedAt('a', 600, 200), placedAt('b', 0, 0), placedAt('c', 0, 400)], ['a.0 > b.0', 'a.0 > c.0']));
    expect(a.trunks[0].points.length).toBeGreaterThan(3);
  });

  it('keeps the ports of the parent in the given order, not in the order of their consumers', () => {
    const d = diagram([block('a'), block('b')], ['in:z > b.0', 'in:u > a.0', 'a.0 > out:q', 'b.0 > out:c']);
    const { inPorts, outPorts } = arrange(d);
    expect(inPorts.map((p) => p.id)).toEqual(['z', 'u']);
    expect(inPorts[0].y).toBeLessThan(inPorts[1].y);
    expect(outPorts[0].y).toBeLessThan(outPorts[1].y);
    expect(faults(d, arrange(d))).toEqual([]);
  });
});

describe('what a Git merge can leave', () => {
  const left = (d: Diagram) => arrange(d).leftOut.map((x) => `${x.kind} ${x.id}: ${x.reason}`);
  const drawn = (d: Diagram) => arrange(d).lines.map((l) => l.id);

  it('leaves out a line whose port is not there, and names it', () => {
    const d = diagram([block('a'), block('b')], ['a.0 > b.0', 'a.0 > gone.0', 'b.5 > a.0']);
    d.lines.push({ id: 'p', from: { port: 'no' }, to: { block: 'a', port: 'i0' }, delayed: false });
    expect(drawn(d)).toEqual(['l0']);
    expect(left(d)).toEqual([
      'line l1: There is no port at its end "to".', 'line l2: There is no port at its end "from".', 'line p: There is no port at its end "from".',
    ]);
  });

  it('draws no line of an id that two lines have', () => {
    const d = diagram([block('a'), block('b'), block('c')], ['a.0 > b.0', 'a.0 > c.0']);
    d.lines[1].id = 'l0';
    expect(drawn(d)).toEqual([]);
    expect(left(d)).toEqual(['line l0: Two lines have this ID.']);
  });

  it('shows both blocks of one id at their own places, and no line to them', () => {
    const d = diagram([block('a'), block('b'), block('b', 1, 1, { width: 140 }), block('c')], ['a.0 > b.0', 'a.0 > c.0']);
    const a = arrange(d);
    expect(a.blocks[1]).not.toEqual(a.blocks[2]);
    expect(overlaps(d, a)).toEqual([]);
    expect(drawn(d)).toEqual(['l1']);
    expect(left(d)).toEqual(['block b: Two blocks have this ID.', 'line l0: The block at its end "to" has an ID that two blocks have.']);
    expect(byIds(shuffled(d, 5)).lines).toEqual(byIds(d).lines);
  });

  it('draws no line to a port id that is there twice', () => {
    const d = diagram([block('a', 1, 1, { outPorts: ['o0', 'o0'] }), block('b')], ['a.0 > b.0', 'in:u > a.0']);
    d.inPorts.push('u');
    expect(drawn(d)).toEqual([]);
    expect(arrange(d).inPorts).toHaveLength(1);
    expect(left(d)).toEqual([
      'line l0: The port at its end "from" has an ID that is there twice.', 'line l1: The port at its end "from" has an ID that is there twice.',
      'port o0: Two ports of block a have this ID.', 'port u: Two ports of the parent have this ID.',
    ]);
  });
});

describe('a block that is dragged', () => {
  /** All blocks have the places of an arrangement, and then one of them is moved. */
  const dragged = (seed: number, dx: number, dy: number) => {
    const made = randomDiagram(seed, 30, 60);
    const places = arrange(made).blocks;
    const before: Diagram = { ...made, blocks: made.blocks.map((b, i) => ({ ...b, place: { x: places[i].x, y: places[i].y } })) };
    const after: Diagram = { ...before, blocks: before.blocks.map((b, i) => (i === seed % 30 ? { ...b, place: { x: b.place!.x + dx, y: b.place!.y + dy } } : b)) };
    return { before, after };
  };

  it('keeps the lines that the move does not touch, and the others are right', () => {
    let same = 0, all = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const { before, after } = dragged(seed, (seed % 7) * 40 - 120, (seed % 5) * 60 - 120);
      const first = arrange(before);
      const next = arrange(after, first);
      const clean = new Set(next.lines.filter((l) => l.clean).map((l) => l.id));
      const bad = [...crossings(after, next), ...sharedParts(after, next), ...badShapes(after, next)].filter((t) => !t.split(' ').some((w) => /^l\d+$/.test(w) && !clean.has(w)));
      expect(bad, `seed ${seed}`).toEqual([]);
      all += next.lines.length;
      same += next.lines.filter((l, i) => JSON.stringify(l) === JSON.stringify(first.lines[i])).length;
    }
    expect(same / all).toBeGreaterThan(0.7);
  });

  it('routes the lines anew that a block covers when it only gets larger', () => {
    const d = diagram([
      block('a', 1, 1, { place: { x: 0, y: 200 } }), block('b', 1, 1, { place: { x: 200, y: 0 } }), block('c', 1, 1, { place: { x: 400, y: 200 } }),
    ], ['a.0 > c.0']);
    const larger = { ...d, blocks: d.blocks.map((b) => (b.id === 'b' ? { ...b, height: 300 } : b)) };
    expect(faults(larger, arrange(larger, arrange(d)))).toEqual([]);
  });

  it('keeps every route when nothing moved, also one that a new arrangement would draw differently', () => {
    const { before } = dragged(3, 0, 0);
    const first = arrange(before);
    const bent = structuredClone(first);
    const line = bent.lines.find((l) => l.clean && l.points.length === 4)!;
    line.points[1].x += 1;
    line.points[2].x += 1;
    expect(arrange(before, bent).lines).toEqual(bent.lines);
  });
});

describe('numbers that cannot be drawn', () => {
  it.each([NaN, Infinity, 1e17])('says which block has the place or the size %s', (n) => {
    const message = 'Block a has a place or a size that cannot be drawn.';
    expect(() => arrange(diagram([block('a', 1, 1, { place: { x: 0, y: n } })], []))).toThrow(message);
    expect(() => arrange(diagram([block('a', 1, 1, { height: n })], []))).toThrow(message);
  });
});

describe('where no free route can be', () => {
  const clean = (d: Diagram) => arrange(d).lines.map((l) => l.clean);

  it('marks the lines of blocks that a person placed on each other, and routes the others', () => {
    const d = diagram(
      [block('a', 1, 1, { place: { x: 0, y: 0 } }), block('b', 1, 1, { place: { x: 50, y: 10 } }), block('c', 1, 1, { place: { x: 400, y: 0 } }), block('e', 1, 1, { place: { x: 600, y: 0 } })],
      ['a.0 > b.0', 'c.0 > e.0'],
    );
    const a = arrange(d);
    expect(a.lines.map((l) => l.clean)).toEqual([false, true]);
    expect(a.lines[0].points.length).toBeGreaterThan(1);
    expect(a.trunks[0].points).toEqual([]);
    expect(a.blocks[1]).toEqual({ id: 'b', x: 50, y: 10, width: 100, height: 60 });
  });

  it('marks a line whose port a block covers', () => {
    const d = diagram([block('a', 1, 1, { place: { x: 0, y: 0 } }), block('b', 1, 1, { place: { x: 105, y: 10 } })], ['a.0 > b.0']);
    expect(clean(d)).toEqual([false]);
  });

  it.each([5, 15, 20, 23])('draws a straight line between level ports that are only %i apart', (gap) => {
    const d = diagram([block('a', 1, 1, { place: { x: 0, y: 0 } }), block('b', 1, 1, { place: { x: 100 + gap, y: 0 } })], ['a.0 > b.0']);
    expect(arrange(d).lines).toEqual([{ id: 'l0', points: [{ x: 100, y: 30 }, { x: 100 + gap, y: 30 }], clean: true }]);
  });

  it('routes a line that the lines before it shut in', () => {
    const four = (id: string, outs: number) => block(id, 4, outs, { height: 60 });
    const d = diagram([four('a', 0), four('b', 1), four('c', 4)], [
      'c.2 > a.0 !', 'c.2 > a.1 !', 'c.0 > a.2', 'c.2 > a.3 !', 'c.3 > c.0 !', 'b.0 > c.1', 'c.2 > c.2 !', 'b.0 > c.3', 'c.1 > b.0', 'c.2 > b.1', 'c.3 > b.2', 'c.0 > b.3',
    ]);
    expect(faults(d, arrange(d))).toEqual([]);
  });

  it('marks a second line into one in port', () => {
    expect(clean(diagram([block('a'), block('b'), block('c')], ['a.0 > c.0', 'b.0 > c.0']))).toEqual([true, false]);
  });
});

describe('the checks of the tests', () => {
  const d = diagram([block('a'), block('b'), block('c')], ['a.0 > c.0', 'b.0 > c.0']);
  const a = arrange(d);
  const through = { ...a, lines: a.lines.map((l) => ({ ...l, points: [{ x: a.blocks[0].x - 5, y: a.blocks[0].y + 5 }, { x: a.blocks[0].x + 500, y: a.blocks[0].y + 5 }] })) };

  it('find a line through a block and two lines on each other', () => {
    expect(crossings(d, through)).not.toEqual([]);
    expect(sharedParts(d, through)).toEqual(['lines l0 and l1 lie on each other']);
  });

  const at = (x: number, y: number) => ({ place: { x, y } });
  // `b` is 100 wide and 60 high, from 200,0. `l0` is no line of it.
  const e = diagram([block('a', 1, 1, at(0, 500)), block('b', 1, 1, at(200, 0)), block('c', 1, 1, at(900, 500)), block('f', 1, 1, at(0, 900))], ['a.0 > c.0', 'f.0 > out:y', 'a.0 > b.0']);
  const drawn = (...lines: [number, number][][]) => {
    const made = arrange(e);
    return { ...made, lines: made.lines.map((l, i) => ({ ...l, points: (lines[i] ?? [[5000 + i * 50, 5000], [5010 + i * 50, 5000]]).map(([x, y]) => ({ x, y })) })) };
  };

  it.each<[string, [number, number][]]>([
    ['through it', [[100, 30], [400, 30]]], ['upright through it', [[250, -50], [250, 100]]], ['all inside it', [[220, 30], [260, 30]]], ['into it', [[100, 30], [220, 30]]],
    ['along its upper edge', [[100, 0], [400, 0]]], ['along its right edge', [[300, -50], [300, 100]]], ['up to its edge', [[100, 30], [200, 30]]], ['a point inside it', [[250, 30], [250, 30]]],
  ])('find a line that lies at a block: %s', (_name, points) => {
    expect(crossings(e, drawn(points))).toEqual(['line l0 crosses block b']);
  });

  it('find no fault in a line beside a block', () => {
    expect(crossings(e, drawn([[100, -5], [400, -5]]))).toEqual([]);
  });

  it('find a line through the mark of a port of the parent', () => {
    const made = arrange(e);
    const { x, y } = made.outPorts[0];
    expect(crossings(e, drawn([[x + 5, y - 50], [x + 5, y + 50]]))).toEqual(['line l0 crosses port y']);
  });

  it.each<[string, [number, number][]]>([
    ['the same way', [[0, 2000], [100, 2000]]], ['the other way', [[100, 2000], [0, 2000]]], ['in part', [[90, 2000], [300, 2000]]],
    ['all inside', [[40, 2000], [60, 2000]]], ['end to end', [[100, 2000], [200, 2000]]],
  ])('find two lines on each other: %s', (_name, points) => {
    expect(sharedParts(e, drawn([[0, 2000], [100, 2000]], points))).toEqual(['lines l0 and l1 lie on each other']);
  });
});

describe('random diagrams', () => {
  const check = (seeds: number[], make: (seed: number) => Diagram) => {
    for (const seed of seeds) {
      const d = make(seed);
      expect(faults(d, arrange(d)), `seed ${seed}`).toEqual([]);
    }
  };
  const seeds = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);

  it('are clean when the program places every block', () => {
    check(seeds(1, 200), (s) => randomDiagram(s, 1 + (s % 20), s % 35));
  });
  it('are clean when the ports are near each other and most of them have a line', () => {
    const dense = (s: number) => {
      const d = randomDiagram(s, 2 + (s % 6), 60, 0, 10);
      return { ...d, blocks: d.blocks.map((b) => ({ ...b, height: Math.max(60, 5 * b.inPorts.length) })) };
    };
    check(seeds(1, 1500), dense);
  });
  it('are clean with blocks that a person placed', () => {
    check(seeds(1000, 200), (s) => randomDiagram(s, 2 + (s % 14), s % 25, 20 + (s % 81)));
  });
});

describe('speed', () => {
  // The limit of the issue is 300 ms, for one desk computer. The computers of CI are several times slower.
  const time = (run: () => unknown) => {
    // The best of a few runs, because other programs use the computer too.
    const times = Array.from({ length: 4 }, () => { const start = performance.now(); run(); return performance.now() - start; });
    return Math.min(...times);
  };
  const most = (limit: number) => (process.env.CI ? 5 * limit : limit);
  const large = (share: number) => randomDiagram(7, 300, 1000, share, 7);
  /** The normal case after a person edited: every block has the place of an earlier arrangement, a few were moved. */
  const edited = (missing: number) => {
    const d = large(0);
    const places = arrange(d).blocks;
    return { ...d, blocks: d.blocks.map((b, i) => (i < missing ? b : { ...b, place: { x: places[i].x + (i % 33 ? 0 : 90), y: places[i].y + (i % 33 ? 0 : 70) } })) };
  };

  it.each<[string, () => Diagram, number]>([
    ['placed by the program', () => large(0), 300],
    ['all with the places of an earlier arrangement, a few moved', () => edited(0), 300],
    ['the same with one new block', () => edited(1), 300],
    // Blocks close to each other at places of their own: some lines have no free route, and more rounds are tried.
    ['with a third of the blocks close together', () => large(33), 700],
  ])('arranges 300 blocks and 1,000 lines, %s', (_name, make, limit) => {
    const d = make();
    expect(d.lines).toHaveLength(1000);
    expect(time(() => arrange(d))).toBeLessThan(most(limit));
  }, 60_000);

  it('routes only a part anew while a block is dragged', () => {
    const d = edited(0);
    const first = arrange(d);
    const moved = { ...d, blocks: d.blocks.map((b, i) => (i === 40 ? { ...b, place: { x: b.place!.x + 30, y: b.place!.y + 30 } } : b)) };
    expect(time(() => arrange(moved, first))).toBeLessThan(most(100));
  }, 60_000);
});
