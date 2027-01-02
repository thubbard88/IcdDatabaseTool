import type { Comparison, ElementOptions, Gate, Logic } from '../../../src/core/blocks/logic/types';
import { build } from './build';

/** The diagram that belongs to each trace in test/fixtures/blocks/traces/logic, by the name of the file. */
export interface Case { logic: Logic }

const gate = (kind: Gate, ...fed: string[]): [ElementOptions, ...string[]] => [{ kind, inputs: fed.length }, ...fed];
const is = (op: Comparison, a: string, b: string, tolerance?: number): [ElementOptions, ...string[]] => [{ kind: 'compare', op, ...(tolerance === undefined ? {} : { tolerance }) }, a, b];

/** Three gates of the same things: AND, OR and XOR, or NAND, NOR and NXOR. */
const three = (ins: Record<string, string>, out: string, kinds: [Gate, Gate, Gate] = ['AND', 'OR', 'XOR']) => {
  const fed = Object.keys(ins), names = kinds.map((k) => k.toLowerCase());
  return build(ins, Object.fromEntries(kinds.map((k, i) => [`g${i + 1}`, gate(k, ...fed)])), Object.fromEntries(names.map((n, i) => [n, [out, `g${i + 1}`] as [string, string]])));
};
const inverted = (ins: Record<string, string>, out: string) => three(ins, out, ['NAND', 'NOR', 'NXOR']);
const OPS: Record<string, Comparison> = { eq: '==', ne: '!=', lt: '<', le: '<=', gt: '>', ge: '>=' };
const six = (type: string) => build({ a: type, b: type }, Object.fromEntries(Object.entries(OPS).map(([n, op]) => [`c_${n}`, is(op, 'a', 'b')])), Object.fromEntries(Object.keys(OPS).map((n) => [n, ['boolean', `c_${n}`] as [string, string]])));
const near = (type: string) => build({ a: type, b: type }, { c1: is('==', 'a', 'b', 0.5), c2: is('!=', 'a', 'b', 0.5) }, { eq: ['boolean', 'c1'], ne: ['boolean', 'c2'] });
/** Each operation is compared with the value that the trace expects of it. */
const sums = (type: string, by: number | bigint) => build(
  { a: type, b: type, add: type, sub: type, neg: type, abs: type, min: type, max: type, mul: type },
  {
    e1: [{ kind: 'add' }, 'a', 'b'], e2: [{ kind: 'subtract' }, 'a', 'b'], e3: [{ kind: 'negate' }, 'a'], e4: [{ kind: 'abs' }, 'a'],
    e5: [{ kind: 'min' }, 'a', 'b'], e6: [{ kind: 'max' }, 'a', 'b'], e7: [{ kind: 'multiply', by }, 'a'],
    ...Object.fromEntries(['add', 'sub', 'neg', 'abs', 'min', 'max', 'mul'].map((n, i) => [`c${i}`, is('==', `e${i + 1}`, n)])),
  },
  Object.fromEntries(['add', 'sub', 'neg', 'abs', 'min', 'max', 'mul'].map((n, i) => [`${n}_ok`, ['boolean', `c${i}`] as [string, string]])),
);
const timed = (time: number) => build({ x: 'boolean' }, { d1: [{ kind: 'on-delay', time }, 'x'], d2: [{ kind: 'off-delay', time }, 'x'] }, { on: ['boolean', 'd1'], off: ['boolean', 'd2'] });

export const faultMonitor = build(
  { a: 'float64 deg', b: 'float64 deg', reset: 'boolean' },
  {
    diff: [{ kind: 'subtract' }, 'a', 'b'], size: [{ kind: 'abs' }, 'diff'], limit: [{ kind: 'constant', type: 'float64', value: 5, unit: 'deg' }],
    over: is('>', 'size', 'limit'), held: [{ kind: 'on-delay', time: 2 }, 'over'], fault: [{ kind: 'latch' }, 'held', 'reset'],
  },
  { over_now: ['boolean', 'over'], fault_out: ['boolean', 'fault'] },
);

const EIGHT = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

export const DIAGRAMS: Record<string, Case> = {
  'gates-one-scalar': { logic: three({ a: 'boolean' }, 'boolean') },
  'gates-two-scalars': { logic: three({ a: 'boolean', b: 'boolean' }, 'boolean') },
  'gates-three-scalars': { logic: three({ a: 'boolean', b: 'boolean', c: 'boolean' }, 'boolean') },
  'gates-one-vector': { logic: three({ v: 'boolean[3]' }, 'boolean') },
  'gates-vector-and-scalar': { logic: three({ v: 'boolean[3]', s: 'boolean' }, 'boolean[3]') },
  'gates-two-vectors': { logic: three({ v: 'boolean[4]', w: 'boolean[4]' }, 'boolean[4]') },
  'inverted-gates-one-scalar': { logic: inverted({ a: 'boolean' }, 'boolean') },
  'inverted-gates-two-scalars': { logic: inverted({ a: 'boolean', b: 'boolean' }, 'boolean') },
  'inverted-gates-three-scalars': { logic: inverted({ a: 'boolean', b: 'boolean', c: 'boolean' }, 'boolean') },
  'inverted-gates-one-vector': { logic: inverted({ v: 'boolean[3]' }, 'boolean') },
  'inverted-gates-vector-and-scalar': { logic: inverted({ v: 'boolean[3]', s: 'boolean' }, 'boolean[3]') },
  'inverted-gates-two-vectors': { logic: inverted({ v: 'boolean[4]', w: 'boolean[4]' }, 'boolean[4]') },
  'inverted-gates-eight-scalars': { logic: inverted(Object.fromEntries(EIGHT.map((n) => [n, 'boolean'])), 'boolean') },
  'not': { logic: build({ s: 'boolean', v: 'boolean[3]' }, { n1: [{ kind: 'NOT' }, 's'], n2: [{ kind: 'NOT' }, 'v'] }, { ns: ['boolean', 'n1'], nv: ['boolean[3]', 'n2'] }) },
  'xor-many': { logic: build(Object.fromEntries(EIGHT.map((n) => [n, 'boolean'])), { x1: gate('XOR', 'a'), x2: gate('XOR', 'a', 'b'), x3: gate('XOR', 'a', 'b', 'c'), x8: gate('XOR', ...EIGHT) }, { one: ['boolean', 'x1'], two: ['boolean', 'x2'], three: ['boolean', 'x3'], eight: ['boolean', 'x8'] }) },
  'xor-vector-of-eight': { logic: build({ v: 'boolean[8]' }, { x: gate('XOR', 'v') }, { y: ['boolean', 'x'] }) },
  'compare-float64': { logic: six('float64') },
  'compare-float32': { logic: six('float32') },
  'compare-int16': { logic: six('int16') },
  'compare-uint64': { logic: six('uint64') },
  'compare-nan-as-cpp': { logic: six('float64') },
  'compare-tolerance': { logic: near('float64') },
  'compare-vector-with-limit': { logic: build({ v: 'float64[3]', limit: 'float64' }, { c: is('>', 'v', 'limit'), any: gate('OR', 'c') }, { each: ['boolean[3]', 'c'], one: ['boolean', 'any'] }) },
  'select': { logic: build({ s: 'boolean', a: 'boolean', b: 'boolean' }, { q: [{ kind: 'select' }, 's', 'a', 'b'] }, { y: ['boolean', 'q'] }) },
  'select-vector': { logic: build({ s: 'boolean[3]', a: 'int8[3]', b: 'int8', want: 'int8[3]' }, { q: [{ kind: 'select' }, 's', 'a', 'b'], c: is('==', 'q', 'want') }, { ok: ['boolean[3]', 'c'] }) },
  'latch': { logic: build({ set: 'boolean', reset: 'boolean' }, { l1: [{ kind: 'latch' }, 'set', 'reset'], l2: [{ kind: 'latch', wins: 'set' }, 'set', 'reset'], l3: [{ kind: 'latch', start: true }, 'set', 'reset'] }, { reset_wins: ['boolean', 'l1'], set_wins: ['boolean', 'l2'], starts_true: ['boolean', 'l3'] }) },
  'latch-vector': { logic: build({ set: 'boolean[3]', reset: 'boolean' }, { l: [{ kind: 'latch' }, 'set', 'reset'] }, { y: ['boolean[3]', 'l'] }) },
  'edge-first-true': { logic: build({ x: 'boolean' }, { e1: [{ kind: 'edge', edge: 'rising' }, 'x'], e2: [{ kind: 'edge', edge: 'falling' }, 'x'], e3: [{ kind: 'edge', edge: 'both' }, 'x'] }, { rising: ['boolean', 'e1'], falling: ['boolean', 'e2'], both: ['boolean', 'e3'] }) },
  'edge-vector': { logic: build({ v: 'boolean[2]' }, { e: [{ kind: 'edge', edge: 'both' }, 'v'] }, { y: ['boolean[2]', 'e'] }) },
  'delay-whole-steps': { logic: timed(2) },
  'delay-rounded-up': { logic: timed(1) },
  'delay-zero': { logic: timed(0) },
  'delay-one-step': { logic: timed(0.5) },
  'delay-vector': { logic: build({ v: 'boolean[2]' }, { d1: [{ kind: 'on-delay', time: 1 }, 'v'], d2: [{ kind: 'off-delay', time: 1 }, 'v'] }, { on: ['boolean[2]', 'd1'], off: ['boolean[2]', 'd2'] }) },
  'unit-delay': { logic: build({ x: 'boolean', n: 'int32' }, { u1: [{ kind: 'unit-delay', type: 'boolean', start: true }, 'x'], u2: [{ kind: 'unit-delay', type: 'int32', start: 7 }, 'n'], c: is('==', 'u2', 'n') }, { before: ['boolean', 'u1'], same: ['boolean', 'c'] }) },
  'unit-delay-vector': { logic: build({ v: 'int8[2] ft', want: 'int8[2] ft' }, { u: [{ kind: 'unit-delay', type: 'int8', length: 2, unit: 'ft', start: 5 }, 'v'], c: is('==', 'u', 'want') }, { ok: ['boolean[2]', 'c'] }) },
  'unit-delay-loop': { logic: build({ run: 'boolean' }, { flip: gate('XOR', 'last', 'run'), last: [{ kind: 'unit-delay', type: 'boolean', start: false }, 'flip'] }, { y: ['boolean', 'flip'] }) },
  'constant': { logic: build({ a: 'int8' }, { k1: [{ kind: 'constant', type: 'boolean', value: true }], k2: [{ kind: 'constant', type: 'int8', value: [1, 2, 3] }], c: is('>=', 'a', 'k2') }, { yes: ['boolean', 'k1'], reached: ['boolean[3]', 'c'] }) },
  'arithmetic-float64': { logic: sums('float64', 2.5) },
  'arithmetic-float32': { logic: sums('float32', 3) },
  'float32-options': { logic: build({ a: 'float32', b: 'float32', product: 'float32' }, {
    k: [{ kind: 'constant', type: 'float32', value: 0.1 }], c1: is('==', 'a', 'k'), m: [{ kind: 'multiply', by: 0.1 }, 'a'], c2: is('==', 'm', 'product'), c3: is('==', 'a', 'b', 0.1), c4: is('==', 'a', 'b', 1),
  }, { is_constant: ['boolean', 'c1'], product_ok: ['boolean', 'c2'], near_tenth: ['boolean', 'c3'], near_one: ['boolean', 'c4'] }) },
  'arithmetic-int8-wrap': { logic: sums('int8', 3) },
  'arithmetic-uint8-wrap': { logic: sums('uint8', 3) },
  'arithmetic-vector': { logic: build({ v: 'int16[3]', s: 'int16', want: 'int16[3]' }, { d: [{ kind: 'subtract' }, 'v', 's'], c: is('==', 'd', 'want') }, { ok: ['boolean[3]', 'c'] }) },
  'guard-nan': { logic: build({ a: 'float64', b: 'float64' }, {
    diff: [{ kind: 'subtract' }, 'a', 'b'], size: [{ kind: 'abs' }, 'diff'], limit: [{ kind: 'constant', type: 'float64', value: 5 }], over: is('>', 'size', 'limit'),
    nan: is('!=', 'diff', 'diff'), bad: gate('OR', 'over', 'nan'),
  }, { without: ['boolean', 'over'], guarded: ['boolean', 'bad'] }) },
  'guard-overflow': { logic: build({ a: 'int8', b: 'int8' }, {
    diff: [{ kind: 'subtract' }, 'a', 'b'], size: [{ kind: 'abs' }, 'diff'], most: [{ kind: 'constant', type: 'int8', value: 100 }], over: is('>', 'size', 'most'),
    least: [{ kind: 'constant', type: 'int8', value: -100 }], above: is('>', 'diff', 'most'), below: is('<', 'diff', 'least'),
    zero: [{ kind: 'constant', type: 'int8', value: 0 }], a_neg: is('<', 'a', 'zero'), b_neg: is('<', 'b', 'zero'), diff_neg: is('<', 'diff', 'zero'),
    unlike: gate('XOR', 'a_neg', 'b_neg'), turned: gate('XOR', 'a_neg', 'diff_neg'), overflow: gate('AND', 'unlike', 'turned'),
    bad: gate('OR', 'above', 'below', 'overflow'),
  }, { without: ['boolean', 'over'], guarded: ['boolean', 'bad'] }) },
  'fault-monitor': { logic: faultMonitor },
};
