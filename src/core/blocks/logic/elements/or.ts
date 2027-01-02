import { gate } from '../families';

/** True when at least one is true. */
export const or = gate('OR', (v) => v.some((x) => x), (v) => `(${v.join(' || ')})`);
