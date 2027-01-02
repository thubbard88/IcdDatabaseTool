import type { Comparison, Scalar } from '../logic/basics';
import { compareNan } from '../logic/values';

/**
 * The only place where a chart compares two values (R24, R25). Both have the same type, and an enumeration is its number.
 * What a NaN gives is said once for charts and logic, in compareNan.
 */
export function compare(op: Comparison, a: Scalar, b: Scalar): boolean {
  if (Number.isNaN(a) || Number.isNaN(b)) return compareNan(op);
  switch (op) {
    case '==': return a === b;
    case '!=': return a !== b;
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
  }
}
