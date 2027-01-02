import { wrapping } from '../cpp';
import { operation } from '../families';
import { isInteger } from '../values';

/** Port 1 with the other sign. */
export const negate = operation({ kind: 'negate', name: 'Negate', face: '−x' }, 1, {
  float: (a) => -a,
  whole: (a) => -a,
  cpp: (a, _, type) => (isInteger(type) ? wrapping(type, [a], (x) => `0U - ${x}`) : `(-${a})`),
});
