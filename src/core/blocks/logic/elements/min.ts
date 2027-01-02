import { oneOf } from '../cpp';
import { operation } from '../families';

/** The smaller one. Math.min gives a NaN when one of the two is a NaN, so a NaN always arrives at the comparison. */
export const min = operation({ kind: 'min', name: 'Min', face: 'min' }, 2, {
  float: Math.min,
  whole: (a, b) => (a < b ? a : b),
  cpp: oneOf('<'),
});
