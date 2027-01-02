// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { Definition } from '../../../src/core/blocks/logic/definition';
import { evaluate, programOf } from './logicModels';
import { differences, there } from './logicCompile';
import { build, typeOf } from '../logic/build';

/**
 * The generator names no element: elements that no version has, added to the list for this test only, come out as C++
 * that gives what the evaluator gives. Two have a written value for each place, and one is delayed and remembers two things.
 */

vi.mock('../../../src/core/blocks/logic/elements', async (original) => {
  const real = await original<typeof import('../../../src/core/blocks/logic/elements')>();
  const { literal } = await import('../../../src/core/blocks/logic/cpp');
  const { written } = await import('../../../src/core/blocks/logic/values');
  const { sized } = await import('../../../src/core/blocks/logic/shapeRules');
  interface Ceiling { kind: 'ceiling'; value: readonly string[] }
  const at = (o: Ceiling, type: 'int16', place: number) => written(type, o.value[o.value.length === 1 ? 0 : place]) as number;
  const ceiling: Definition<Ceiling> = {
    kind: 'ceiling', group: 'Arithmetic', name: 'Ceiling', face: () => 'ceiling', ports: 1, options: { value: () => undefined }, begins: { value: [] },
    gives: (fed) => sized(fed, fed[0]),
    evaluate: ([a], { options, place }) => Math.min(a as number, at(options, 'int16', place)),
    cpp: {
      own: ({ options, types, place }) => literal(types[0], at(options, 'int16', place)),
      expression: ([a], _, own) => `(${a} > ${own} ? ${own} : ${a})`,
    },
    need: 'logic-element-ceiling', controls: { value: { label: 'Value' } }, help: { text: 'Not above the value.' }, cases: [],
  };
  /** Like it from below, with the value written into the expression, so that each place has an expression of its own. */
  const floor: Definition<Ceiling> = {
    ...(ceiling as Definition<Ceiling>), kind: 'floor' as 'ceiling', name: 'Floor', need: 'logic-element-floor',
    evaluate: ([a], { options, place }) => Math.max(a as number, at(options, 'int16', place)),
    cpp: { expression: ([a], { options, types, place }) => { const v = literal(types[0], at(options, 'int16', place)); return `(${a} < ${v} ? ${v} : ${a})`; } },
  };
  /** True from the step after an odd number of true values. It reads its port when the step is over. */
  const toggle: Definition<{ kind: 'toggle' }> = {
    kind: 'toggle', group: 'Memory and time', name: 'Toggle', face: () => 'toggle', ports: 1, options: {}, begins: {},
    gives: () => ({ base: 'boolean' }),
    evaluate: (_, __, held) => held!,
    memory: { holds: 'result', start: () => true, next: ([v], _, held) => (v ? !held : held!), delayed: () => ({ base: 'boolean' }) },
    cpp: {
      fields: () => [{ name: 'state', type: 'bool', start: 'true' }, { name: 'turned', type: 'bool', start: 'false' }],
      lines: (_, gives, field) => [`${gives} = ${field('state')};`],
      after: ([v], field) => [`${field('turned')} = ${v};`, `if (${field('turned')}) { ${field('state')} = !${field('state')}; }`],
    },
    need: 'logic-element-toggle', controls: {}, help: { text: 'Turns at each true value.' }, cases: [],
  };
  const extra = new Map<string, unknown>([['ceiling', ceiling], ['toggle', toggle], ['floor', floor]]);
  return { ...real, definitionOf: (e: { kind: string }) => extra.get(e.kind) ?? real.definitionOf(e) };
});

const made = (kind: string, more: object = {}) => ({ kind, ...more }) as never;

const LOGIC = build(
  { a: 'int16[3]', go: 'boolean' },
  {
    low: [made('ceiling', { value: ['5', '-2', '300'] }), 'a'],
    same: [made('ceiling', { value: ['5'] }), 'a'],
    differs: [{ kind: 'compare', op: '!=' }, 'low', 'same'],
    high: [made('floor', { value: ['4', '40', '-7'] }), 'a'],
    raised: [{ kind: 'compare', op: '!=' }, 'high', 'a'],
    t: [made('toggle'), 'go'],
    // Each reads the other: the toggle breaks the loop.
    next: [{ kind: 'XOR', inputs: 2 }, 't2', 'go'], t2: [made('toggle'), 'next'],
    zero: [{ kind: 'constant', type: typeOf('int16'), value: ['0'] }],
    unused: [{ kind: 'compare', op: '>' }, 'zero', 'zero'],
  },
  { v: ['boolean[3]', 'raised'], y: ['boolean[3]', 'differs'], z: ['boolean', 't'], w: ['boolean', 't2'] },
);

describe.skipIf(!there)('an element that the generator has never seen', () => {
  it('gives what the evaluator gives', { timeout: 300_000 }, async () => {
    const inputs = Array.from({ length: 40 }, (_, i) => ({ a: [i, -i, i * 20], go: i % 3 !== 0 }));
    const { files, made: main } = programOf([{ name: 'made_up', logic: LOGIC, dt: 1 }], (p) => [{ rows: evaluate(p, 1, inputs), restart: 7 }]);
    expect(files['icd_blocks/made_up.cpp']).toContain('// Ceiling "low"');
    expect(await differences(files, main)).toEqual([]);
  });
});
