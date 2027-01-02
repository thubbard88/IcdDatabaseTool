import { operation } from '../families';

/** The size of port 1, without its sign. */
export const abs = operation({ kind: 'abs', name: 'Abs', face: '|x|' }, 1, {
  float: (a) => Math.abs(a),
  whole: (a) => (a < 0n ? -a : a),
});
