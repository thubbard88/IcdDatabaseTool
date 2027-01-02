import { wrapping } from '../cpp';
import { NAN_GOES_ON, operation } from '../families';
import { isInteger } from '../values';

export const abs = operation({
  kind: 'abs', name: 'Abs', face: '|x|',
  help: {
    text: 'The size of port 1, without its sign. The result keeps the type and the unit.',
    formula: '|a|',
    limits: `${NAN_GOES_ON} So abs(a - b) > limit does not report a sensor that gives NaN. To find a NaN, compare the value with itself: a != a. Integers wrap around: in int8, the size of -128 is -128 again, which is below every limit. Use a wider type.`,
  },
  cases: [
    {
      says: 'Values of float64, also infinite ones and a NaN', options: {}, in: ['float64'], out: 'float64',
      rows: ['1.5 | 1.5', '-4 | 4', '0.1 | 0.1', '1.7e308 | 1.7e308', '1 | 1', 'nan | nan', '-inf | inf'],
    },
    {
      says: 'Values of float32', options: {}, in: ['float32'], out: 'float32',
      rows: ['1.5 | 1.5', '16777216 | 16777216', '3.4028234663852886e38 | 3.4028234663852886e38'],
    },
    {
      says: 'Integers with a sign wrap around', options: {}, in: ['int8'], out: 'int8',
      rows: ['5 | 5', '100 | 100', '-128 | -128'],
    },
    {
      says: 'Integers without a sign stay as they are', options: {}, in: ['uint8'], out: 'uint8',
      rows: ['5 | 5', '3 | 3', '200 | 200'],
    },
    {
      says: 'At the limits of int16', options: {}, in: ['int16'], out: 'int16',
      rows: ['-32768 | -32768', '32767 | 32767'],
    },
    {
      says: 'At the limits of int32', options: {}, in: ['int32'], out: 'int32',
      rows: ['-2147483648 | -2147483648', '2147483647 | 2147483647'],
    },
    {
      says: 'At the limits of int64', options: {}, in: ['int64'], out: 'int64',
      rows: ['-9223372036854775808 | -9223372036854775808', '9223372036854775807 | 9223372036854775807'],
    },
    {
      says: 'At the limits of uint16', options: {}, in: ['uint16'], out: 'uint16',
      rows: ['65535 | 65535'],
    },
    {
      says: 'At the limits of uint32', options: {}, in: ['uint32'], out: 'uint32',
      rows: ['4294967295 | 4294967295'],
    },
    {
      says: 'At the limits of uint64', options: {}, in: ['uint64'], out: 'uint64',
      rows: ['18446744073709551615 | 18446744073709551615'],
    },
  ],
}, 1, {
  float: (a) => Math.abs(a),
  whole: (a) => (a < 0n ? -a : a),
  cpp: (a, _, type) => {
    if (!isInteger(type)) return `std::fabs(${a})`;
    return type.startsWith('u') ? a : `(${a} < 0 ? ${wrapping(type, [a], (x) => `0U - ${x}`)} : ${a})`;
  },
});
