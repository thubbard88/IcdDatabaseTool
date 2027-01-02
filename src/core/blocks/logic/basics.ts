/** Values, and what a line of a logic diagram carries (#448). The definitions of the elements rest on these. */

export type IntegerType = 'int8' | 'int16' | 'int32' | 'int64' | 'uint8' | 'uint16' | 'uint32' | 'uint64';
export type NumberType = 'float32' | 'float64' | IntegerType;
export type ValueType = 'boolean' | NumberType;

/** One value. A 64-bit integer is a bigint, because a number of JavaScript cannot hold all of them. */
export type Scalar = boolean | number | bigint;
export type Value = Scalar | readonly Scalar[];

/** What a line carries. Without a length it is one value, with a length it is a vector, also when the length is 1. */
export interface Shape { type: ValueType; length?: number; unit?: string }

export type Comparison = '==' | '!=' | '<' | '<=' | '>' | '>=';
