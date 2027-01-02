import type { Choices } from '../../../src/core/blocks/logic/choices';
import { definitionOf } from '../../../src/core/blocks/logic/elements';
import type { ElementOptions, Logic, Scalar, Shape, Source, ValueType } from '../../../src/core/blocks/logic/types';

/** "float64[3] ft": the type, the length of a vector, the unit. */
export function shape(text: string): Shape {
  const [, type, length, unit] = /^(\w+)(?:\[(\d+)\])?(?: (.+))?$/.exec(text)!;
  return { type: type as ValueType, ...(length ? { length: Number(length) } : {}), ...(unit ? { unit } : {}) };
}

/**
 * A logic diagram in short form. Each element is its options and the names of what goes into its ports, in order.
 * Each port that gives a value is its shape and what goes to it. A name is that of an element, or else of a port.
 */
export function build(ins: Record<string, string>, elements: Record<string, [ElementOptions, ...string[]]>, outs: Record<string, [shape: string, from: string]>): Logic {
  const from = (name: string): Source => (name in elements ? { element: name } : { port: name });
  return {
    inputs: Object.entries(ins).map(([id, s]) => ({ id, name: id, ...shape(s) })),
    outputs: Object.entries(outs).map(([id, [s]]) => ({ id, name: id, ...shape(s) })),
    elements: Object.entries(elements).map(([id, [options]]) => ({ id, ...options })),
    lines: [
      ...Object.entries(elements).flatMap(([id, [, ...fed]]) => fed.map((name, i) => ({ from: from(name), to: { element: id, at: i + 1 } }))),
      ...Object.entries(outs).map(([id, [, name]]) => ({ from: from(name), to: { port: id } })),
    ].map((line, i) => ({ id: `line${i + 1}`, ...line })),
  };
}

/** What an operation gives for single values, read from the definition of the element. A multiplication takes b as its constant. */
export function arithmetic(kind: 'add' | 'subtract' | 'min' | 'max' | 'negate' | 'abs' | 'multiply', type: ValueType, a: Scalar, b: Scalar, choices: Choices): Scalar {
  const options: ElementOptions = kind === 'multiply' ? { kind, by: b } : { kind };
  return definitionOf(options)!.evaluate([a, b], { options, types: [type, type], place: 0, dt: 1, choices }, undefined);
}
