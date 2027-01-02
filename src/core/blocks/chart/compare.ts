import type { Comparison } from './condition';

/**
 * The only place where a chart compares two values (R24, R25). With NaN it is as in C++: every comparison is false, and only
 * != is true. The owner decided this on 2027-01-01, for the time being. Another answer would change this function and no other.
 */
export function compare(op: Comparison, a: number, b: number): boolean {
  switch (op) {
    case '==': return a === b;
    case '!=': return a !== b;
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
  }
}
