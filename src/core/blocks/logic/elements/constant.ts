import type { DataType, Scalar } from '../basics';
import { ACTIVE, FAILED, MODE } from '../cases';
import { literal } from '../cpp';
import { type At, type Definition, FIRST_NEED } from '../definition';
import { stated, typeWrong, valuesWrong } from '../shapeRules';
import { shown, unwritten, writtenAt } from '../values';

/** Without a value it is 0, false, or the value of an enumeration with the number 0. */
interface Options { kind: 'constant'; type: DataType; value?: readonly string[] }

const valueAt = ({ options: { type, value }, place }: At<Options>): Scalar => (value ? writtenAt(type.base, value, place) : unwritten(type.base)!);

export const constant: Definition<Options> = {
  kind: 'constant', group: 'Values', name: 'Constant', face: ({ type, value }) => (value ? shown(type, value) : 'not set'),
  ports: 0,
  options: {
    type: ({ type }) => typeWrong(type),
    value: ({ type, value }) => {
      if (typeWrong(type)) return undefined;
      if (value !== undefined) return valuesWrong(type, value);
      return unwritten(type.base) === undefined ? 'needs a value, because the enumeration has none with the number 0.' : undefined;
    },
  },
  gives: (_, { type }) => stated(type),
  evaluate: (_, at) => valueAt(at),
  cpp: { expression: (_, at) => literal(at.options.type.base, valueAt(at)) },
  need: FIRST_NEED,
  begins: { type: { base: 'float64' }, value: ['0'] },
  controls: { type: { label: 'Type and unit' }, value: { label: 'Value' } },
  help: {
    text: 'Its value, the same at every step. It can be a number, true or false, a value of an enumeration, or a vector of them.',
    limits: 'A value that the type cannot hold is refused, and so is one that is not finite. A float32 takes the nearest value. Where no value is set, it is 0 or false.',
  },
  cases: [
    { says: 'A boolean', options: { type: { base: 'boolean' }, value: ['true'] }, in: [], out: 'boolean', rows: ['| 1', '| 1'] },
    { says: 'The float32 nearest to 0.1', options: { type: { base: 'float32' }, value: ['0.1'] }, in: [], out: 'float32', rows: ['| 0.10000000149011612'] },
    { says: 'The smallest int64', options: { type: { base: 'int64' }, value: ['-9223372036854775808'] }, in: [], out: 'int64', rows: ['| -9223372036854775808'] },
    { says: 'A vector with a value for each place', options: { type: { base: 'int8', length: 3 }, value: ['1', '2', '3'] }, in: [], out: 'int8[3]', rows: ['| [1,2,3]'] },
    { says: 'A vector with one value for all places', options: { type: { base: 'int8', length: 3 }, value: ['7'] }, in: [], out: 'int8[3]', rows: ['| [7,7,7]'] },
    { says: 'Values of an enumeration', options: { type: { base: MODE, length: 2 }, value: [ACTIVE, FAILED] }, in: [], out: 'Mode[2]', rows: ['| [1,4]'] },
    { says: 'No value is set', options: { type: { base: 'float64' } }, in: [], out: 'float64', rows: ['| 0'] },
  ],
};
