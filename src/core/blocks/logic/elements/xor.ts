import { gate } from '../families';

/** True when an odd number are true. In C++, ^ on two bools gives an int of 0 or 1. */
export const xor = gate('XOR', (v) => v.filter((x) => x).length % 2 === 1, (v) => `static_cast<bool>(${v.join(' ^ ')})`);
