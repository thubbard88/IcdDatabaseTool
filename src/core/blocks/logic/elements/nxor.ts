import { flags } from '../cases';
import { gate } from '../families';

export const nxor = gate({
  kind: 'NXOR',
  help: {
    text: 'True when an even number of values are true, and none is even too. It is the opposite of XOR, and does not ask whether all values are equal.',
    formula: 'NOT (a XOR b)',
  },
  cases: [
    {
      says: 'Two ports', options: { inputs: 2 }, in: flags(2), out: 'boolean',
      rows: ['0 0 | 1', '0 1 | 0', '1 0 | 0', '1 1 | 1'],
    },
    {
      says: 'One port with one value', options: { inputs: 1 }, in: flags(1), out: 'boolean',
      rows: ['0 | 1', '1 | 0'],
    },
    {
      says: 'Three ports', options: { inputs: 3 }, in: flags(3), out: 'boolean',
      rows: ['0 0 0 | 1', '0 0 1 | 0', '0 1 0 | 0', '0 1 1 | 1', '1 0 0 | 0', '1 0 1 | 1', '1 1 0 | 1', '1 1 1 | 0'],
    },
    {
      says: 'Eight ports: 0 to 8 true values, then some at other places', options: { inputs: 8 }, in: flags(8), out: 'boolean',
      rows: ['0 0 0 0 0 0 0 0 | 1', '1 0 0 0 0 0 0 0 | 0', '1 1 0 0 0 0 0 0 | 1', '1 1 1 0 0 0 0 0 | 0', '1 1 1 1 0 0 0 0 | 1', '1 1 1 1 1 0 0 0 | 0', '1 1 1 1 1 1 0 0 | 1', '1 1 1 1 1 1 1 0 | 0', '1 1 1 1 1 1 1 1 | 1', '0 0 0 0 0 0 0 1 | 0', '0 1 0 1 0 1 0 1 | 1', '0 1 1 0 0 0 0 1 | 0'],
    },
    {
      says: 'One port with a vector: one value for all of it', options: { inputs: 1 }, in: ['boolean[3]'], out: 'boolean',
      rows: ['[0,0,0] | 1', '[0,0,1] | 0', '[0,1,0] | 0', '[0,1,1] | 1', '[1,0,0] | 0', '[1,0,1] | 1', '[1,1,0] | 1', '[1,1,1] | 0'],
    },
    {
      says: 'A vector and a value: the value goes with each place', options: { inputs: 2 }, in: ['boolean[3]', 'boolean'], out: 'boolean[3]',
      rows: ['[0,0,1] 1 | [0,0,1]', '[0,0,1] 0 | [1,1,0]', '[1,1,1] 1 | [1,1,1]', '[0,0,0] 0 | [1,1,1]'],
    },
    {
      says: 'Two vectors: place by place', options: { inputs: 2 }, in: ['boolean[4]', 'boolean[4]'], out: 'boolean[4]',
      rows: ['[0,0,1,1] [0,1,0,1] | [1,0,0,1]'],
    },
  ],
}, (v) => v.filter((x) => x).length % 2 === 0, (v) => `(!static_cast<bool>(${v.join(' ^ ')}))`, { start: 'false', next: (so, x) => `(${so} != ${x})`, end: (so) => `(!${so})` });
