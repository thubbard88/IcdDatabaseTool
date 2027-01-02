import type { Scalar, Value, ValueType } from '../basics';
import { literal } from '../cpp';
import type { At, Definition } from '../definition';
import { stated, typeWrong } from '../shapeRules';
import { isValueType, written } from '../values';

const listOf = (v: Value): readonly Scalar[] => (Array.isArray(v) ? v : [v as Scalar]);

interface Options { kind: 'constant'; type: ValueType; value: Value; unit?: string }

const valueAt = ({ options, place }: At<Options>): Scalar => written(options.type, listOf(options.value)[place])!;

/** One value or a vector. */
export const constant: Definition<Options> = {
  kind: 'constant', group: 'Values', name: 'Constant', face: ({ value }) => (Array.isArray(value) ? `[${value.join(', ')}]` : String(value)),
  ports: 0,
  options: {
    type: typeWrong,
    value: ({ type, value }) => {
      if (!isValueType(type)) return undefined;
      const values = listOf(value);
      if (!values.length) return 'has no value.';
      return values.every((v) => written(type, v) !== undefined) ? undefined : `has a value that ${type} cannot hold.`;
    },
    unit: () => undefined,
  },
  gives: (_, { type, unit, value }) => stated({ type, unit, length: Array.isArray(value) ? value.length : undefined }),
  evaluate: (_, at) => valueAt(at),
  cpp: { expression: (_, at) => literal(at.options.type, valueAt(at)) },
};
