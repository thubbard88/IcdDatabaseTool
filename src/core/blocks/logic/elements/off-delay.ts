import { timeDelay } from '../families';

/** It starts as if the value had been false for long. */
export const offDelay = timeDelay({
  kind: 'off-delay', name: 'Off delay', face: 'off',
  help: {
    text: 'False when the value has been false for the whole time. True at once when the value is true, and then the time begins again.',
    limits: 'At the step of the change no time has passed: 2 s at 0.01 s are over 200 steps later. A time is rounded up to whole steps, and is never early. 0 s change nothing. Before something true has come, it is false. The block needs a rate.',
  },
  cases: [
    {
      says: '2 s are 4 steps of 0.5 s. A change just before the time is over begins it again', options: { time: { value: 2, unit: 's' } }, dt: 0.5, in: ['boolean'], out: 'boolean',
      rows: ['0 | 0', '1 | 1', '1 | 1', '1 | 1', '1 | 1', '0 | 1', '1 | 1', '1 | 1', '1 | 1', '1 | 1', '1 | 1', '1 | 1', '0 | 1', '0 | 1', '0 | 1', '0 | 1', '1 | 1', '0 | 1', '0 | 1', '0 | 1', '0 | 1', '0 | 0', '0 | 0'],
    },
    {
      says: '1 s is 3.33 steps of 0.3 s, so it takes 4', options: { time: { value: 1, unit: 's' } }, dt: 0.3, in: ['boolean'], out: 'boolean',
      rows: ['1 | 1', '1 | 1', '1 | 1', '1 | 1', '1 | 1', '0 | 1', '0 | 1', '0 | 1', '0 | 1', '0 | 0'],
    },
    {
      says: '0.5 s is 1 step of 0.5 s: one value alone is not enough', options: { time: { value: 0.5, unit: 's' } }, dt: 0.5, in: ['boolean'], out: 'boolean',
      rows: ['0 | 0', '1 | 1', '0 | 1', '1 | 1', '1 | 1', '0 | 1', '0 | 0'],
    },
    {
      says: 'A time of 0 s changes nothing', options: { time: { value: 0, unit: 's' } }, dt: 0.5, in: ['boolean'], out: 'boolean',
      rows: ['0 | 0', '1 | 1', '0 | 0'],
    },
    {
      says: 'A vector: each place has a time of its own. 1 s is 2 steps', options: { time: { value: 1, unit: 's' } }, dt: 0.5, in: ['boolean[2]'], out: 'boolean[2]',
      rows: ['[1,0] | [1,0]', '[1,1] | [1,1]', '[1,1] | [1,1]', '[0,1] | [1,1]', '[0,0] | [1,1]', '[0,0] | [0,1]', '[0,0] | [0,0]'],
    },
    { says: '20 ms are 2 steps of 0.01 s', options: { time: { value: 20, unit: 'ms' } }, dt: 0.01, in: ['boolean'], out: 'boolean', rows: ['0 | 0', '1 | 1', '0 | 1', '0 | 1', '0 | 0'] },
    { says: 'A time that is tiny against the step still takes one step', options: { time: { value: 1e-12, unit: 's' } }, dt: 1, in: ['boolean'], out: 'boolean', rows: ['0 | 0', '1 | 1', '1 | 1', '0 | 1', '0 | 0'] },
  ],
}, true, 'over');
