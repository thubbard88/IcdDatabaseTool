import { stepsOf } from '../steps';
import type { Scalar } from './basics';
import { literal } from './cpp';
import { type CppExpression, type Definition, FIRST_NEED } from './definition';
import { booleans, isCount, lengthProblem, MOST, notNumber, pairProblem, sized } from './shapeRules';
import { arithmetic, type Operation } from './values';

/** What several elements have in common, so that the file of each says only what is its own. */

/** What no family can know. An element that comes after the first version with blocks also brings a need name of its own. */
type Own<O extends { kind: string }> = Pick<Definition<O>, 'kind' | 'help' | 'cases'> & Partial<Pick<Definition<O>, 'need'>>;
type Named<O extends { kind: string }> = Own<O> & { name: string; face: string };

const GATHERS = 'With one port, a vector gives one value for all of it. With several ports, a vector gives a vector: place by place.';
/** For the help of each element that hands a NaN on. */
export const NAN_GOES_ON = 'A NaN that goes in gives a NaN, and a comparison with it is false, but for !=.';

/** A gate that combines any number of booleans into one: what it gives, and the same in C++. */
export function gate<K extends string>(own: Own<{ kind: K; inputs: number }>, of: (values: readonly boolean[]) => boolean, cpp: (v: readonly string[]) => string, loop: CppExpression<unknown>['loop']): Definition<{ kind: K; inputs: number }> {
  return {
    need: FIRST_NEED, ...own, help: { limits: GATHERS, ...own.help }, group: 'Gates', name: own.kind, face: () => own.kind,
    ports: 'inputs',
    options: { inputs: ({ inputs }) => (isCount(inputs) ? undefined : `needs a whole number of ports, from 1 to ${MOST}.`) },
    controls: { inputs: { label: 'Number of ports' } },
    begins: { inputs: 2 },
    gathers: true,
    // One port: a vector gives one value. Several ports: value by value.
    gives: (fed, _, it) => { const all = booleans(fed, it); return fed.length === 1 && typeof all !== 'string' ? { base: 'boolean' } : all; },
    evaluate: (v) => of(v as readonly boolean[]),
    cpp: { expression: cpp, loop },
  };
}

/** Arithmetic on one number, or on two of the same type and unit. The result keeps both. */
export function operation<K extends string>({ face, ...own }: Named<{ kind: K }>, ports: 1 | 2, of: Operation): Definition<{ kind: K }> {
  return {
    need: FIRST_NEED, ...own, group: 'Arithmetic', face: () => face, ports, options: {}, controls: {}, begins: {},
    gives: (fed, _, it) => notNumber(it, fed) ?? (ports === 2 ? pairProblem(it, fed) : undefined) ?? lengthProblem(it, fed) ?? sized(fed, fed[0]),
    evaluate: (v, { types }) => arithmetic(of, types[0], v[0], v[ports - 1]),
    cpp: { expression: (v, { types }) => of.cpp(v[0], v[ports - 1], types[0]) },
  };
}

/** A time as it is stored. */
export interface Time { value: number; unit: 'ms' | 's' }
const UNITS = { ms: 1000, s: 1 };
const secondsOf = ({ value, unit }: Time) => value / UNITS[unit];

/**
 * How many equal values in a row a time takes. At the first one no time has passed, so it is one more than the steps.
 * 2 s at 0.01 s are 200 steps, and lie between value 1 and value 201.
 */
const valuesFor = (time: number, dt: number) => stepsOf(time, dt) + 1;

/**
 * It gives `until` at once when that value arrives, and the other value when that has come for the whole time. It counts
 * the other values in a row. The count stops at the time, so it never grows too large.
 */
export function timeDelay<K extends string>({ face, ...own }: Named<{ kind: K; time: Time }>, until: boolean, start: 'begun' | 'over'): Definition<{ kind: K; time: Time }> {
  const count = (value: Scalar, held: Scalar | undefined, most: number) => (value === until ? 0 : Math.min((held as number) + 1, most));
  const most = ({ time }: { time: Time }, dt: number) => valuesFor(secondsOf(time), dt);
  return {
    need: FIRST_NEED, ...own, group: 'Memory and time', face: ({ time }) => `${face} ${time.value} ${time.unit}`,
    ports: 1,
    // Written by hand it can be anything, also no time at all.
    options: { time: ({ time }: { time?: Partial<Time> }) => (Number.isFinite(time?.value) && time!.value! >= 0 && Object.hasOwn(UNITS, time!.unit ?? '') ? undefined : 'needs a time of 0 or more, in ms or s.') },
    controls: { time: { label: 'Time' } },
    begins: { time: { value: 1, unit: 's' } },
    gives: (fed, _, it) => booleans(fed, it),
    time: ({ time }) => secondsOf(time),
    evaluate: ([value], { options, dt }, held) => { const all = most(options, dt); return count(value, held, all) >= all ? !until : until; },
    memory: {
      holds: 'count',
      start: (options, dt) => (start === 'begun' ? 0 : most(options, dt)),
      next: ([value], { options, dt }, held) => count(value, held, most(options, dt)),
    },
    cpp: {
      fields: ({ options, dt }) => [{ name: 'count', type: 'std::uint32_t', start: literal('uint32', start === 'begun' ? 0 : most(options, dt)) }],
      lines: ([x], gives, field, { options, dt }) => {
        const all = literal('uint32', most(options, dt)), count = field('count');
        return [
          `if (${until ? x : `!${x}`}) { ${count} = 0U; } else if (${count} < ${all}) { ++${count}; }`,
          `${gives} = ${until ? `${count} < ${all}` : `${count} >= ${all}`};`,
        ];
      },
    },
  };
}
