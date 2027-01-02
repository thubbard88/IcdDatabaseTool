import type { Definition } from '../definition';
import { booleans } from '../shapeRules';

/** The number of ports is left out, or 1. */
export const not: Definition<{ kind: 'NOT'; inputs?: number }> = {
  kind: 'NOT', group: 'Gates', name: 'NOT', face: () => 'NOT',
  ports: 1,
  options: { inputs: ({ inputs }) => (inputs === undefined || inputs === 1 ? undefined : 'always has one port.') },
  gives: (fed, _, it) => booleans(fed, it),
  evaluate: (v) => !v[0],
  cpp: { expression: ([a]) => `(!${a})` },
};
