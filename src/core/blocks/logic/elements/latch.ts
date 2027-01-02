import type { Scalar } from '../basics';
import { type Definition, FIRST_NEED } from '../definition';
import { booleans } from '../shapeRules';
import { written } from '../values';

interface Options { kind: 'latch'; wins?: 'reset' | 'set'; start?: string }

/** Every row of the truth table, from both states. */
const TABLE = ['0 0', '0 1', '1 1', '0 0', '1 0', '0 0', '1 1', '0 1', '1 0', '1 0'];
const after = (gives: string) => TABLE.map((row, i) => `${row} | ${gives[i]}`);

const now = (v: readonly Scalar[], { wins }: Options, held: Scalar | undefined): boolean => {
  const [set, reset] = v as readonly boolean[];
  return wins === 'set' ? set || (held === true && !reset) : !reset && (set || held === true);
};

export const latch: Definition<Options> = {
  kind: 'latch', group: 'Memory and time', name: 'Latch', 
  // Only what is not as usual.
  face: ({ wins, start }) => `latch${wins === 'set' ? ', set wins' : ''}${start === 'true' ? ', starts true' : ''}`,
  ports: 2,
  portNames: ['set', 'reset'],
  options: {
    wins: ({ wins }) => (wins === undefined || wins === 'reset' || wins === 'set' ? undefined : 'has to say whether set or reset wins.'),
    start: ({ start }) => (start === undefined || written('boolean', start) !== undefined ? undefined : 'needs a start value that is true or false.'),
  },
  gives: (fed, _, it) => booleans(fed, it),
  evaluate: (v, { options }, held) => now(v, options, held),
  memory: { holds: 'result', start: ({ start }) => start === 'true', next: (v, { options }, held) => now(v, options, held) },
  cpp: {
    fields: ({ options }) => [{ name: 'on', type: 'bool', start: options.start ?? 'false' }],
    lines: ([set, reset], gives, field, { options }) => {
      const on = field('on');
      return [`${on} = ${options.wins === 'set' ? `${set} || (${on} && !${reset})` : `!${reset} && (${set} || ${on})`};`, `${gives} = ${on};`];
    },
  },
  need: FIRST_NEED,
  begins: {},
  controls: { wins: { label: 'When both are true', choices: ['reset', 'set'] }, start: { label: 'Before the first step', choices: ['false', 'true'] } },
  help: {
    text: 'True from set until reset. An option says which of the two wins when both are true. Without it, reset wins.',
    limits: 'Before the first step it is false, or what the option says. The result is that of the same step.',
  },
  cases: [
    { says: 'Every row, from both states', options: { wins: 'reset' }, in: ['boolean', 'boolean'], out: 'boolean', rows: after('0000110011') },
    { says: 'Every row, from both states', options: { wins: 'set' }, in: ['boolean', 'boolean'], out: 'boolean', rows: after('0011111011') },
    { says: 'The value before the first step', options: { start: 'true' }, in: ['boolean', 'boolean'], out: 'boolean', rows: after('1000110011') },
    { says: 'The value before the first step', options: { start: 'false' }, in: ['boolean', 'boolean'], out: 'boolean', rows: after('0000110011') },
    { says: 'A vector: each place by itself, with one reset for all', options: {}, in: ['boolean[3]', 'boolean'], out: 'boolean[3]', rows: ['[0,1,0] 0 | [0,1,0]', '[1,0,0] 0 | [1,1,0]', '[0,0,1] 1 | [0,0,0]', '[0,0,0] 0 | [0,0,0]'] },
  ],
};
