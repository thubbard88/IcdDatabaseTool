import { between, literal } from '../cpp';
import { type Definition, FIRST_NEED } from '../definition';
import { NAN_GOES_ON } from '../families';
import { notNumber, sized } from '../shapeRules';
import { arithmetic, type Operation, typeName, written, writtenAt } from '../values';

const product: Operation = { float: (a, b) => a * b, whole: (a, b) => a * b, cpp: between('*') };

/** The constant has no unit, so the result keeps the unit of what goes in. */
export const multiply: Definition<{ kind: 'multiply'; value: readonly string[] }> = {
  kind: 'multiply', group: 'Arithmetic', name: 'Multiply by a constant', face: ({ value }) => `× ${value.length === 1 ? value[0] : `[${value.join(', ')}]`}`,
  ports: 1,
  noPort: (at) => (at === 2 ? 'cannot multiply two signals. Use a code block for that.' : undefined),
  // Whether the type can hold it, and whether there is one for each place, is known only when the line is there.
  options: { value: ({ value }) => (Array.isArray(value) && value.length ? undefined : 'needs a constant.') },
  gives: (fed, { value }, it) => notNumber(it, fed)
    ?? (value.some((v) => written(fed[0].base, v) === undefined) ? `${it} has a constant that ${typeName(fed[0].base)} cannot hold.` : undefined)
    ?? (value.length !== 1 && value.length !== fed[0].length ? `${it} has ${value.length} constants, and ${fed[0].name} is not a vector of ${value.length}. Give one constant, or one for each place.` : undefined)
    ?? sized(fed, fed[0]),
  evaluate: ([a], { options, types, place }) => arithmetic(product, types[0], a, writtenAt(types[0], options.value, place)),
  cpp: {
    own: ({ options, types, place }) => literal(types[0], writtenAt(types[0], options.value, place)),
    expression: ([a], { types }, own) => product.cpp(a, own, types[0]),
  },
  need: FIRST_NEED,
  begins: { value: ['1'] },
  controls: { value: { label: 'Constant' } },
  help: {
    text: 'Port 1 × a constant. The constant has the type of port 1 and no unit, so the result keeps the type and the unit. Two signals cannot be multiplied: that is a code block.',
    formula: 'a × constant',
    limits: `${NAN_GOES_ON} Integers wrap around: in int8, 100 × 3 gives 44. Use a wider type.`,
  },
  cases: [
    {
      says: 'Values of float64, also too large ones and a NaN', options: { value: ['2.5'] }, in: ['float64'], out: 'float64',
      rows: ['1.5 | 3.75', '-4 | -10', '0.1 | 0.25', '1.7e308 | inf', '1 | 2.5', 'nan | nan', '-inf | -inf'],
    },
    {
      says: 'Each result is rounded to float32', options: { value: ['3'] }, in: ['float32'], out: 'float32',
      rows: ['1.5 | 4.5', '16777216 | 50331648', '3.4028234663852886e38 | inf'],
    },
    {
      says: 'Integers with a sign wrap around', options: { value: ['3'] }, in: ['int8'], out: 'int8',
      rows: ['5 | 15', '100 | 44', '-128 | -128'],
    },
    {
      says: 'Integers without a sign wrap around', options: { value: ['3'] }, in: ['uint8'], out: 'uint8',
      rows: ['5 | 15', '3 | 9', '200 | 88'],
    },
    // 9 × 0.100000001490116 = 0.900000013411045. Nearest: 0.90000003576. With 0.1 itself it would be 0.89999997616.
    {
      says: 'The constant is rounded to the type', options: { value: ['0.1'] }, in: ['float32'], out: 'float32',
      rows: ['0.1 | 0.010000000707805157', '9 | 0.9000000357627869', '1 | 0.10000000149011612', '1.0000001192092896 | 0.10000001639127731'],
    },
    {
      // 4294967295² = 18446744065119617025, which a float64 cannot hold. Modulo 2³² it is 1.
      says: 'A product is exact before it wraps', options: { value: ['4294967295'] }, in: ['uint32'], out: 'uint32',
      rows: ['4294967295 | 1', '2 | 4294967294'],
    },
    { says: 'A vector and one constant', options: { value: ['2'] }, in: ['int16[3]'], out: 'int16[3]', rows: ['[10,20,30] | [20,40,60]'] },
    { says: 'A vector and a constant for each place', options: { value: ['1', '2', '-3'] }, in: ['int16[3]'], out: 'int16[3]', rows: ['[10,20,30] | [10,40,-90]'] },
  ],
};
