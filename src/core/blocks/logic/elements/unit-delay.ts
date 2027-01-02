import type { Scalar, Shape } from '../basics';
import { CPP_TYPES, literal } from '../cpp';
import type { Definition } from '../definition';
import { carries, lengthWrong, stated, typeWrong } from '../shapeRules';
import { isValueType, written } from '../values';

/** What arrived at the step before. It states what it carries, so that the types in a loop are known without guessing. */
export const unitDelay: Definition<{ kind: 'unit-delay'; start: Scalar } & Shape> = {
  kind: 'unit-delay', group: 'Memory and time', name: 'Unit delay', face: () => '1 step',
  ports: 1,
  options: {
    type: typeWrong,
    length: lengthWrong,
    unit: () => undefined,
    start: (o) => (!isValueType(o.type) || lengthWrong(o) || written(o.type, o.start) !== undefined ? undefined : `has a start value that ${o.type} cannot hold.`),
  },
  gives: (fed, options, it) => carries(it, options, fed[0]) ?? stated(options),
  evaluate: (_, __, held) => held!,
  memory: { holds: 'result', start: ({ type, start }) => written(type, start)!, next: ([value]) => value, delayed: stated },
  cpp: {
    fields: ({ options: { type, start } }) => [{ name: 'before', type: CPP_TYPES[type], start: literal(type, written(type, start)!) }],
    lines: (_, gives, field) => [`${gives} = ${field('before')};`],
    after: ([value], field) => [`${field('before')} = ${value};`],
  },
};
