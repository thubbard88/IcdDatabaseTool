import type { BaseType, DataType, Scalar } from './basics';
import type { ElementCase } from './cases';

/**
 * What an element of a logic block is. Each element has one definition, in a file of its own in elements/, and
 * elements/index.ts lists them. The evaluator, the order, the rules and the tests read that list and name no element.
 */

/** The groups of the palette, in this order. */
export const GROUPS = ['Gates', 'Comparison', 'Values', 'Memory and time', 'Arithmetic'] as const;
export type Group = (typeof GROUPS)[number];

/** One thing that goes into an element: its name for a sentence, and what it carries. */
export interface Fed extends DataType { name: string }

/** Where a value is worked out. */
export interface At<O> {
  options: O;
  /** The type of what goes into each port. */
  types: readonly BaseType[];
  /** The place in the vector of the result, from 0. */
  place: number;
  /** The time of one step in seconds. */
  dt: number;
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
  delayed?(options: O): DataType;
}

/**
 * The translation to C++17 for an element without memory: one expression, in brackets or otherwise whole, that has just
 * the type of the result. `v` are the values, one from each port, or all values of the vector where `gathers` applies.
 * Each is a name, because it may be written more than once. So the generator (#449) gives each result a name, and a second
 * one to an integer that goes to two ports: compilers warn when a value is compared with itself.
 */
export interface CppExpression<O> {
  /**
   * A number that is written in the element and needs a name as well, in the type of the first port. `expression` gets the
   * name as `own`. Written in place, GCC warns of some, such as an unsigned value >= 0U.
   */
  own?(at: At<O>): string | undefined;
  /**
   * For an element that gathers, or has any number of ports: the same as a loop over the places of a vector, or over more
   * than 64 ports, so that many values are no long line, which clang cannot compile. `next` takes the value so far and one place. `end` gives the result from the last value.
   */
  loop?: { start: string; next(so: string, value: string): string; end?(so: string): string };
  expression(v: readonly string[], at: At<O>, own: string): string;
}

/** The translation for an element with memory. It has its own fields for each place of a vector. */
export interface CppMemory<O> {
  /** What it keeps: a short name, the C++ type, and the value before the first step. */
  fields(at: At<O>): readonly { name: string; type: string; start: string }[];
  /** The lines of one step. They assign the result to `gives` and change the fields. `field` gives the full name of a field. */
  lines(v: readonly string[], gives: string, field: (name: string) => string, at: At<O>): readonly string[];
  /** For an element that is delayed: the lines at the end of the step. Only here it reads its ports, and `lines` gets none. */
  after?(v: readonly string[], field: (name: string) => string, at: At<O>): readonly string[];
}

/** How a person sets an option (#450). */
export interface Control {
  label: string;
  /** All that can be chosen, when it is a closed list. */
  choices?: readonly string[];
}

/** What a person reads about the element, in the palette, the inspector and the docs. */
export interface Help {
  /** What it gives. The first sentence stands for it in lists. */
  text: string;
  formula?: string;
  /** What happens at the first step, at the limits of a type, and with a NaN. */
  limits?: string;
}

/**
 * The need name with which the elements of the first version with blocks are stored. An element that comes later has one of
 * its own, logic-element-<kind>, so that an older version refuses a project that uses it.
 */
export const FIRST_NEED = 'software-blocks';

export interface Definition<O extends { kind: string }> {
  /** The word that is stored. It never changes. */
  kind: O['kind'];
  group: Group;
  /** The name in the palette and in sentences. */
  name: string;
  /** The short text on the element in a diagram. Screens ask `faceOf` in rules.ts, which calls it only when no option is wrong. */
  face(options: O): string;
  /** How many ports it has. 'inputs': the option with this name says it. */
  ports: number | 'inputs' | ((options: O) => number);
  /** What each port is for, from port 1. Left out where the ports are just 1, 2, 3. */
  portNames?: readonly string[];
  /** What to say, after the name, about a line to a port that is not there, when "has no port 2." is not help enough. */
  noPort?(at: number): string | undefined;
  /** Every option with its check, which gives what is wrong, to go after the name. What is stored may be written by hand, so a check trusts no type. */
  options: { readonly [K in Exclude<keyof O, 'kind'>]-?: (options: O) => string | undefined };
  /** The rule on types, units and lengths: what it gives, or a sentence about what is wrong. `it` is its name in a sentence. */
  gives(fed: readonly Fed[], options: O, it: string): DataType | string;
  /** With one port, all values of the vector there are taken together and give one value. */
  gathers?: true;
  /** Its time in seconds. An element with a time needs the rate of the block. */
  time?(options: O): number;
  /** What it gives for single values, one from each port. `held` is what its memory holds from the step before. */
  evaluate(v: readonly Scalar[], at: At<O>, held: Scalar | undefined): Scalar;
  memory?: Memory<O>;
  cpp: CppExpression<O> | CppMemory<O>;
  /** The need name of the storage format. It is text, because the core does not know the storage. */
  need: string;
  controls: { readonly [K in Exclude<keyof O, 'kind'>]-?: Control };
  /** The options with which a newly placed element begins (#450). No check may find anything wrong with them. */
  begins: Readonly<Omit<O, 'kind'>>;
  help: Help;
  /**
   * Worked out by hand from the rule, never copied from `evaluate`: every row of the truth table, the first step, the limits,
   * and each option. They test the evaluator and the C++, and they are the tables of the docs.
   */
  cases: readonly ElementCase<O>[];
}
