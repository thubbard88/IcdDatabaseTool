// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Definition } from '../../../src/core/blocks/logic/definition';
import { ELEMENTS, type ElementOptions } from '../../../src/core/blocks/logic/elements';
import type { Value } from '../../../src/core/blocks/logic/types';
import { build, typeOf } from '../logic/build';
import { readLogicTrace } from '../logic/logicTrace';
import { version } from './compiled';
import { differences, there } from './logicCompile';
import { evaluate, programOf, traceItems } from './logicModels';
import { kindsOf, randomInputs, randomLogic, wrongWith } from './logicRandom';

/**
 * The code of whole logic diagrams gives, step for step, what the traces and the evaluator give. One program holds all
 * diagrams. logicCompile.ts says how it is built.
 */

const traceOf = (name: string) => readLogicTrace(readFileSync(join(import.meta.dirname, '../../fixtures/blocks/traces/logic', `${name.replaceAll('_', '-')}.trace`), 'utf8'));
const RANDOM = 500, STEPS = 200;

describe.skipIf(!there)('the C++ of a whole logic diagram', () => {
  it('gives every trace, and again after init()', { timeout: 600_000 }, async () => {
    const items = traceItems((name) => traceOf(name).dt);
    const { files, made } = programOf(items, () => items.map((x) => {
      const rows = traceOf(x.name).rows.map((r) => ({ in: r.inputs as Record<string, Value>, out: r.outputs as Record<string, Value> }));
      return { rows, restart: Math.ceil(rows.length / 2) };
    }));
    expect(await differences(files, made)).toEqual([]);
  });

  // 1 + 2^-27 times 1 - 2^-27 is 1 - 2^-54, which rounds to 1, and 1 - 1 is 0. A processor that does both in one operation
  // gets -2^-54 instead. GCC does that on ARM, and -ffp-contract=off is not passed here.
  it('keeps a product and a difference apart', { timeout: 600_000 }, async () => {
    const logic = build({ a: 'float64', one: 'float64' }, {
      product: [{ kind: 'multiply', value: ['0.999999992549419403076171875'] }, 'a'], rest: [{ kind: 'subtract' }, 'product', 'one'],
      zero: [{ kind: 'constant', type: typeOf('float64'), value: ['0'] }], none: [{ kind: 'compare', op: '==' }, 'rest', 'zero'],
    }, { y: ['boolean', 'none'] });
    const rows = [{ in: { a: 1 + 2 ** -27, one: 1 }, out: { y: true } }];
    const { files, made } = programOf([{ name: 'fused', logic, dt: 1 }], () => [{ rows, restart: 0 }]);
    expect(await differences(files, made)).toEqual([]);
  });

  // (a + b) - b is not a when b is large. With these flags a compiler may say that it is. GCC tells so by a macro, and then
  // the file refuses to be built. clang tells nothing, and follows the pragma.
  it('does not change the order of a sum, or refuses the flags that ask for it', { timeout: 600_000 }, async () => {
    const logic = build({ a: 'float64', b: 'float64' }, { sum: [{ kind: 'add' }, 'a', 'b'], rest: [{ kind: 'subtract' }, 'sum', 'b'], same: [{ kind: 'compare', op: '==' }, 'rest', 'a'] }, { y: ['boolean', 'same'] });
    const rows = [{ in: { a: 1.5, b: 1e17 }, out: { y: false } }, { in: { a: 1.5, b: 1 }, out: { y: true } }];
    const { files, made } = programOf([{ name: 'sums', logic, dt: 1 }], () => [{ rows, restart: 0 }]);
    const wrong = await differences(files, made, ['-O2', '-fassociative-math', '-fno-signed-zeros', '-fno-trapping-math']);
    expect(wrong.filter((w) => !w.includes('Build this file without'))).toEqual([]);
  });

  // No port has a vector, so nothing but the memory needs what types.hpp has for vectors.
  it('has the start of a vector that stays inside, without init()', { timeout: 600_000 }, async () => {
    const logic = build({ a: 'boolean' }, {
      k: [{ kind: 'constant', type: typeOf('boolean[3]'), value: ['false', 'true', 'false'] }], both: [{ kind: 'AND', inputs: 2 }, 'k', 'a'],
      off: [{ kind: 'off-delay', time: { value: 2, unit: 's' } }, 'both'], any: [{ kind: 'OR', inputs: 1 }, 'off'],
    }, { y: ['boolean', 'any'] });
    const inputs = [false, false, true, false, false, false].map((a) => ({ a }));
    const { files, made } = programOf([{ name: 'inside', logic, dt: 1 }], (p) => [{ rows: evaluate(p, 1, inputs), restart: 4 }]);
    expect(await differences(files, made)).toEqual([]);
  });

  // One line with so many values crashes clang.
  it('takes the longest vector at every element that gathers one', { timeout: 600_000 }, async () => {
    const places = 65_535;
    const gathering = (ELEMENTS as readonly Definition<ElementOptions>[]).filter((d) => d.gathers);
    const logic = build({ v: `boolean[${places}]` }, Object.fromEntries(gathering.map((d, i) => [`e${i}`, [{ kind: d.kind, inputs: 1 } as ElementOptions, 'v']])),
      Object.fromEntries(gathering.map((_, i) => [`y${i}`, ['boolean', `e${i}`]])));
    const inputs = [(i: number) => i % 7 === 0, () => true, () => false, (i: number) => i === places - 1].map((f) => ({ v: Array.from({ length: places }, (_, i) => f(i)) }));
    const { files, made } = programOf([{ name: 'wide', logic, dt: 1 }], (p) => [{ rows: evaluate(p, 1, inputs), restart: 0 }]);
    expect(await differences(files, made)).toEqual([]);
  });

  // As one expression, 20,000 ports crash clang. GCC does not crash, and an older one takes over 10 minutes for so many, also in groups.
  const MANY = /clang/i.test(version ?? '') ? 20_000 : 2000;
  it(`takes ${MANY} ports at every element with any number of them, and one more than fits into one line`, { timeout: 600_000 }, async () => {
    const many = (ELEMENTS as readonly Definition<ElementOptions>[]).filter((d) => d.ports === 'inputs');
    const ins = { a: 'boolean', b: 'boolean', v: 'boolean[3]' };
    const logicOf = (ports: number, kinds: typeof many, last: string) => build(ins,
      Object.fromEntries(kinds.map((d, i) => [`e${i}`, [{ kind: d.kind, inputs: ports } as ElementOptions, ...Array.from({ length: ports - 1 }, (_, k) => (k % 3 ? 'a' : 'b')), last]])),
      Object.fromEntries(kinds.map((_, i) => [`y${i}`, [last === 'v' ? 'boolean[3]' : 'boolean', `e${i}`]])));
    const items = [
      { name: 'most', logic: logicOf(MANY, many, 'a'), dt: 1 },
      ...[64, 65].map((n) => ({ name: `ports${n}`, logic: logicOf(n, many, 'v'), dt: 1 })),
    ];
    const inputs = [0, 1, 2, 3].flatMap((k) => [[true, false, true], [false, false, false], [true, true, true]].map((v) => ({ a: k % 2 === 1, b: k > 1, v })));
    const { files, made } = programOf(items, (p) => items.map((_, i) => ({ rows: evaluate(p, i + 1, inputs), restart: 0 })));
    expect(await differences(files, made)).toEqual([]);
  });

  it(`gives what the evaluator gives, for ${RANDOM} random diagrams with ${STEPS} steps`, { timeout: 1_200_000 }, async () => {
    const diagrams = Array.from({ length: RANDOM }, (_, i) => randomLogic(i + 1));
    expect(diagrams.flatMap((d, i) => wrongWith(d).map((w) => `seed ${i + 1}: ${w}`))).toEqual([]);
    // Every element is in them.
    expect([...new Set(diagrams.flatMap(kindsOf))].sort()).toEqual(ELEMENTS.map((e) => e.kind).sort());
    const items = diagrams.map(({ logic, dt }, i) => ({ name: `seed${i + 1}`, logic, dt }));
    const { files, made } = programOf(items, (p) => items.map((x, i) => ({ rows: evaluate(p, i + 1, randomInputs(x.logic, STEPS, i + 1)), restart: i % 2 ? 0 : 60 })));
    expect(await differences(files, made)).toEqual([]);
  });
});
