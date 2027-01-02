import type { Scalar, Shape, ValueType } from './basics';
import type { Choices } from './choices';

/**
 * What an element of a logic block is. Each element has one definition, in a file of its own in elements/, and
 * elements/index.ts lists them. The evaluator, the order, the rules and the tests read that list and name no element.
 */

/** The groups of the palette, in this order. */
export const GROUPS = ['Gates', 'Comparison', 'Values', 'Memory and time', 'Arithmetic'] as const;
export type Group = (typeof GROUPS)[number];

/** One thing that goes into an element: its name for a sentence, and what it carries. */
export interface Fed extends Shape { name: string }

/** Where a value is worked out. */
export interface At<O> {
  options: O;
  /** The type of what goes into each port. */
  types: readonly ValueType[];
  /** The place in the vector of the result, from 0. */
  place: number;
  /** The time of one step in seconds. */
  dt: number;
  choices: Choices;
}

/** What an element keeps from one step to the next. It does so for each place of a vector on its own. */
export interface Memory<O> {
  /** A count of steps, or a value of the type that the element gives. */
  holds: 'count' | 'result';
  /** What it holds before the first step. Nothing where the first step has to know that there was none before it. */
  start(options: O, dt: number): Scalar | undefined;
  /** What it holds after this step, from the values at the ports and what it held before. */
  next(v: readonly Scalar[], at: At<O>, held: Scalar | undefined): Scalar;
  /**
   * For an element that gives only what it held, so that it reads its ports when the step is over and may be part of a
   * loop. It has to state what it gives, because that cannot be worked out from what goes in.
   */
  delayed?(options: O): Shape;
}

export interface Definition<O extends { kind: string }> {
  /** The word that is stored. It never changes. */
  kind: O['kind'];
  group: Group;
  /** The name in the palette and in sentences. */
  name: string;
  /** The short text on the element in a diagram. */
  face(options: O): string;
  /** How many ports it has. 'inputs': the option with this name says it. */
  ports: number | 'inputs';
  /** What to say, after the name, about a line to a port that is not there, when "has no port 2." is not help enough. */
  noPort?(at: number): string | undefined;
  /** Every option with its check, which gives what is wrong, to go after the name. What is stored may be written by hand, so a check trusts no type. */
  options: { readonly [K in Exclude<keyof O, 'kind'>]-?: (options: O) => string | undefined };
  /** The rule on types, units and lengths: what it gives, or a sentence about what is wrong. `it` is its name in a sentence. */
  gives(fed: readonly Fed[], options: O, it: string): Shape | string;
  /** With one port, all values of the vector there are taken together and give one value. */
  gathers?: true;
  /** Its time in seconds. An element with a time needs the rate of the block. */
  time?(options: O): number;
  /** What it gives for single values, one from each port. `held` is what its memory holds from the step before. */
  evaluate(v: readonly Scalar[], at: At<O>, held: Scalar | undefined): Scalar;
  memory?: Memory<O>;
}
