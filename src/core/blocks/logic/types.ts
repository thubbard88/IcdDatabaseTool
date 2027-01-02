/**
 * What a logic diagram is made of (#448). docs/design/software-blocks-logic.md gives the meaning of every element.
 * These types are held in memory only. They are plain, so that the stored records of #428 can be turned into them.
 */

export type IntegerType = 'int8' | 'int16' | 'int32' | 'int64' | 'uint8' | 'uint16' | 'uint32' | 'uint64';
export type NumberType = 'float32' | 'float64' | IntegerType;
export type ValueType = 'boolean' | NumberType;

/** One value. A 64-bit integer is a bigint, because a number of JavaScript cannot hold all of them. */
export type Scalar = boolean | number | bigint;
export type Value = Scalar | readonly Scalar[];

/** What a line carries. Without a length it is one value, with a length it is a vector, also when the length is 1. */
export interface Shape { type: ValueType; length?: number; unit?: string }

/** A port of the block itself. */
export interface BlockPort extends Shape { id: string; name: string }

export type Comparison = '==' | '!=' | '<' | '<=' | '>' | '>=';
/** The gates that combine any number of values into one. NOT is not one of them. A new one goes here, into GATES in values.ts and into KINDS in rules.ts. */
export type Gate = 'AND' | 'OR' | 'XOR';
/** Arithmetic on two values, and on one. */
export type Arithmetic2 = 'add' | 'subtract' | 'min' | 'max';
export type Arithmetic1 = 'negate' | 'abs';

/** The closed list. Nothing is added without a decision of the owner. */
export type ElementOptions =
  /** The number of ports is an option, one or many. */
  | { [G in Gate]: { kind: G; inputs: number } }[Gate]
  | { kind: 'NOT' }
  /** The tolerance is for == and != on floating point only, in the unit of the values. */
  | { kind: 'compare'; op: Comparison; tolerance?: number }
  /** Port 1 chooses: true gives port 2, false gives port 3. */
  | { kind: 'select' }
  /** Port 1 sets, port 2 resets. */
  | { kind: 'latch'; wins?: 'reset' | 'set'; start?: boolean }
  | { kind: 'edge'; edge: 'rising' | 'falling' | 'both' }
  /** The time is in seconds. */
  | { kind: 'on-delay' | 'off-delay'; time: number }
  /** It states what it carries, so that the types in a loop are known without guessing. */
  | ({ kind: 'unit-delay'; start: Scalar } & Shape)
  | { kind: 'constant'; type: ValueType; value: Value; unit?: string }
  | { kind: Arithmetic1 | Arithmetic2 }
  /** The constant has no unit, so the result keeps the unit of what goes in. */
  | { kind: 'multiply'; by: Scalar };

export type LogicElement = { id: string; name?: string } & ElementOptions;
export type ElementKind = ElementOptions['kind'];

/** Where a line begins: at a port of the block, or at an element, which gives one result. */
export type Source = { port: string } | { element: string };
/** Where a line ends: at a port of the block, or at a port of an element. The ports of an element are counted from 1. */
export type Target = { port: string } | { element: string; at: number };
export interface LogicLine { id: string; from: Source; to: Target }

/**
 * Everything has a permanent ID, and the place in a list means nothing. So two people can change a diagram, and the merged
 * lists mean the same in any order. What has an order, such as the ports of a subtraction, has a number.
 */
export interface Logic {
  inputs: readonly BlockPort[];
  outputs: readonly BlockPort[];
  elements: readonly LogicElement[];
  lines: readonly LogicLine[];
}
