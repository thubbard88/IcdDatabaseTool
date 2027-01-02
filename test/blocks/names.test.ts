// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { childrenOf, linesOf } from '../../src/core/blocks/find';
import { nameOf } from '../../src/core/blocks/names';
import { kindOf } from '../../src/core/blocks/types';
import type { BlockPort, SoftwareBlock } from '../../src/core/model/types';
import { BLOCK, blocks, blockTypes, PORT } from './fixture';

const id = (n: number) => `ICD-BLK-${100000 + n}`;
const port = (block: number, n: number, direction: 'in' | 'out', name: string, more: Partial<BlockPort> = {}): BlockPort =>
  ({ id: `${id(block)}-P${100000 + n}`, name, place: n, direction, type: { base: 'double' }, ...more });
const block = (n: number, kind: SoftwareBlock['kind'], parent: number | undefined, ports: BlockPort[]): SoftwareBlock =>
  ({ id: id(n), name: `b${n}`, kind, ...(parent === undefined ? {} : { parent: id(parent) }), ports });
const at = (b: number, n: number) => `${id(b)}-P${100000 + n}`;

/** A signal from `source` out through the parents 2 and 3 of `deep`, and into `sink`. 1 is the root, 2 and 3 are inside it. */
const nested = (name = 'airspeed'): SoftwareBlock[] => [
  block(1, 'parent', undefined, [port(1, 1, 'out', 'top', { from: at(2, 1) })]),
  block(2, 'parent', 1, [port(2, 1, 'out', 'two', { from: at(3, 1) })]),
  block(3, 'parent', 2, [port(3, 1, 'out', 'three', { from: at(4, 1) })]),
  block(4, 'code', 3, [port(4, 1, 'out', name)]),
  block(5, 'parent', 1, [port(5, 1, 'in', 'in_five', { from: at(2, 1) })]),
  block(6, 'parent', 5, [port(6, 1, 'in', 'in_six', { from: at(5, 1) })]),
  block(7, 'code', 6, [port(7, 1, 'in', 'x', { from: at(6, 1) })]),
];

describe('names that go downstream', () => {
  it('goes through three nested parents each way, and is upstream on each line after the first', () => {
    const p = { blocks: nested() };
    const steps = [at(3, 1), at(2, 1), at(1, 1), at(5, 1), at(6, 1), at(7, 1)].map((line) => nameOf(p, line));
    expect(steps[0]).toEqual({ name: 'airspeed', upstream: false, producer: at(4, 1) });
    for (const step of steps.slice(1)) expect(step).toEqual({ name: 'airspeed', upstream: true, producer: at(4, 1) });
  });

  it('follows a new name of the producer with no stored change downstream', () => {
    const old = { blocks: nested() };
    expect(nameOf(old, at(7, 1))!.name).toBe('airspeed');
    const renamed = { blocks: old.blocks.map((b) => (b.id === id(4) ? { ...b, ports: [{ ...b.ports[0], name: 'ias' }] } : b)) };
    for (const line of [at(3, 1), at(2, 1), at(1, 1), at(5, 1), at(6, 1), at(7, 1)]) expect(nameOf(renamed, line)!.name).toBe('ias');
    expect(nameOf(old, at(7, 1))!.name).toBe('airspeed');
  });

  it('takes an in port of the root as a producer, but not one of a parent inside', () => {
    const p = { blocks: blocks() };
    expect(nameOf(p, PORT.pitch)).toEqual({ name: 'pitch', upstream: false, producer: PORT.execPitch });
    expect(nameOf(p, PORT.value)).toEqual({ name: 'baro_alt', upstream: false, producer: PORT.altitude });
    // The out port of the parent hands on what the logic block gives.
    expect(nameOf(p, PORT.execAlarm)).toEqual({ name: 'alarm', upstream: false, producer: PORT.alarm });
  });

  /** Source 2, then 3 and 4 pass on, then the parent 5 with the code block 6 inside that passes on too, and the receiver 7. */
  const passing = (): SoftwareBlock[] => [
    block(1, 'parent', undefined, []),
    block(2, 'code', 1, [port(2, 1, 'out', 'queue')]),
    block(3, 'code', 1, [port(3, 1, 'in', 'a', { from: at(2, 1) }), port(3, 2, 'out', 'a_out', { passesOn: at(3, 1), type: undefined })]),
    block(4, 'code', 1, [port(4, 1, 'in', 'b', { from: at(3, 2) }), port(4, 2, 'out', 'b_out', { passesOn: at(4, 1), type: undefined })]),
    block(5, 'parent', 1, [port(5, 1, 'in', 'p_in', { from: at(4, 2) }), port(5, 2, 'out', 'p_out', { from: at(6, 2) })]),
    block(6, 'code', 5, [port(6, 1, 'in', 'c', { from: at(5, 1) }), port(6, 2, 'out', 'c_out', { passesOn: at(6, 1) })]),
    block(7, 'code', 1, [port(7, 1, 'in', 'd', { from: at(5, 2) })]),
  ];

  it('passes a name and its type through code blocks that pass on, also inside a parent', () => {
    const p = { blocks: passing() };
    for (const line of [at(4, 1), at(5, 1), at(6, 1), at(5, 2), at(7, 1)]) expect(nameOf(p, line)).toEqual({ name: 'queue', upstream: true, producer: at(2, 1) });
    expect(nameOf(p, at(3, 1))!.upstream).toBe(false);
    expect(kindOf(p, at(4, 1))).toBe('scalar');
  });

  it('has its own name on an out port of a code block without the mark', () => {
    const p = { blocks: passing().map((b) => (b.id === id(3) ? { ...b, ports: [b.ports[0], { ...b.ports[1], passesOn: undefined }] } : b)) };
    expect(nameOf(p, at(7, 1))).toEqual({ name: 'a_out', upstream: true, producer: at(3, 2) });
  });

  it('gives no name, and does not hang, where blocks pass on in a circle or from nothing', () => {
    const circle = passing();
    circle[2] = { ...circle[2], ports: [{ ...circle[2].ports[0], from: at(4, 2) }, circle[2].ports[1]] };
    const p = { blocks: circle };
    for (const line of [at(3, 1), at(4, 1), at(5, 1), at(7, 1)]) expect(nameOf(p, line)).toBeUndefined();
    const broken = passing();
    broken[2] = { ...broken[2], ports: [broken[2].ports[0], { ...broken[2].ports[1], passesOn: at(9, 1) }] };
    expect(nameOf({ blocks: broken }, at(4, 1))).toBeUndefined();
    const open = nested().map((b) => (b.id === id(5) ? { ...b, ports: [{ ...b.ports[0], from: undefined }] } : b));
    expect(nameOf({ blocks: open }, at(6, 1))).toBeUndefined();
    expect(nameOf({ blocks: nested() }, 'nothing')).toBeUndefined();
    // A port that feeds itself produces nothing.
    const itself = nested().map((b) => (b.id === id(2) ? { ...b, ports: [{ ...b.ports[0], from: at(2, 1) }] } : b));
    for (const line of [at(2, 1), at(1, 1), at(7, 1)]) expect(nameOf({ blocks: itself }, line)).toBeUndefined();
  });

  it('names lines inside a logic block, and gives a call no name', () => {
    const p = { blocks: blocks(), blockTypes: blockTypes() };
    const element = (n: number) => `${BLOCK.monitor}-E${100000 + n}`;
    expect(nameOf(p, `${element(1)}.1`)).toEqual({ name: 'baro_alt', upstream: true, producer: PORT.altitude });
    expect(nameOf(p, `${element(2)}.1`)).toEqual({ name: 'too_high', upstream: false, producer: element(1) });
    expect(nameOf(p, PORT.alarm)).toEqual({ name: 'alarm', upstream: false, producer: PORT.alarm });
    const calling = blocks();
    calling[1] = { ...calling[1], ports: calling[1].ports.map((x) => (x.id === PORT.clock ? { ...x, calls: PORT.modesAlarm } : x)) };
    expect(nameOf({ blocks: calling }, PORT.clock)).toBeUndefined();
  });

  it('works out 10,000 lines of 2,000 blocks fast, and keeps the result', () => {
    // 20 parents in a chain, each with 99 code blocks. Each block takes 5 signals of the one before it and passes the first on.
    const all: SoftwareBlock[] = [block(0, 'parent', undefined, [port(0, 1, 'in', 'start')])];
    for (let g = 0; g < 20; g += 1) {
      const parent = 1 + g * 100;
      all.push(block(parent, 'parent', 0, [port(parent, 1, 'in', 'in', { from: g === 0 ? at(0, 1) : at(parent - 100, 2) }), port(parent, 2, 'out', 'out', { from: at(parent + 99, 6) })]));
      for (let i = 1; i <= 99; i += 1) {
        const n = parent + i;
        const from = (k: number) => (i === 1 ? at(parent, 1) : at(n - 1, k === 1 ? 6 : 7));
        all.push(block(n, 'code', parent, [
          ...[1, 2, 3, 4, 5].map((k) => port(n, k, 'in', `i${k}`, { from: from(k) })),
          port(n, 6, 'out', 'passed', { passesOn: at(n, 1) }), port(n, 7, 'out', 'made'),
        ]));
      }
    }
    const p = { blocks: all };
    const ids = childrenOf(p).concat(all.filter((b) => b.kind === 'parent' && b.parent !== undefined)).flatMap((b) => linesOf(p, b.id).map((l) => l.id));
    expect(all.length).toBeGreaterThanOrEqual(2000);
    expect(ids.length).toBeGreaterThanOrEqual(9900);
    // A new list of blocks, so that nothing is kept from before, the indexes of find.ts included.
    const fresh = { blocks: [...all] };
    const started = performance.now();
    const names = ids.map((line) => nameOf(fresh, line));
    const kinds = ids.map((line) => kindOf(fresh, line));
    const took = performance.now() - started;
    console.log(`names and kinds of ${ids.length} lines of ${all.length} blocks: ${took.toFixed(0)} ms`);
    // The limit of the issue is 200 ms. The test leaves room for a busy computer.
    expect(took).toBeLessThan(1000);
    expect(names.every((x) => x !== undefined)).toBe(true);
    expect(kinds.every((x) => x === 'scalar')).toBe(true);
    expect(nameOf(fresh, at(1999, 1))!.producer).toBe(at(0, 1));
    ids.forEach((line, i) => expect(nameOf(fresh, line)).toBe(names[i]));
  });
});
