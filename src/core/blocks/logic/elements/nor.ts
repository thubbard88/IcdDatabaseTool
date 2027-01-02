import { gate } from '../families';

/** True when none is true. */
export const nor = gate('NOR', (v) => !v.some((x) => x), (v) => `(!(${v.join(' || ')}))`);
