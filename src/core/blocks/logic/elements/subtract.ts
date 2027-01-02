import { between } from '../cpp';
import { NAN_GOES_ON, operation } from '../families';

export const subtract = operation({
  kind: 'subtract', name: 'Subtract', face: '−',
  help: {
    text: 'Port 1 − port 2. The result keeps the type and the unit.',
    formula: 'a − b',
    limits: `${NAN_GOES_ON} So abs(a - b) > limit does not report a sensor that gives NaN. To find a NaN, compare the value with itself: a != a. Integers wrap around: in int8, 100 - (-100) gives -56, whose size is not above a limit of 100. In an unsigned type 3 - 5 gives a very large number. Use a wider type. Infinity minus infinity is a NaN.`,
  },
  cases: [
    {
      says: 'Values of float64, also too large ones and a NaN', options: {}, in: ['float64', 'float64'], out: 'float64',
      rows: ['1.5 2 | -0.5', '-4 1 | -5', '0.1 0.2 | -0.1', '1.7e308 1.7e308 | 0', '1 2 | -1', 'nan 1 | nan', '1 nan | nan', 'inf 1 | inf', 'inf inf | nan', '-inf inf | -inf'],
    },
    {
      says: 'Each result is rounded to float32', options: {}, in: ['float32', 'float32'], out: 'float32',
      rows: ['1.5 2 | -0.5', '16777216 1 | 16777215', '3.4028234663852886e38 3.4028234663852886e38 | 0'],
    },
    {
      says: 'Integers with a sign wrap around', options: {}, in: ['int8', 'int8'], out: 'int8',
      rows: ['5 -3 | 8', '100 100 | 0', '-128 1 | 127'],
    },
    {
      says: 'Integers without a sign wrap around', options: {}, in: ['uint8', 'uint8'], out: 'uint8',
      rows: ['5 3 | 2', '3 5 | 254', '200 100 | 100'],
    },
    {
      says: 'At the limits of int16', options: {}, in: ['int16', 'int16'], out: 'int16',
      rows: ['-32768 1 | 32767', '32767 -1 | -32768'],
    },
    {
      says: 'At the limits of int32', options: {}, in: ['int32', 'int32'], out: 'int32',
      rows: ['-2147483648 1 | 2147483647', '2147483647 -1 | -2147483648'],
    },
    {
      says: 'At the limits of int64', options: {}, in: ['int64', 'int64'], out: 'int64',
      rows: ['-9223372036854775808 1 | 9223372036854775807', '9223372036854775807 -1 | -9223372036854775808'],
    },
    {
      says: 'At the limits of uint16', options: {}, in: ['uint16', 'uint16'], out: 'uint16',
      rows: ['0 1 | 65535', '0 65535 | 1'],
    },
    {
      says: 'At the limits of uint32', options: {}, in: ['uint32', 'uint32'], out: 'uint32',
      rows: ['0 1 | 4294967295', '0 4294967295 | 1'],
    },
    {
      says: 'At the limits of uint64', options: {}, in: ['uint64', 'uint64'], out: 'uint64',
      rows: ['0 1 | 18446744073709551615', '0 18446744073709551615 | 1'],
    },
    {
      says: 'A vector and a value: the value goes with each place', options: {}, in: ['int16[3]', 'int16'], out: 'int16[3]',
      rows: ['[10,20,30] 5 | [5,15,25]'],
    },
  ],
}, 2, {
  float: (a, b) => a - b,
  whole: (a, b) => a - b,
  cpp: between('-'),
});
