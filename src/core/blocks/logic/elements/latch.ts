import type { Scalar } from '../basics';
import type { Definition } from '../definition';
import { booleans } from '../shapeRules';

interface Options { kind: 'latch'; wins?: 'reset' | 'set'; start?: boolean }

const now = (v: readonly Scalar[], { wins }: Options, held: Scalar | undefined): boolean => {
  const [set, reset] = v as readonly boolean[];
  return wins === 'set' ? set || (held === true && !reset) : !reset && (set || held === true);
};

/** Port 1 sets, port 2 resets. */
export const latch: Definition<Options> = {
  kind: 'latch', group: 'Memory and time', name: 'Latch', face: () => 'latch',
  ports: 2,
  options: {
    wins: ({ wins }) => (wins === undefined || wins === 'reset' || wins === 'set' ? undefined : 'has to say whether set or reset wins.'),
    start: ({ start }) => (start === undefined || typeof start === 'boolean' ? undefined : 'needs a start value that is true or false.'),
  },
  gives: (fed, _, it) => booleans(fed, it),
  evaluate: (v, { options }, held) => now(v, options, held),
  memory: { holds: 'result', start: ({ start }) => start ?? false, next: (v, { options }, held) => now(v, options, held) },
  cpp: {
    fields: ({ options }) => [{ name: 'on', type: 'bool', start: String(options.start ?? false) }],
    lines: ([set, reset], gives, field, { options }) => {
      const on = field('on');
      return [`${on} = ${options.wins === 'set' ? `${set} || (${on} && !${reset})` : `!${reset} && (${set} || ${on})`};`, `${gives} = ${on};`];
    },
  },
};
