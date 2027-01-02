import type { Scalar } from './basics';
import { literal } from './cpp';
import type { Definition } from './definition';
import { booleans, isCount, lengthProblem, notNumber, pairProblem, sized } from './shapeRules';
import { stepsOf } from './steps';
import { arithmetic, type Operation } from './values';

/** What several elements have in common, so that the file of each says only what is its own. */

/** A gate that combines any number of booleans into one: what it gives, and the same in C++. */
export function gate<K extends string>(kind: K, of: (values: readonly boolean[]) => boolean, cpp: (v: readonly string[]) => string): Definition<{ kind: K; inputs: number }> {
  return {
    kind, group: 'Gates', name: kind, face: () => kind,
    ports: 'inputs',
    options: { inputs: ({ inputs }) => (isCount(inputs) ? undefined : 'needs a whole number of ports, 1 or more.') },
    gathers: true,
    // One port: a vector gives one value. Several ports: value by value.
    gives: (fed, _, it) => { const all = booleans(fed, it); return fed.length === 1 && typeof all !== 'string' ? { type: 'boolean' } : all; },
    evaluate: (v) => of(v as readonly boolean[]),
    cpp: { expression: cpp },
  };
}

interface Names<K extends string> { kind: K; name: string; face: string }

/** Arithmetic on one number, or on two of the same type and unit. The result keeps both. */
export function operation<K extends string>({ kind, name, face }: Names<K>, ports: 1 | 2, of: Operation): Definition<{ kind: K }> {
  return {
    kind, group: 'Arithmetic', name, face: () => face, ports, options: {},
    gives: (fed, _, it) => notNumber(it, fed) ?? (ports === 2 ? pairProblem(it, fed) : undefined) ?? lengthProblem(it, fed) ?? sized(fed, fed[0]),
    evaluate: (v, { types }) => arithmetic(of, types[0], v[0], v[ports - 1]),
    cpp: { expression: (v, { types }) => of.cpp(v[0], v[ports - 1], types[0]) },
  };
}

/**
 * How many equal values in a row a time takes. At the first one no time has passed, so it is one more than the steps.
 * 2 s at 0.01 s are 200 steps, and lie between value 1 and value 201.
 */
const valuesFor = (time: number, dt: number) => stepsOf(time, dt) + 1;

/**
 * It gives `until` at once when that value arrives, and the other value when that has come for the whole time. It counts
 * the other values in a row. The count stops at the time, so it never grows too large.
 */
export function timeDelay<K extends string>({ kind, name, face }: Names<K>, until: boolean, start: 'begun' | 'over'): Definition<{ kind: K; time: number }> {
  const count = (value: Scalar, held: Scalar | undefined, most: number) => (value === until ? 0 : Math.min((held as number) + 1, most));
  return {
    kind, group: 'Memory and time', name, face: ({ time }) => `${face} ${time} s`,
    ports: 1,
    options: { time: ({ time }) => (Number.isFinite(time) && time >= 0 ? undefined : 'needs a time of 0 s or more.') },
    gives: (fed, _, it) => booleans(fed, it),
    time: ({ time }) => time,
    evaluate: ([value], { options, dt }, held) => { const most = valuesFor(options.time, dt); return count(value, held, most) >= most ? !until : until; },
    memory: {
      holds: 'count',
      start: ({ time }, dt) => (start === 'begun' ? 0 : valuesFor(time, dt)),
      next: ([value], { options, dt }, held) => count(value, held, valuesFor(options.time, dt)),
    },
    cpp: {
      fields: ({ options, dt }) => [{ name: 'count', type: 'std::uint32_t', start: literal('uint32', start === 'begun' ? 0 : valuesFor(options.time, dt)) }],
      lines: ([x], gives, field, { options, dt }) => {
        const most = literal('uint32', valuesFor(options.time, dt)), count = field('count');
        return [
          `if (${until ? x : `!${x}`}) { ${count} = 0U; } else if (${count} < ${most}) { ++${count}; }`,
          `${gives} = ${until ? `${count} < ${most}` : `${count} >= ${most}`};`,
        ];
      },
    },
  };
}
