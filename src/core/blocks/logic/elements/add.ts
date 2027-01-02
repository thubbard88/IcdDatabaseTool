import { between } from '../cpp';
import { operation } from '../families';

/** Port 1 + port 2. */
export const add = operation({ kind: 'add', name: 'Add', face: '+' }, 2, {
  float: (a, b) => a + b,
  whole: (a, b) => a + b,
  cpp: between('+'),
});
