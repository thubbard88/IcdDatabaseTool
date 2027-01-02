import { timeDelay } from '../families';

/** True when the value has been true for the whole time. False at once. */
export const onDelay = timeDelay({ kind: 'on-delay', name: 'On delay', face: 'on' }, false, 'begun');
