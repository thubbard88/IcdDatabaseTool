import type { Scalar, Value } from '../../../src/core/blocks/logic/types';

/** The reader of traces and of case rows is in the core (#450). */
export { readLogicTrace, rowsOf } from '../../../src/core/blocks/logic/rows';

/** The value at one place. One value that goes with a vector is used for each place. */
export const atPlace = (v: Value, place: number): Scalar => (Array.isArray(v) ? v[place] : v as Scalar);
