import type { Definition } from '../definition';
import { lengthProblem, notBoolean, pairProblem, sized } from '../shapeRules';

/** Port 1 chooses: true gives port 2, false gives port 3. */
export const select: Definition<{ kind: 'select' }> = {
  kind: 'select', group: 'Values', name: 'Select', face: () => 'select',
  ports: 3,
  options: {},
  gives: (fed, _, it) => notBoolean(it, fed.slice(0, 1)) ?? pairProblem(it, fed.slice(1)) ?? lengthProblem(it, fed) ?? sized(fed, fed[1]),
  evaluate: (v) => (v[0] ? v[1] : v[2]),
  cpp: { expression: ([s, a, b]) => `(${s} ? ${a} : ${b})` },
};
