import type { Comparison, Scalar, ValueType } from '../basics';
import { literal } from '../cpp';
import type { Definition } from '../definition';
import { lengthProblem, notNumber, pairProblem, sized } from '../shapeRules';
import { compareNan, isFloat, rounded, written } from '../values';

const COMPARISONS: Record<Comparison, (a: Scalar, b: Scalar) => boolean> = {
  '==': (a, b) => a === b, '!=': (a, b) => a !== b, '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b,
};

/** The tolerance is for == and != on floating point only, in the unit of the values. */
export const compare: Definition<{ kind: 'compare'; op: Comparison; tolerance?: number }> = {
  kind: 'compare', group: 'Comparison', name: 'Comparison', face: ({ op }) => op,
  ports: 2,
  options: {
    op: ({ op }) => (Object.hasOwn(COMPARISONS, op) ? undefined : 'has no comparison that is known. Use ==, !=, <, <=, > or >=.'),
    tolerance: ({ op, tolerance }) => {
      if (tolerance === undefined || !Object.hasOwn(COMPARISONS, op)) return undefined;
      if (op !== '==' && op !== '!=') return 'has a tolerance. Only == and != can have one.';
      return Number.isFinite(tolerance) && tolerance >= 0 ? undefined : 'needs a tolerance of 0 or more.';
    },
  },
  gives: (fed, { tolerance }, it) => notNumber(it, fed) ?? pairProblem(it, fed) ?? lengthProblem(it, fed)
    ?? (tolerance === undefined ? undefined : !isFloat(fed[0].type) ? `${it} has a tolerance. Only float32 and float64 can have one.`
      : written(fed[0].type, tolerance) === undefined ? `${it} has a tolerance that ${fed[0].type} cannot hold.` : undefined)
    ?? sized(fed, { type: 'boolean' }),
  evaluate: ([a, b], { options, types }) => result(options.op, types[0], a, b, options.tolerance),
  cpp: {
    // C++ gives for a NaN what compareNan says: != is true, and all others are false.
    expression: ([a, b], { options: { op, tolerance }, types }) => {
      if (!tolerance) return `(${a} ${op} ${b})`;
      const near = `(${a} == ${b} || std::fabs(${a} - ${b}) <= ${literal(types[0], written(types[0], tolerance)!)})`;
      return op === '==' ? near : `(!${near})`;
    },
  },
};

function result(op: Comparison, type: ValueType, a: Scalar, b: Scalar, tolerance: number | undefined): boolean {
  if (Number.isNaN(a) || Number.isNaN(b)) return compareNan(op);
  if (!tolerance) return COMPARISONS[op](a, b);
  // Equal first: two values that are both infinite have no difference that is a number.
  const near = a === b || Math.abs(rounded(type, (a as number) - (b as number))) <= (written(type, tolerance) as number);
  return op === '==' ? near : !near;
}
