import type { Comparison, ElementOptions, Gate, Logic } from '../../../src/core/blocks/logic/types';
import { build, typeOf } from './build';

/** Diagrams of several elements. Each belongs to the trace with its name in test/fixtures/blocks/traces/logic. One element by itself has its cases in its definition. */

const gate = (kind: Gate, ...fed: string[]): [ElementOptions, ...string[]] => [{ kind, inputs: fed.length }, ...fed];
const is = (op: Comparison, a: string, b: string): [ElementOptions, ...string[]] => [{ kind: 'compare', op }, a, b];
const number = (type: string, value: string): [ElementOptions] => [{ kind: 'constant', type: typeOf(type), value: [value] }];

export const faultMonitor = build(
  { a: 'float64 deg', b: 'float64 deg', reset: 'boolean' },
  {
    diff: [{ kind: 'subtract' }, 'a', 'b'], size: [{ kind: 'abs' }, 'diff'], limit: number('float64 deg', '5'),
    over: is('>', 'size', 'limit'), held: [{ kind: 'on-delay', time: { value: 2, unit: 's' } }, 'over'], fault: [{ kind: 'latch' }, 'held', 'reset'],
  },
  { over_now: ['boolean', 'over'], fault_out: ['boolean', 'fault'] },
);

export const DIAGRAMS: Record<string, Logic> = {
  'compare-vector-with-limit': build({ v: 'float64[3]', limit: 'float64' }, { c: is('>', 'v', 'limit'), any: gate('OR', 'c') }, { each: ['boolean[3]', 'c'], one: ['boolean', 'any'] }),
  'unit-delay-loop': build({ run: 'boolean' }, { flip: gate('XOR', 'last', 'run'), last: [{ kind: 'unit-delay', type: typeOf('boolean'), start: 'false' }, 'flip'] }, { y: ['boolean', 'flip'] }),
  'guard-nan': build({ a: 'float64', b: 'float64' }, {
    diff: [{ kind: 'subtract' }, 'a', 'b'], size: [{ kind: 'abs' }, 'diff'], limit: number('float64', '5'), over: is('>', 'size', 'limit'),
    nan: is('!=', 'diff', 'diff'), bad: gate('OR', 'over', 'nan'),
  }, { without: ['boolean', 'over'], guarded: ['boolean', 'bad'] }),
  'guard-overflow': build({ a: 'int8', b: 'int8' }, {
    diff: [{ kind: 'subtract' }, 'a', 'b'], size: [{ kind: 'abs' }, 'diff'], most: number('int8', '100'), over: is('>', 'size', 'most'),
    least: number('int8', '-100'), above: is('>', 'diff', 'most'), below: is('<', 'diff', 'least'),
    zero: number('int8', '0'), a_neg: is('<', 'a', 'zero'), b_neg: is('<', 'b', 'zero'), diff_neg: is('<', 'diff', 'zero'),
    unlike: gate('XOR', 'a_neg', 'b_neg'), turned: gate('XOR', 'a_neg', 'diff_neg'), overflow: gate('AND', 'unlike', 'turned'),
    bad: gate('OR', 'above', 'below', 'overflow'),
  }, { without: ['boolean', 'over'], guarded: ['boolean', 'bad'] }),
  'fault-monitor': faultMonitor,
};
