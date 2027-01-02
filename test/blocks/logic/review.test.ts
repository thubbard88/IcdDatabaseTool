// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { startMemory, step, type Memory, type Values } from '../../../src/core/blocks/logic/evaluate';
import { logicProblems } from '../../../src/core/blocks/logic/rules';
import type { ElementOptions, IntegerType, Logic, Scalar } from '../../../src/core/blocks/logic/types';
import { arithmetic } from '../../../src/core/blocks/logic/values';
import { build } from './build';
import { faultMonitor } from './diagrams';

/** Added by the supervisor review (#455). What is expected comes from a second way to work it out, not from the evaluator. */

function run(logic: Logic, dt: number, rows: Values[]): Values[] {
  let memory: Memory = startMemory(logic, dt);
  return rows.map((row) => { const now = step(logic, memory, row, dt); memory = now.memory; return now.outputs; });
}
/** The same numbers on every run. */
function random(seed: number) {
  let s = seed;
  return (below: number) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % below; };
}

describe('integers against the typed arrays of JavaScript', () => {
  const ARRAYS = { int8: Int8Array, int16: Int16Array, int32: Int32Array, uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array, int64: BigInt64Array, uint64: BigUint64Array };
  it.each(Object.keys(ARRAYS) as IntegerType[])('%s: wraps and saturates at and near its limits', (type) => {
    const big = type.endsWith('64'), bits = BigInt(type.replace(/\D/g, '')), signed = !type.startsWith('u');
    const least = signed ? -(2n ** (bits - 1n)) : 0n, most = 2n ** (signed ? bits - 1n : bits) - 1n;
    const near = [least, least + 1n, least + 5n, 0n, 1n, 3n, 5n, most / 2n, most - 1n, most].concat(signed ? [-1n, -3n] : []);
    const as = (n: bigint): Scalar => (big ? n : Number(n));
    const wrapped = (n: bigint): Scalar => {
      if (big) return (type === 'int64' ? BigInt64Array : BigUint64Array).of(n)[0];
      // The low 32 bits of the exact result, and then the array cuts them to its own size.
      const a = new ARRAYS[type as 'int8'](1); a[0] = Number(n & 0xffffffffn); return a[0];
    };
    const clipped = (n: bigint) => as(n < least ? least : n > most ? most : n);
    for (const a of near) for (const b of near) {
      const exact = { add: a + b, subtract: a - b, multiply: a * b, negate: -a, abs: a < 0n ? -a : a, min: a < b ? a : b, max: a < b ? b : a };
      for (const [kind, n] of Object.entries(exact)) {
        const gives = (overflow: 'wrap' | 'saturate') => arithmetic(kind as 'add', type, as(a), as(b), { nan: 'as-cpp', overflow });
        expect(gives('wrap'), `${a} ${kind} ${b}`).toEqual(wrapped(n));
        // + 0: a typed array and a clipped value have no -0.
        expect(gives('saturate'), `${a} ${kind} ${b}`).toEqual(clipped(n));
      }
    }
  });
  it('float32 is the same as a float32 of the computer', () => {
    const next = random(7), bits = new Uint32Array(1), f = new Float32Array(bits.buffer), out = new Float32Array(1);
    const any = () => { bits[0] = (next(65536) * 65536 + next(65536)) >>> 0; return f[0]; };
    for (let i = 0; i < 20000; i++) {
      const a = any(), b = any();
      out[0] = a * b; expect(arithmetic('multiply', 'float32', a, b, { nan: 'as-cpp', overflow: 'wrap' })).toBe(out[0]);
      out[0] = a + b; expect(arithmetic('add', 'float32', a, b, { nan: 'as-cpp', overflow: 'wrap' })).toBe(out[0]);
    }
  });
});

describe('time delays against the history of the input', () => {
  const both = (time: number) => build({ x: 'boolean' }, { on: [{ kind: 'on-delay', time }, 'x'], off: [{ kind: 'off-delay', time }, 'x'] }, { y: ['boolean', 'on'], z: ['boolean', 'off'] });
  // Worked out by hand: the number of values that have to be the same. The first and the last of 3 values are 2 steps apart.
  it.each([[0, 0.1, 1], [0.05, 0.1, 2], [0.1, 0.1, 2], [0.3, 0.1, 4], [0.31, 0.1, 5], [1, 0.3, 5], [0.7, 0.1, 8]])('%d s at %d s: %d values', (time, dt, n) => {
    const next = random(n + 1);
    const xs = Array.from({ length: 400 }, () => { const on = next(2) === 1; return Array.from({ length: 1 + next(n + 2) }, () => on); }).flat();
    const got = run(both(time), dt, xs.map((x) => ({ x })));
    xs.forEach((_, k) => {
      const last = xs.slice(Math.max(0, k - n + 1), k + 1);
      expect(got[k].y, `on, step ${k + 1}`).toBe(last.length === n && last.every((x) => x));
      expect(got[k].z, `off, step ${k + 1}`).toBe(last.some((x) => x));
    });
  });
  it('a time so long that the rounding would be a step or more is refused', () => {
    expect(logicProblems(both(100_000_000), 1)).toEqual([]);
    for (const [time, dt] of [[100_000_001, 1], [3_000_000_000, 1], [1e300, 1e-10]]) expect(logicProblems(both(time), dt).map((p) => p.about), `${time} s at ${dt} s`).toEqual(['off', 'on']);
  });
});

describe('a NaN and an infinite value', () => {
  const INF = Infinity;
  it('two infinite values have a difference that is a NaN, so the monitor does not see them', () => {
    const at = (a: number, b: number) => run(faultMonitor, 2, [{ a, b, reset: false }])[0].over_now;
    expect([at(INF, 0), at(-INF, 0), at(INF, -INF), at(INF, INF), at(NaN, 0)]).toEqual([true, true, true, false, false]);
  });
  it('a NaN goes through each operation from either port, in both floating types', () => {
    for (const type of ['float32', 'float64'] as const) for (const kind of ['add', 'subtract', 'min', 'max', 'multiply'] as const) {
      for (const [a, b] of [[NaN, 1], [1, NaN], [NaN, INF], [-INF, NaN]]) expect(arithmetic(kind, type, a, b, { nan: 'as-cpp', overflow: 'wrap' }), `${a} ${kind} ${b}`).toBeNaN();
    }
  });
  it('a NaN goes through select and unit delay', () => {
    const logic = build({ s: 'boolean', a: 'float64', b: 'float64' }, { q: [{ kind: 'select' }, 's', 'a', 'b'], u: [{ kind: 'unit-delay', type: 'float64', start: 0 }, 'q'], c: [{ kind: 'compare', op: '!=' }, 'u', 'u'] }, { y: ['boolean', 'c'] });
    expect(run(logic, 1, [{ s: true, a: NaN, b: 1 }, { s: false, a: NaN, b: 1 }, { s: true, a: 1, b: 1 }]).map((o) => o.y)).toEqual([false, true, false]);
  });
  it('a constant is finite', () => {
    for (const value of [INF, -INF, NaN]) expect(logicProblems(build({}, { k: [{ kind: 'constant', type: 'float64', value }] }, {}), 1)).toHaveLength(1);
  });
});

it('a memory that belongs to another diagram is refused', () => {
  const make = (kind: 'on-delay' | 'latch', n: number) => (kind === 'latch'
    ? build({ v: `boolean[${n}]`, r: 'boolean' }, { e: [{ kind }, 'v', 'r'] }, { y: [`boolean[${n}]`, 'e'] })
    : build({ v: `boolean[${n}]`, r: 'boolean' }, { e: [{ kind, time: 2 } as ElementOptions, 'v'] }, { y: [`boolean[${n}]`, 'e'] }));
  const now = make('on-delay', 3), inputs = { v: [true, true, true], r: false };
  expect(() => step(now, startMemory(make('on-delay', 2), 1), inputs, 1)).toThrow('Begin with startMemory.');
  expect(() => step(now, startMemory(make('latch', 3), 1), inputs, 1)).toThrow('Begin with startMemory.');
  expect(() => step(make('latch', 3), startMemory(now, 1), inputs, 1)).toThrow('Begin with startMemory.');
});
