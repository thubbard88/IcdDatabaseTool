import { gate } from '../families';

/** True when all are true. */
export const and = gate('AND', (v) => v.every((x) => x), (v) => `(${v.join(' && ')})`);
