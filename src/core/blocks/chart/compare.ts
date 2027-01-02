import type { Comparison } from './condition';

/**
 * What a comparison gives when a side is NaN. This is an OPEN QUESTION to the owner (#426). The answer is the constant below
 * and nothing else: both answers are built and tested.
 * - `ieee`: as C++ does it. Every comparison is false, but != is true.
 * - `false`: every comparison is false, != too.
 */
export type NanRule = 'ieee' | 'false';

export const NAN_RULE: NanRule = 'ieee';

/** The only place where a chart compares two values (R24, R25). */
export function compare(op: Comparison, a: number, b: number, nan: NanRule = NAN_RULE): boolean {
  if (Number.isNaN(a) || Number.isNaN(b)) return nan === 'ieee' && op === '!=';
  switch (op) {
    case '==': return a === b;
    case '!=': return a !== b;
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
  }
}
