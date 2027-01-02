import { wrapping } from '../cpp';
import { NAN_GOES_ON, operation } from '../families';
import { isInteger } from '../values';

export const negate = operation({
  kind: 'negate', name: 'Negate', face: '−x',
  help: {
    text: 'Port 1 with the other sign. The result keeps the type and the unit.',
    formula: '−a',
    limits: `${NAN_GOES_ON} Integers wrap around: in int8, the negative of -128 is -128 again. In uint8, that of 5 is 251.`,
  },
  cases: [
    {
      says: 'Values of float64, also too large ones and a NaN', options: {}, in: ['float64'], out: 'float64',
      rows: ['1.5 | -1.5', '-4 | 4', '0.1 | -0.1', '1.7e308 | -1.7e308', '1 | -1', 'nan | nan'],
    },
    {
      says: 'Each result is rounded to float32', options: {}, in: ['float32'], out: 'float32',
      rows: ['1.5 | -1.5', '16777216 | -16777216', '3.4028234663852886e38 | -3.4028234663852886e38'],
    },
    {
      says: 'Integers with a sign wrap around', options: {}, in: ['int8'], out: 'int8',
      rows: ['5 | -5', '100 | -100', '-128 | -128'],
    },
    {
      says: 'Integers without a sign wrap around', options: {}, in: ['uint8'], out: 'uint8',
      rows: ['5 | 251', '3 | 253', '200 | 56'],
    },
    {
      says: 'At the limits of int16', options: {}, in: ['int16'], out: 'int16',
      rows: ['-32768 | -32768', '32767 | -32767'],
    },
    {
      says: 'At the limits of int32', options: {}, in: ['int32'], out: 'int32',
      rows: ['-2147483648 | -2147483648', '2147483647 | -2147483647'],
    },
    {
      says: 'At the limits of int64', options: {}, in: ['int64'], out: 'int64',
      rows: ['-9223372036854775808 | -9223372036854775808', '9223372036854775807 | -9223372036854775807'],
    },
    {
      says: 'At the limits of uint16', options: {}, in: ['uint16'], out: 'uint16',
      rows: ['0 | 0', '65535 | 1'],
    },
    {
      says: 'At the limits of uint32', options: {}, in: ['uint32'], out: 'uint32',
      rows: ['0 | 0', '4294967295 | 1'],
    },
    {
      says: 'At the limits of uint64', options: {}, in: ['uint64'], out: 'uint64',
      rows: ['0 | 0', '18446744073709551615 | 1'],
    },
  ],
}, 1, {
  float: (a) => -a,
  whole: (a) => -a,
  cpp: (a, _, type) => (isInteger(type) ? wrapping(type, [a], (x) => `0U - ${x}`) : `(-${a})`),
});
