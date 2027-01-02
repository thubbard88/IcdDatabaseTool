import type { BaseType, Comparison, DataType, Scalar } from '../basics';
import { ACTIVE, type ElementCase, MODE } from '../cases';
import { literal } from '../cpp';
import { type Definition, type Fed, FIRST_NEED } from '../definition';
import { lengthProblem, notNumber, pairProblem, sized, typeWrong, valuesWrong } from '../shapeRules';
import { compareNan, isEnumeration, isFloat, rounded, shown, typeName, written, writtenAt } from '../values';

const COMPARISONS: Record<Comparison, (a: Scalar, b: Scalar) => boolean> = {
  '==': (a, b) => a === b, '!=': (a, b) => a !== b, '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b,
};
const OPS = Object.keys(COMPARISONS) as Comparison[];
const isEquality = (op: Comparison) => op === '==' || op === '!=';

/** With `value` it compares its one port with that. `type` says what `value` and `tolerance` are, with their unit. */
interface Options { kind: 'compare'; op: Comparison; value?: readonly string[]; tolerance?: string; type?: DataType }

const hasNumber = ({ value, tolerance }: Options) => value !== undefined || tolerance !== undefined;

export const compare: Definition<Options> = {
  kind: 'compare', group: 'Comparison', name: 'Comparison', face: ({ op, value, type }) => (value && type ? `${op} ${shown(type, value)}` : op),
  ports: ({ value }) => (value === undefined ? 2 : 1),
  noPort: (at) => (at === 2 ? 'compares with the value that is written in it, so it has no port 2.' : undefined),
  options: {
    op: ({ op }) => (Object.hasOwn(COMPARISONS, op) ? undefined : 'has no comparison that is known. Use ==, !=, <, <=, > or >=.'),
    // Without a value and a tolerance it says nothing. It can be left over from one.
    type: (o) => (!hasNumber(o) ? undefined : o.type ? typeWrong(o.type) : 'needs the type of the value that is written in it.'),
    value: ({ type, value }) => (value === undefined || !type || typeWrong(type) ? undefined : valuesWrong(type, value)),
    tolerance: ({ op, type, tolerance }) => {
      if (tolerance === undefined || !Object.hasOwn(COMPARISONS, op)) return undefined;
      if (!isEquality(op)) return 'has a tolerance. Only == and != can have one.';
      if (!type || typeWrong(type)) return undefined;
      if (!isFloat(type.base)) return 'has a tolerance. Only float32 and float64 can have one.';
      const size = written('float64', tolerance);
      if (size === undefined || (size as number) < 0) return 'needs a tolerance of 0 or more.';
      return written(type.base, tolerance) === undefined ? `has a tolerance that ${type.base} cannot hold.` : undefined;
    },
  },
  gives: (fed, options, it) => notNumber(it, fed.filter((f) => !isEnumeration(f.base)))
    ?? (fed[1] && pairProblem(it, fed)) ?? orderProblem(it, fed[0], options.op) ?? (hasNumber(options) ? numberProblem(it, fed, options.type!) : undefined)
    ?? lengthProblem(it, fed) ?? sized(fed, { base: 'boolean' }),
  evaluate: ([a, b], { options, types, place }) => result(options, types[0], a, b ?? writtenAt(types[0], options.value!, place)),
  cpp: {
    own: ({ options: { value }, types, place }) => value && literal(types[0], writtenAt(types[0], value, place)),
    // C++ gives for a NaN what compareNan says: != is true, and all others are false.
    expression: ([a, second], { options: { op, tolerance }, types }, own) => {
      const b = second ?? own, size = tolerance === undefined ? 0 : written(types[0], tolerance)!;
      if (!size) return `(${a} ${op} ${b})`;
      const near = `(${a} == ${b} || std::fabs(${a} - ${b}) <= ${literal(types[0], size)})`;
      return op === '==' ? near : `(!${near})`;
    },
  },
  need: FIRST_NEED,
  controls: {
    op: { label: 'Comparison', choices: OPS },
    value: { label: 'Compare with' },
    tolerance: { label: 'Tolerance' },
    type: { label: 'Type and unit of the value' },
  },
  help: {
    text: 'Port 1 compared with port 2, or with a value that is written in the element. Both have the same type and unit. Two enumerations can only be equal or not equal.',
    formula: 'a == b, a != b, a < b, a <= b, a > b, a >= b. With a tolerance: |a − b| ≤ tolerance for ==, and the opposite for !=',
    limits: 'It is exact: in float64, 0.1 + 0.2 is not equal to 0.3. With a NaN only != is true. So abs(a - b) > limit does not report a sensor that gives NaN. To find a NaN, compare the value with itself: a != a is true only for a NaN. Integers wrap around before they are compared: in int8, 100 - (-100) gives -56. Use a wider type.',
  },
  cases: [
    ...six('Values of float64', 'float64', ['1 2 | 0 1 1 1 0 0', '2 2 | 1 0 0 1 0 1', '3 2 | 0 1 0 0 1 1', '0.30000000000000004 0.3 | 0 1 0 0 1 1', '-0 0 | 1 0 0 1 0 1', 'inf inf | 1 0 0 1 0 1', '-inf inf | 0 1 1 1 0 0']),
    ...six('With a NaN', 'float64', ['nan 1 | 0 1 0 0 0 0', '1 nan | 0 1 0 0 0 0', 'nan nan | 0 1 0 0 0 0', '1 1 | 1 0 0 1 0 1']),
    // 16777217 is not a float32. The nearest one is 16777216.
    ...six('Values of float32', 'float32', ['16777217 16777216 | 1 0 0 1 0 1', '0.1 0.2 | 0 1 1 1 0 0', '0.2 0.1 | 0 1 0 0 1 1']),
    ...six('At the limits of int16', 'int16', ['-32768 32767 | 0 1 1 1 0 0', '32767 32767 | 1 0 0 1 0 1', '32767 -32768 | 0 1 0 0 1 1']),
    // Two values that a float64 cannot tell apart.
    ...six('At the limit of uint64', 'uint64', ['18446744073709551614 18446744073709551615 | 0 1 1 1 0 0', '18446744073709551615 18446744073709551615 | 1 0 0 1 0 1', '18446744073709551615 18446744073709551614 | 0 1 0 0 1 1']),
    ...six('With a value that is written in it', 'float64', ['49.9 | 0 1 1 1 0 0', '50 | 1 0 0 1 0 1', '50.1 | 0 1 0 0 1 1', 'nan | 0 1 0 0 0 0'], ['50']),
    // The value is the float32 nearest to 0.1, as the port has it.
    ...six('A written value is rounded to the type', 'float32', ['0.1 | 1 0 0 1 0 1', '0.10000000149011612 | 1 0 0 1 0 1', '0.10000000894069672 | 0 1 0 0 1 1'], ['0.1']),
    ...six('An unsigned type and 0', 'uint8', ['0 | 1 0 0 1 0 1', '1 | 0 1 0 0 1 1'], ['0']),
    ...six('A large written value', 'uint64', ['18446744073709551614 | 0 1 1 1 0 0', '18446744073709551615 | 1 0 0 1 0 1'], ['18446744073709551615']),
    { says: 'A vector and a limit: the limit is used for each place', options: { op: '>' }, in: ['float64[3]', 'float64'], out: 'boolean[3]', rows: ['[1,2,3] 2 | [0,0,1]', '[1,2,2] 2 | [0,0,0]'] },
    { says: 'A vector and one written value', options: { op: '>', value: ['2'], type: { base: 'float64' } }, in: ['float64[3]'], out: 'boolean[3]', rows: ['[1,2,3] | [0,0,1]'] },
    { says: 'A vector and a written value for each place', options: { op: '>=', value: ['1', '2', '3'], type: { base: 'int8', length: 3 } }, in: ['int8[3]'], out: 'boolean[3]', rows: ['[0,0,0] | [0,0,0]', '[2,2,2] | [1,1,0]', '[3,3,3] | [1,1,1]'] },
    ...near('A tolerance of 0.5', '0.5', 'float64', ['1 1 | 1', '1 1.5 | 1', '1.5 1 | 1', '1 1.5000001 | 0', '1.5000001 1 | 0', 'inf inf | 1', 'inf -inf | 0', 'inf 1 | 0', 'nan 1 | 0', 'nan nan | 0']),
    // The difference in the first row is the float32 0.1, a little more than 0.1 itself. It is not over the tolerance.
    ...near('A tolerance is rounded to the type', '0.1', 'float32', ['0.1 0 | 1', '9 0 | 0', '1 -2.9802322387695312e-8 | 0', '1.0000001192092896 0 | 0']),
    // 1 + 2^-25 is over 1, but rounded to float32 the difference is just 1. The next float32 above 1 is over it.
    ...near('The difference is rounded to the type', '1', 'float32', ['0.1 0 | 1', '9 0 | 0', '1 -2.9802322387695312e-8 | 1', '1.0000001192092896 0 | 0']),
    ...near('A written value with a tolerance of 0.5', '0.5', 'float64', ['9.5 | 1', '10.5 | 1', '10.6 | 0', 'nan | 0'], ['10']),
    ...equal('Two enumerations. No value has the number 7', { }, ['Mode', 'Mode'], ['1 1 | 1', '1 4 | 0', '7 7 | 1', '7 0 | 0']),
    ...equal('An enumeration and the value Active', { value: [ACTIVE], type: { base: MODE } }, ['Mode'], ['0 | 0', '1 | 1', '4 | 0', '7 | 0']),
  ],
};

/** A number has an order. An enumeration has only the same value or another one. */
function orderProblem(it: string, { base, name }: Fed, op: Comparison): string | undefined {
  return isEnumeration(base) && !isEquality(op) ? `${it}: ${name} is ${typeName(base)}, which has no order. Use == or !=.` : undefined;
}

/** What is written was meant for one type and unit. After a change of the port it may mean something else, so it has to be looked at. */
function numberProblem(it: string, fed: readonly Fed[], type: DataType): string | undefined {
  const own = { ...type, name: 'what is written in it' };
  if (type.length !== undefined && !fed.some((f) => f.length === type.length)) return `${it}: ${own.name} is for a vector of ${type.length}, and no such vector arrives.`;
  return pairProblem(it, [own, fed[0]]);
}

function result({ op, tolerance }: Options, type: BaseType, a: Scalar, b: Scalar): boolean {
  if (Number.isNaN(a) || Number.isNaN(b)) return compareNan(op);
  if (tolerance === undefined) return COMPARISONS[op](a, b);
  // Equal first: two values that are both infinite have no difference that is a number.
  const near = a === b || Math.abs(rounded(type, (a as number) - (b as number))) <= (written(type, tolerance) as number);
  return op === '==' ? near : !near;
}

/** A case for each comparison. A row has one result for each, in the order == != < <= > >=. */
function six(says: string, type: 'float32' | 'float64' | 'int16' | 'uint8' | 'uint64', rows: readonly string[], value?: readonly string[]): ElementCase<Options>[] {
  return OPS.map((op, i) => ({
    says, options: { op, ...(value && { value, type: { base: type } }) }, in: value ? [type] : [type, type], out: 'boolean',
    rows: rows.map((row) => { const [fed, gives] = row.split(' | '); return `${fed} | ${gives.split(' ')[i]}`; }),
  }));
}
/** A case for ==, and one for != with the opposite results. */
function equal(says: string, options: Omit<Options, 'kind' | 'op'>, fed: readonly string[], rows: readonly string[]): ElementCase<Options>[] {
  return [
    { says, options: { op: '==', ...options }, in: fed, out: 'boolean', rows },
    { says, options: { op: '!=', ...options }, in: fed, out: 'boolean', rows: rows.map((r) => r.replace(/[01]$/, (x) => (x === '1' ? '0' : '1'))) },
  ];
}
function near(says: string, tolerance: string, type: 'float32' | 'float64', rows: readonly string[], value?: readonly string[]): ElementCase<Options>[] {
  return equal(says, { tolerance, type: { base: type }, ...(value && { value }) }, value ? [type] : [type, type], rows);
}
