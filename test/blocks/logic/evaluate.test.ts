// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { startMemory, step } from '../../../src/core/blocks/logic/evaluate';
import { prepare } from '../../../src/core/blocks/logic/rules';
import { stepsOf } from '../../../src/core/blocks/logic/steps';
import type { Logic } from '../../../src/core/blocks/logic/types';
import { compareNan, integer } from '../../../src/core/blocks/logic/values';
import { arithmetic, build } from './build';
import { faultMonitor } from './diagrams';

describe('a time in whole steps', () => {
  it.each([[2, 0.01, 200], [0.3, 0.1, 3], [1, 0.3, 4], [0.01, 0.02, 1], [0, 0.01, 0], [3600, 0.001, 3_600_000], [2.001, 0.01, 201], [0.07, 0.01, 7], [1e-12, 1, 1], [5e-324, 10, 1]])('%d s at %d s are %d steps', (time, dt, steps) => {
    expect(stepsOf(time, dt)).toBe(steps);
  });
  it('a time above 0 that is tiny against the step still takes one step', () => {
    const logic = build({ x: 'boolean' }, { on: [{ kind: 'on-delay', time: 1e-12 }, 'x'], off: [{ kind: 'off-delay', time: 1e-12 }, 'x'] }, { y: ['boolean', 'on'], z: ['boolean', 'off'] });
    let memory = startMemory(logic, 1);
    const gives = [false, true, true, false, false].map((x) => { const now = step(logic, memory, { x }, 1); memory = now.memory; return [now.outputs.y, now.outputs.z]; });
    expect(gives).toEqual([[false, false], [false, true], [true, true], [false, true], [false, false]]);
  });
});

describe('the order', () => {
  const order = (logic: Logic) => prepare(logic).elements.map((e) => e.id);
  const not = (from: string): [{ kind: 'NOT' }, string] => [{ kind: 'NOT' }, from];
  it('follows the data, and then the ID', () => {
    expect(order(build({ x: 'boolean' }, { d: not('x'), b: not('d'), c: not('x') }, {}))).toEqual(['c', 'd', 'b']);
    // By the characters, not by the rules of a language.
    expect(order(build({ x: 'boolean' }, { a: not('x'), B: not('x') }, {}))).toEqual(['B', 'a']);
  });
  it('two unit delays in a row take two steps, whichever has the lower ID', () => {
    const delay = (from: string): [{ kind: 'unit-delay'; type: 'boolean'; start: false }, string] => [{ kind: 'unit-delay', type: 'boolean', start: false }, from];
    for (const logic of [build({ x: 'boolean' }, { u1: delay('x'), u2: delay('u1') }, { y: ['boolean', 'u2'] }), build({ x: 'boolean' }, { u2: delay('x'), u1: delay('u2') }, { y: ['boolean', 'u1'] })]) {
      let memory = startMemory(logic, 1);
      const gives = [true, false, false, false].map((x) => { const now = step(logic, memory, { x }, 1); memory = now.memory; return now.outputs.y; });
      expect(gives).toEqual([false, false, true, false]);
    }
  });
});

describe('the open questions', () => {
  it('NaN: one function has both answers', () => {
    const ops = ['==', '!=', '<', '<=', '>', '>='] as const;
    expect(ops.map((op) => compareNan(op, 'as-cpp'))).toEqual([false, true, false, false, false, false]);
    expect(ops.map((op) => compareNan(op, 'true'))).toEqual([true, true, true, true, true, true]);
  });
  it('NaN: a broken sensor passes the fault monitor with the one answer, and is reported with the other', () => {
    const fault = (nan: 'as-cpp' | 'true') => {
      let memory = startMemory(faultMonitor, 0.5);
      return [1, 2, 3, 4, 5].map(() => { const now = step(faultMonitor, memory, { a: NaN, b: 0, reset: false }, 0.5, { nan, overflow: 'wrap' }); memory = now.memory; return now.outputs.fault_out; });
    };
    expect(fault('as-cpp')).toEqual([false, false, false, false, false]);
    expect(fault('true')).toEqual([false, false, false, false, true]);
  });
  it.each([
    ['int8', 127n, -128n], ['int16', 32767n, -32768n], ['int32', 2147483647n, -2147483648n], ['int64', 2n ** 63n - 1n, -(2n ** 63n)],
    ['uint8', 255n, 0n], ['uint16', 65535n, 0n], ['uint32', 4294967295n, 0n], ['uint64', 2n ** 64n - 1n, 0n],
  ] as const)('overflow of %s: wrap goes to the other end, saturate stays', (type, most, least) => {
    const as = (n: bigint) => (type.endsWith('64') ? n : Number(n));
    expect([integer(type, most + 1n, 'wrap'), integer(type, least - 1n, 'wrap')]).toEqual([as(least), as(most)]);
    expect([integer(type, most + 1n, 'saturate'), integer(type, least - 1n, 'saturate')]).toEqual([as(most), as(least)]);
    expect([integer(type, most, 'wrap'), integer(type, least, 'saturate')]).toEqual([as(most), as(least)]);
  });
  it('a product of 32-bit integers is exact before it is brought back', () => {
    // 4294967295² = 18446744065119617025, which a float64 cannot hold. Modulo 2³² it is 1.
    expect(arithmetic('multiply', 'uint32', 4294967295, 4294967295, { nan: 'as-cpp', overflow: 'wrap' })).toBe(1);
  });
});

describe('one step', () => {
  const frozen = <T>(x: T): T => { if (x && typeof x === 'object') { Object.values(x).forEach(frozen); Object.freeze(x); } return x; };
  it('changes nothing that it is given, and gives the same again', () => {
    const logic = frozen(structuredClone(faultMonitor));
    const memory = frozen(startMemory(logic, 0.5)), given = frozen({ a: 9, b: 0, reset: false });
    const first = step(logic, memory, given, 0.5);
    expect(step(logic, memory, given, 0.5)).toEqual(first);
    expect(memory).toEqual({ held: [0], fault: [false] });
    expect(first.memory).toEqual({ held: [1], fault: [false] });
  });
  it('a list that the caller changes later does not change the memory', () => {
    const logic = build({ v: 'boolean[2]' }, { u: [{ kind: 'unit-delay', type: 'boolean', length: 2, start: false }, 'v'] }, { y: ['boolean[2]', 'u'] });
    const v = [true, false];
    const { memory } = step(logic, startMemory(logic, 1), { v }, 1);
    v[0] = false;
    expect(step(logic, memory, { v }, 1).outputs.y).toEqual([true, false]);
  });
  it('a vector of 1 stays a vector', () => {
    const logic = build({ v: 'boolean[1]' }, { n: [{ kind: 'NOT' }, 'v'], g: [{ kind: 'OR', inputs: 1 }, 'v'] }, { list: ['boolean[1]', 'n'], one: ['boolean', 'g'] });
    expect(step(logic, startMemory(logic, 1), { v: [true] }, 1).outputs).toEqual({ list: [false], one: true });
  });
  it('a value that is not what the port says is refused, not converted', () => {
    const at = (type: string, a: unknown) => () => { const l = build({ a: type }, { e: [{ kind: 'constant', type: 'boolean', value: true }] }, { y: ['boolean', 'e'] }); return step(l, {}, { a } as never, 1); };
    for (const [type, a] of [['boolean', 1], ['int8', 128], ['int8', 1.5], ['uint8', -1], ['float32', 0.1], ['int64', 1], ['boolean[2]', [true]], ['boolean', [true]], ['boolean[1]', true], ['int8', undefined]] as const) expect(at(type, a), `${type} ${String(a)}`).toThrow('The value for port "a" is not');
    for (const [type, a] of [['float32', Math.fround(0.1)], ['float32', NaN], ['float32', Infinity], ['int64', 1n], ['int8', -128]] as const) expect(at(type, a), type).not.toThrow();
  });
  it('a diagram with a problem is not worked out, and neither is one without its memory', () => {
    const wrong = build({ a: 'int8' }, {}, { y: ['boolean', 'a'] });
    expect(() => startMemory(wrong, 1)).toThrow('A logic block gives only booleans.');
    expect(() => step(wrong, {}, { a: 1 }, 1)).toThrow('A logic block gives only booleans.');
    expect(() => step(faultMonitor, {}, { a: 1, b: 1, reset: false }, 1)).toThrow('Begin with startMemory.');
  });
});
