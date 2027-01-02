import { type Definition, FIRST_NEED } from '../definition';
import { lengthProblem, notBoolean, pairProblem, sized } from '../shapeRules';

export const select: Definition<{ kind: 'select' }> = {
  kind: 'select', group: 'Values', name: 'Select', face: () => 'select',
  ports: 3,
  portNames: ['choice', 'when true', 'when false'],
  options: {},
  gives: (fed, _, it) => notBoolean(it, fed.slice(0, 1)) ?? pairProblem(it, fed.slice(1)) ?? lengthProblem(it, fed) ?? sized(fed, fed[1]),
  evaluate: (v) => (v[0] ? v[1] : v[2]),
  cpp: { expression: ([s, a, b]) => `(${s} ? ${a} : ${b})` },
  need: FIRST_NEED,
  begins: {},
  controls: {},
  help: {
    text: 'Port 2 when port 1 is true, and port 3 when it is false. Ports 2 and 3 have the same type and unit. They can be numbers, booleans or enumerations.',
    formula: 'choice ? a : b',
    limits: 'A NaN is handed on like any other value.',
  },
  cases: [
    { says: 'Booleans', options: {}, in: ['boolean', 'boolean', 'boolean'], out: 'boolean', rows: ['0 0 0 | 0', '0 0 1 | 1', '0 1 0 | 0', '0 1 1 | 1', '1 0 0 | 0', '1 0 1 | 0', '1 1 0 | 1', '1 1 1 | 1'] },
    { says: 'Numbers', options: {}, in: ['boolean', 'float64', 'float64'], out: 'float64', rows: ['1 1.5 2 | 1.5', '0 1.5 2 | 2', '1 nan 2 | nan', '0 nan 2 | 2'] },
    { says: 'A vector: each place has its own choice, and port 3 one value for all places', options: {}, in: ['boolean[3]', 'int8[3]', 'int8'], out: 'int8[3]', rows: ['[1,0,1] [1,2,3] 9 | [1,9,3]', '[0,0,0] [1,2,3] 9 | [9,9,9]'] },
    { says: 'An enumeration', options: {}, in: ['boolean', 'Mode', 'Mode'], out: 'Mode', rows: ['1 1 4 | 1', '0 1 4 | 4'] },
  ],
};
