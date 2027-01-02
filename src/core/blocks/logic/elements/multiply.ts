import type { Scalar } from '../basics';
import { between, literal } from '../cpp';
import type { Definition } from '../definition';
import { notNumber, sized } from '../shapeRules';
import { arithmetic, type Operation, written } from '../values';

const product: Operation = { float: (a, b) => a * b, whole: (a, b) => a * b, cpp: between('*') };

/** The constant has no unit, so the result keeps the unit of what goes in. */
export const multiply: Definition<{ kind: 'multiply'; by: Scalar }> = {
  kind: 'multiply', group: 'Arithmetic', name: 'Multiply by a constant', face: ({ by }) => `× ${by}`,
  ports: 1,
  noPort: (at) => (at === 2 ? 'cannot multiply two signals. Use a code block for that.' : undefined),
  // Whether the type can hold it is known only when the line is there.
  options: { by: () => undefined },
  gives: (fed, { by }, it) => notNumber(it, fed) ?? (written(fed[0].type, by) === undefined ? `${it} has a constant that ${fed[0].type} cannot hold.` : sized(fed, fed[0])),
  evaluate: ([a], { options, types }) => arithmetic(product, types[0], a, written(types[0], options.by)!),
  cpp: { expression: ([a], { options, types }) => product.cpp(a, literal(types[0], written(types[0], options.by)!), types[0]) },
};
