import type { DataType } from './basics';
import type { ElementOptions } from './elements';

export type * from './basics';
export type { ElementOptions } from './elements';

/**
 * What a logic diagram is made of (#448). docs/design/software-blocks-logic.md gives the meaning of every element.
 * These types are held in memory only. They are plain, so that the stored records of #428 can be turned into them. An element
 * has the stored fields as they are, but for an enumeration, which stands in place of its ID.
 */

/** A port of the block itself. */
export interface LogicPort { id: string; name: string; /** Left out: not set yet. */ type?: DataType }

/** The gates that combine any number of values into one: those that say how many ports they have. NOT is not one of them. */
export type Gate = Extract<ElementOptions, { inputs: number }>['kind'];
export type LogicElement = { id: string; name?: string } & ElementOptions;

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
  inputs: readonly LogicPort[];
  outputs: readonly LogicPort[];
  elements: readonly LogicElement[];
  lines: readonly LogicLine[];
}
