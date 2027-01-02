import { wrapping } from '../cpp';
import { operation } from '../families';
import { isInteger } from '../values';

/** The size of port 1, without its sign. */
export const abs = operation({ kind: 'abs', name: 'Abs', face: '|x|' }, 1, {
  float: (a) => Math.abs(a),
  whole: (a) => (a < 0n ? -a : a),
  cpp: (a, _, type) => {
    if (!isInteger(type)) return `std::fabs(${a})`;
    return type.startsWith('u') ? a : `(${a} < 0 ? ${wrapping(type, [a], (x) => `0U - ${x}`)} : ${a})`;
  },
});
