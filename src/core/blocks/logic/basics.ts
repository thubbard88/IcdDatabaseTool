/** Values, and what a line of a logic diagram carries (#448). The definitions of the elements rest on these. */

export type IntegerType = 'int8' | 'int16' | 'int32' | 'int64' | 'uint8' | 'uint16' | 'uint32' | 'uint64';
export type NumberType = 'float32' | 'float64' | IntegerType;
export type ValueType = 'boolean' | NumberType;

/** An enumeration with its values, as the stored BlockType has them. A line carries the number of a value. */
export interface Enumeration {
  /** Permanent. Two enumerations are the same when they have the same ID. */
  id: string;
  name: string;
  base: IntegerType;
  /** `number` is decimal text, as stored. Options name a value by its ID. */
  values: readonly { id: string; name: string; number: string }[];
}
export type BaseType = ValueType | Enumeration;

/** One value. A 64-bit integer is a bigint, because a number of JavaScript cannot hold all of them. */
export type Scalar = boolean | number | bigint;
export type Value = Scalar | readonly Scalar[];

/**
 * What a line, a port or a number that is written in an element carries. It is the stored DataType, with the enumeration
 * itself in place of its ID. Without a length it is one value, with a length it is a vector, also when the length is 1.
 */
export interface DataType { base: BaseType; length?: number; unit?: string }

export type Comparison = '==' | '!=' | '<' | '<=' | '>' | '>=';
