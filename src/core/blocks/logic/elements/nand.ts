import { gate } from '../families';

/** True when at least one is false. */
export const nand = gate('NAND', (v) => v.some((x) => !x), (v) => `(!(${v.join(' && ')}))`);
