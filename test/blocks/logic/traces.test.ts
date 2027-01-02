// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { startLogic, stepLogic } from '../../../src/core/blocks/logic/evaluate';
import { logicFaults, prepare } from '../../../src/core/blocks/logic/rules';
import type { ElementOptions, Logic, LogicPort } from '../../../src/core/blocks/logic/types';
import { build, typeOf } from './build';
import { DIAGRAMS, faultMonitor } from './diagrams';
import { readLogicTrace } from './logicTrace';
import { same } from './ofCase';

const DIR = join(import.meta.dirname, '../../fixtures/blocks/traces/logic');
const traceOf = (name: string) => readLogicTrace(readFileSync(join(DIR, `${name}.trace`), 'utf8'));
const portsOf = (ports: readonly LogicPort[]) => ports.map(({ name, type }) => ({ name, type: type!.base, ...(type!.length === undefined ? {} : { length: type!.length }) }));

/** The rows of the trace that the diagram does not give. */
function wrongRows(name: string, logic: Logic) {
  const trace = traceOf(name);
  let memory = startLogic(logic, trace.dt);
  return trace.rows.flatMap((row) => {
    const now = stepLogic(logic, memory, row.inputs, trace.dt);
    memory = now.memory;
    const right = Object.entries(row.outputs).every(([port, want]) => { const a = [now.outputs[port]].flat(), b = [want].flat(); return a.length === b.length && a.every((v, i) => same(v as boolean, b[i])); });
    return right ? [] : [{ line: row.line, gives: now.outputs, expected: row.outputs }];
  });
}

/** Other orders of the same lists, as a merge can leave them: back to front, and turned by some places. */
const shuffles: ((logic: Logic) => Logic)[] = [(list: readonly unknown[]) => [...list].reverse(), (list: readonly unknown[]) => { const n = Math.ceil(list.length / 3); return [...list.slice(n), ...list.slice(0, n)]; }]
  .map((mix) => (l) => ({ inputs: mix(l.inputs), outputs: mix(l.outputs), elements: mix(l.elements), lines: mix(l.lines) }) as Logic);

it('each trace has a diagram, and each diagram a trace', () => {
  expect(readdirSync(DIR).sort()).toEqual(Object.keys(DIAGRAMS).map((n) => `${n}.trace`).sort());
});

describe.each(Object.entries(DIAGRAMS))('%s', (name, logic) => {
  it('gives what the trace says at every step', () => {
    const trace = traceOf(name);
    expect(trace.rows.length).toBeGreaterThan(0);
    expect({ in: trace.in, out: trace.out }).toEqual({ in: portsOf(logic.inputs), out: portsOf(logic.outputs) });
    expect(logicFaults(logic, trace.dt)).toEqual([]);
    expect(wrongRows(name, logic)).toEqual([]);
  });
});

it('the same logic with its lists shuffled gives the same order, the same traces and the same findings', () => {
  for (const mix of shuffles) {
    for (const [name, one] of Object.entries(DIAGRAMS)) {
      const logic = mix(one);
      expect(prepare(logic).elements.map((e) => e.id), name).toEqual(prepare(one).elements.map((e) => e.id));
      expect(wrongRows(name, logic), name).toEqual([]);
      // Without a rate, each time delay gives a finding.
      expect(logicFaults(logic, undefined), name).toEqual(logicFaults(one, undefined));
    }
    // Many things wrong at once: loops, types, units, lengths, two lines to one port, ports without a line, unknown elements.
    const wrong = build({ a: 'int8 ft', b: 'int8 m', v: 'boolean[2]', w: 'boolean[3]' }, {
      g1: [{ kind: 'AND', inputs: 3 }, 'v', 'w', 'v'], g2: [{ kind: 'OR', inputs: 2 }, 'a'], s: [{ kind: 'subtract' }, 'a', 'b'],
      n1: [{ kind: 'NOT' }, 'n2'], n2: [{ kind: 'NOT' }, 'n1'], n3: [{ kind: 'NOT' }, 'n4'], n4: [{ kind: 'NOT' }, 'n3'],
      q: [{ kind: 'divide' } as unknown as ElementOptions, 'a', 'b'], t: [{ kind: 'on-delay', time: { value: 1, unit: 's' } }, 'gone'], k: [{ kind: 'constant', type: typeOf('int8'), value: ['999'] }],
    }, { y: ['boolean', 's'], z: ['boolean', 'a'] });
    const two: Logic = { ...wrong, lines: [...wrong.lines, { id: 'x1', from: { port: 'b' }, to: { element: 'g2', at: 1 } }, { id: 'x2', from: { port: 'v' }, to: { port: 'z' } }] };
    expect(logicFaults(two, undefined).length).toBeGreaterThan(9);
    expect(logicFaults(mix(two), undefined)).toEqual(logicFaults(two, undefined));
    const twice: Logic = { ...wrong, elements: [...wrong.elements, { id: 's', kind: 'add' }, { id: 'k', kind: 'NOT' }] };
    expect(logicFaults(mix(twice), undefined)).toEqual(logicFaults(twice, undefined));
  }
});

it('the fault monitor at 0.01 s reaches 2 s at step 201, and a drop at step 200 starts it again', () => {
  const faultAt = (drop?: number) => {
    let memory = startLogic(faultMonitor, 0.01);
    for (let k = 1; k <= 1000; k++) {
      const now = stepLogic(faultMonitor, memory, { a: k === drop ? 0 : 6, b: 0, reset: false }, 0.01);
      if (now.outputs.fault_out) return k;
      memory = now.memory;
    }
    return undefined;
  };
  // 200 steps of 0.01 s lie between step 1 and step 201. After a drop, step k + 1 is the first one again.
  expect(faultAt()).toBe(201);
  expect(faultAt(200)).toBe(401);
  expect(faultAt(201)).toBe(402);
  expect(faultAt(202)).toBe(201);
});

it('the values of a trace are as the evaluator holds them', () => {
  const head = 'dt 1\nin a:int64 v:uint64[2] x:float32\nout y:int8\n';
  expect(readLogicTrace(`${head}-9223372036854775808 [0,18446744073709551615] 0.1 | 5`).rows[0]).toEqual({ line: 4, inputs: { a: -(2n ** 63n), v: [0n, 2n ** 64n - 1n], x: Math.fround(0.1) }, outputs: { y: 5 } });
  for (const row of ['1 [1,2] 1 | 128', '1 [1,2] 1 | 1.5', '1 [-1,2] 1 | 1', '1.5 [1,2] 1 | 1', 'x [1,2] 1 | 1']) expect(() => readLogicTrace(head + row), row).toThrow();
  // A case with a slip in it must not be read as something else, such as 1.2.3 as a NaN.
  for (const x of ['1.2.3', '1e400', '0x10', '1e-400']) expect(() => readLogicTrace(`dt 1\nin x:float64\nout y:int8\n${x} | 1`), x).toThrow('Line 4 of the trace: x has to be a number');
  expect(() => readLogicTrace('dt 1\nin x:int64\nout y:int8\n1.5 | 1')).toThrow('Line 4 of the trace: x has to be a whole number');
  expect(() => readLogicTrace('dt 1\nin a:word\nout y:boolean\n1 | 1')).toThrow('Line 4');
});
