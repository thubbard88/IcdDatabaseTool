import { oneOf } from '../cpp';
import { NAN_GOES_ON, operation } from '../families';

/** Math.min gives a NaN when one of the two is a NaN, so a NaN always arrives at the comparison. */
export const min = operation({
  kind: 'min', name: 'Min', face: 'min',
  help: {
    text: 'The smaller of port 1 and port 2. The result keeps the type and the unit.',
    formula: 'min(a, b)',
    limits: NAN_GOES_ON,
  },
  cases: [
    {
      says: 'Values of float64, also infinite ones and a NaN', options: {}, in: ['float64', 'float64'], out: 'float64',
      rows: ['1.5 2 | 1.5', '-4 1 | -4', '0.1 0.2 | 0.1', '1.7e308 1.7e308 | 1.7e308', '1 2 | 1', 'nan 1 | nan', '1 nan | nan', 'inf 1 | 1', '-inf 1 | -inf', 'nan -inf | nan'],
    },
    {
      says: 'Values of float32', options: {}, in: ['float32', 'float32'], out: 'float32',
      rows: ['1.5 2 | 1.5', '16777216 1 | 1', '3.4028234663852886e38 3.4028234663852886e38 | 3.4028234663852886e38'],
    },
    {
      says: 'Integers with a sign', options: {}, in: ['int8', 'int8'], out: 'int8',
      rows: ['5 -3 | -3', '100 100 | 100', '-128 1 | -128'],
    },
    {
      says: 'Integers without a sign', options: {}, in: ['uint8', 'uint8'], out: 'uint8',
      rows: ['5 3 | 3', '3 5 | 3', '200 100 | 100'],
    },
  ],
}, 2, {
  float: Math.min,
  whole: (a, b) => (a < b ? a : b),
  cpp: oneOf('<'),
});
