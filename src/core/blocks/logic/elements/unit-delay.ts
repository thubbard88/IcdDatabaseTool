import type { DataType } from '../basics';
import { ACTIVE, MODE } from '../cases';
import { cppType, literal } from '../cpp';
import { type Definition, FIRST_NEED } from '../definition';
import { cannotHold, carries, stated, typeWrong } from '../shapeRules';
import { shown, unwritten, written } from '../values';

/** Without a start value it begins with 0, false, or the value of an enumeration with the number 0. */
interface Options { kind: 'unit-delay'; type: DataType; start?: string }

const first = ({ type: { base }, start }: Options) => (start === undefined ? unwritten(base) : written(base, start));

/** What arrived at the step before. It states what it carries, so that the types in a loop are known without guessing. */
export const unitDelay: Definition<Options> = {
  kind: 'unit-delay', group: 'Memory and time', name: 'Unit delay', face: ({ type, start }) => `1 step${start === undefined ? '' : `, starts ${shown(type, [start])}`}`,
  ports: 1,
  options: {
    type: ({ type }) => typeWrong(type),
    start: (o) => {
      if (typeWrong(o.type) || first(o) !== undefined) return undefined;
      return o.start === undefined ? 'needs a start value, because the enumeration has none with the number 0.' : cannotHold(o.type.base).replace('a value', 'a start value');
    },
  },
  gives: (fed, { type }, it) => carries(it, type, fed[0]) ?? stated(type),
  evaluate: (_, __, held) => held!,
  memory: { holds: 'result', start: (options) => first(options)!, next: ([value]) => value, delayed: ({ type }) => stated(type) },
  cpp: {
    fields: ({ options }) => [{ name: 'before', type: cppType(options.type.base), start: literal(options.type.base, first(options)!) }],
    lines: (_, gives, field) => [`${gives} = ${field('before')};`],
    after: ([value], field) => [`${field('before')} = ${value};`],
  },
  need: FIRST_NEED,
  begins: { type: { base: 'boolean' } },
  controls: { type: { label: 'Type and unit' }, start: { label: 'Before the first step' } },
  help: {
    text: 'The value of the step before. A loop needs one. It states its type, length and unit, and what arrives has to be just that.',
    limits: 'At the first step it gives its start value, for each place of a vector. Without a start value that is 0 or false.',
  },
  cases: [
    { says: 'A boolean that begins with true', options: { type: { base: 'boolean' }, start: 'true' }, in: ['boolean'], out: 'boolean', rows: ['0 | 1', '1 | 0', '0 | 1', '0 | 0'] },
    { says: 'A number that begins with 7', options: { type: { base: 'int32' }, start: '7' }, in: ['int32'], out: 'int32', rows: ['7 | 7', '7 | 7', '8 | 7', '8 | 8'] },
    { says: 'A vector: one start value, and then each place by itself', options: { type: { base: 'int8', length: 2 }, start: '5' }, in: ['int8[2]'], out: 'int8[2]', rows: ['[1,2] | [5,5]', '[3,-4] | [1,2]', '[0,0] | [3,-4]', '[9,9] | [0,0]'] },
    { says: 'An enumeration that begins with Active', options: { type: { base: MODE }, start: ACTIVE }, in: ['Mode'], out: 'Mode', rows: ['4 | 1', '0 | 4', '0 | 0'] },
    { says: 'No start value is set', options: { type: { base: 'float64' } }, in: ['float64'], out: 'float64', rows: ['1.5 | 0', 'nan | 1.5', '2 | nan'] },
  ],
};
