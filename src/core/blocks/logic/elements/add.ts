import { between } from '../cpp';
import { NAN_GOES_ON, operation } from '../families';

export const add = operation({
  kind: 'add', name: 'Add', face: '+',
  help: {
    text: 'Port 1 + port 2. The result keeps the type and the unit.',
    formula: 'a + b',
    limits: `${NAN_GOES_ON} Infinity plus minus infinity is a NaN. Integers wrap around: in int8, 100 + 100 gives -56. Use a wider type where a sum may be too large.`,
  },
  cases: [
    {
      says: 'Values of float64, also too large ones and a NaN', options: {}, in: ['float64', 'float64'], out: 'float64',
      rows: ['1.5 2 | 3.5', '-4 1 | -3', '0.1 0.2 | 0.30000000000000004', '1.7e308 1.7e308 | inf', '1 2 | 3', 'nan 1 | nan', '1 nan | nan', 'inf 1 | inf', 'inf -inf | nan'],
    },
    {
      says: 'Each result is rounded to float32', options: {}, in: ['float32', 'float32'], out: 'float32',
      rows: ['1.5 2 | 3.5', '16777216 1 | 16777216', '3.4028234663852886e38 3.4028234663852886e38 | inf'],
    },
    {
      says: 'Integers with a sign wrap around', options: {}, in: ['int8', 'int8'], out: 'int8',
      rows: ['5 -3 | 2', '100 100 | -56', '-128 1 | -127'],
    },
    {
      says: 'Integers without a sign wrap around', options: {}, in: ['uint8', 'uint8'], out: 'uint8',
      rows: ['5 3 | 8', '3 5 | 8', '200 100 | 44'],
    },
    {
      says: 'At the limits of int16', options: {}, in: ['int16', 'int16'], out: 'int16',
      rows: ['32767 1 | -32768', '-32768 -1 | 32767'],
    },
    {
      says: 'At the limits of int32', options: {}, in: ['int32', 'int32'], out: 'int32',
      rows: ['2147483647 1 | -2147483648', '-2147483648 -1 | 2147483647'],
    },
    {
      says: 'At the limits of int64', options: {}, in: ['int64', 'int64'], out: 'int64',
      rows: ['9223372036854775807 1 | -9223372036854775808', '-9223372036854775808 -1 | 9223372036854775807'],
    },
    {
      says: 'At the limits of uint16', options: {}, in: ['uint16', 'uint16'], out: 'uint16',
      rows: ['65535 1 | 0', '65535 65535 | 65534'],
    },
    {
      says: 'At the limits of uint32', options: {}, in: ['uint32', 'uint32'], out: 'uint32',
      rows: ['4294967295 1 | 0', '4294967295 4294967295 | 4294967294'],
    },
    {
      says: 'At the limits of uint64', options: {}, in: ['uint64', 'uint64'], out: 'uint64',
      rows: ['18446744073709551615 1 | 0', '18446744073709551615 18446744073709551615 | 18446744073709551614'],
    },
  ],
}, 2, {
  float: (a, b) => a + b,
  whole: (a, b) => a + b,
  cpp: between('+'),
});
