// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHOICES } from '../../../src/core/blocks/logic/choices';
import { startMemory, step } from '../../../src/core/blocks/logic/evaluate';
import { logicProblems, prepare } from '../../../src/core/blocks/logic/rules';
import type { BlockPort, ElementOptions, Logic } from '../../../src/core/blocks/logic/types';
import { build } from './build';
import { type Case, DIAGRAMS, faultMonitor } from './diagrams';
import { readTrace } from './trace';

const DIR = join(import.meta.dirname, '../../fixtures/blocks/traces/logic');
const traceOf = (name: string) => readTrace(readFileSync(join(DIR, `${name}.trace`), 'utf8'));
const shapesOf = (ports: readonly BlockPort[]) => Object.fromEntries(ports.map(({ name, type, length }) => [name, { type, ...(length === undefined ? {} : { length }) }]));

/** The rows of the trace that the diagram does not give. */
function wrongRows(name: string, { logic, choices }: Case) {
  const trace = traceOf(name);
  let memory = startMemory(logic, trace.dt);
  return trace.rows.flatMap((row) => {
    const now = step(logic, memory, row.in, trace.dt, { ...CHOICES, ...choices });
    memory = now.memory;
    const same = Object.keys(row.out).every((port) => JSON.stringify(now.outputs[port]) === JSON.stringify(row.out[port]));
    return same ? [] : [{ line: row.line, gives: now.outputs, expected: row.out }];
  });
}

/** Other orders of the same lists, as a merge can leave them: back to front, and turned by some places. */
const shuffles: ((logic: Logic) => Logic)[] = [(list: readonly unknown[]) => [...list].reverse(), (list: readonly unknown[]) => { const n = Math.ceil(list.length / 3); return [...list.slice(n), ...list.slice(0, n)]; }]
  .map((mix) => (l) => ({ inputs: mix(l.inputs), outputs: mix(l.outputs), elements: mix(l.elements), lines: mix(l.lines) }) as Logic);

it('each trace has a diagram, and each diagram a trace', () => {
  expect(readdirSync(DIR).sort()).toEqual(Object.keys(DIAGRAMS).map((n) => `${n}.trace`).sort());
});

describe.each(Object.entries(DIAGRAMS))('%s', (name, one) => {
  it('gives what the trace says at every step', () => {
    const { logic } = one, trace = traceOf(name);
    expect({ in: trace.in, out: trace.out }).toEqual({ in: shapesOf(logic.inputs), out: shapesOf(logic.outputs) });
    expect(logicProblems(logic, trace.dt)).toEqual([]);
    expect(wrongRows(name, one)).toEqual([]);
  });
});

it('the same logic with its lists shuffled gives the same order, the same traces and the same findings', () => {
  for (const mix of shuffles) {
    for (const [name, one] of Object.entries(DIAGRAMS)) {
      const logic = mix(one.logic);
      expect(prepare(logic).elements.map((e) => e.id), name).toEqual(prepare(one.logic).elements.map((e) => e.id));
      expect(wrongRows(name, { ...one, logic }), name).toEqual([]);
      // Without a rate, each time delay gives a finding.
      expect(logicProblems(logic, undefined), name).toEqual(logicProblems(one.logic, undefined));
    }
    // Many things wrong at once: loops, types, units, lengths, two lines to one port, ports without a line, unknown elements.
    const wrong = build({ a: 'int8 ft', b: 'int8 m', v: 'boolean[2]', w: 'boolean[3]' }, {
      g1: [{ kind: 'AND', inputs: 3 }, 'v', 'w', 'v'], g2: [{ kind: 'OR', inputs: 2 }, 'a'], s: [{ kind: 'subtract' }, 'a', 'b'],
      n1: [{ kind: 'NOT' }, 'n2'], n2: [{ kind: 'NOT' }, 'n1'], n3: [{ kind: 'NOT' }, 'n4'], n4: [{ kind: 'NOT' }, 'n3'],
      q: [{ kind: 'divide' } as unknown as ElementOptions, 'a', 'b'], t: [{ kind: 'on-delay', time: 1 }, 'gone'], k: [{ kind: 'constant', type: 'int8', value: 999 }],
    }, { y: ['boolean', 's'], z: ['boolean', 'a'] });
    const two: Logic = { ...wrong, lines: [...wrong.lines, { id: 'x1', from: { port: 'b' }, to: { element: 'g2', at: 1 } }, { id: 'x2', from: { port: 'v' }, to: { port: 'z' } }] };
    expect(logicProblems(two, undefined).length).toBeGreaterThan(9);
    expect(logicProblems(mix(two), undefined)).toEqual(logicProblems(two, undefined));
    const twice: Logic = { ...wrong, elements: [...wrong.elements, { id: 's', kind: 'add' }, { id: 'k', kind: 'NOT' }] };
    expect(logicProblems(mix(twice), undefined)).toEqual(logicProblems(twice, undefined));
  }
});

it('the fault monitor at 0.01 s reaches 2 s at step 201, and a drop at step 200 starts it again', () => {
  const faultAt = (drop?: number) => {
    let memory = startMemory(faultMonitor, 0.01);
    for (let k = 1; k <= 1000; k++) {
      const now = step(faultMonitor, memory, { a: k === drop ? 0 : 6, b: 0, reset: false }, 0.01);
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

it('the reader refuses a trace that is not well formed, and names the line', () => {
  const head = 'dt 1\nin a:boolean v:boolean[2]\nout y:float32\n';
  expect(readTrace(`${head}1 [0,1] | nan`).rows[0]).toEqual({ line: 4, in: { a: true, v: [false, true] }, out: { y: NaN } });
  for (const row of ['2 [0,1] | 1', '1 [0] | 1', '1 [0,1] 1', '1 | 1', '1 [0,1] | x']) expect(() => readTrace(head + row), row).toThrow('Line 4');
  expect(() => readTrace('dt 1\nin a:word\n')).toThrow('Line 2');
  expect(() => readTrace(head)).toThrow('at least one row');
});
