import { timeDelay } from '../families';

/** False when the value has been false for the whole time. True at once. It starts as if it had been false for long. */
export const offDelay = timeDelay({ kind: 'off-delay', name: 'Off delay', face: 'off' }, true, 'over');
