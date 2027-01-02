import { type Definition, FIRST_NEED } from '../definition';
import { booleans } from '../shapeRules';

/** The number of ports is left out, or 1. */
export const not: Definition<{ kind: 'NOT'; inputs?: number }> = {
  kind: 'NOT', group: 'Gates', name: 'NOT', face: () => 'NOT',
  ports: 1,
  options: { inputs: ({ inputs }) => (inputs === undefined || inputs === 1 ? undefined : 'always has one port.') },
  gives: (fed, _, it) => booleans(fed, it),
  evaluate: (v) => !v[0],
  cpp: { expression: ([a]) => `(!${a})` },
  need: FIRST_NEED,
  begins: {},
  controls: { inputs: { label: 'Number of ports' } },
  help: {
    text: 'The opposite of the value.',
    formula: 'NOT a',
    limits: 'It always has one port. A vector gives a vector of the same length, and never one value for all of it.',
  },
  cases: [
    { says: 'One value', options: {}, in: ['boolean'], out: 'boolean', rows: ['0 | 1', '1 | 0'] },
    { says: 'A vector', options: { inputs: 1 }, in: ['boolean[3]'], out: 'boolean[3]', rows: ['[0,0,0] | [1,1,1]', '[1,0,1] | [0,1,0]', '[1,1,1] | [0,0,0]'] },
  ],
};
