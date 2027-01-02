import { gate } from '../families';

/** True when an odd number are true. */
export const xor = gate('XOR', (v) => v.filter((x) => x).length % 2 === 1);
