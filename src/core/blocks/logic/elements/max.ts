import { oneOf } from '../cpp';
import { operation } from '../families';

/** The larger one. Math.max gives a NaN when one of the two is a NaN, so a NaN always arrives at the comparison. */
export const max = operation({ kind: 'max', name: 'Max', face: 'max' }, 2, {
  float: Math.max,
  whole: (a, b) => (a > b ? a : b),
  cpp: oneOf('>'),
});
