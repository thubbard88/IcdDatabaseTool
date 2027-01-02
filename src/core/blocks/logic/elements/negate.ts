import { operation } from '../families';

/** Port 1 with the other sign. */
export const negate = operation({ kind: 'negate', name: 'Negate', face: '−x' }, 1, {
  float: (a) => -a,
  whole: (a) => -a,
});
