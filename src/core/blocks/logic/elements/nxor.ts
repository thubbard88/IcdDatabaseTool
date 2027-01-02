import { gate } from '../families';

/** True when an even number are true. None is even too. */
export const nxor = gate('NXOR', (v) => v.filter((x) => x).length % 2 === 0, (v) => `(!static_cast<bool>(${v.join(' ^ ')}))`);
