import { type Definition, FIRST_NEED } from '../definition';
import { booleans } from '../shapeRules';

const EDGES = ['rising', 'falling', 'both'];

/** It compares with the step before. At the first step there is none, so its memory starts with nothing. */
export const edge: Definition<{ kind: 'edge'; edge: 'rising' | 'falling' | 'both' }> = {
  kind: 'edge', group: 'Memory and time', name: 'Edge detect', face: ({ edge: which }) => (which === 'both' ? 'edge' : `${which} edge`),
  ports: 1,
  options: { edge: (o) => (EDGES.includes(o.edge) ? undefined : 'has to look for a rising edge, a falling edge or both.') },
  gives: (fed, _, it) => booleans(fed, it),
  evaluate: ([now], { options }, held) => {
    const rising = held === false && now === true, falling = held === true && now === false;
    return options.edge === 'rising' ? rising : options.edge === 'falling' ? falling : rising || falling;
  },
  memory: { holds: 'result', start: () => undefined, next: ([now]) => now },
  cpp: {
    fields: () => [{ name: 'known', type: 'bool', start: 'false' }, { name: 'before', type: 'bool', start: 'false' }],
    lines: ([now], gives, field, { options }) => {
      const before = field('before');
      const changed = options.edge === 'rising' ? `!${before} && ${now}` : options.edge === 'falling' ? `${before} && !${now}` : `${before} != ${now}`;
      return [`${gives} = ${field('known')} && ${changed};`, `${field('known')} = true;`, `${before} = ${now};`];
    },
  },
  need: FIRST_NEED,
  begins: { edge: 'rising' },
  controls: { edge: { label: 'Which change', choices: EDGES } },
  help: {
    text: 'True at the step at which the value changes: from false to true, from true to false, or both.',
    limits: 'The first step gives false, also when the value is true: there is no step before it.',
  },
  cases: [
    ...EDGES.map((edge, i) => ({
      says: 'The first value is true', options: { edge: edge as 'both' }, in: ['boolean'], out: 'boolean',
      rows: [['1 |', '0 0 0'], ['1 |', '0 0 0'], ['0 |', '0 1 1'], ['0 |', '0 0 0'], ['1 |', '1 0 1']].map(([now, gives]) => `${now} ${gives.split(' ')[i]}`),
    })),
    { says: 'A vector: each place by itself', options: { edge: 'both' }, in: ['boolean[2]'], out: 'boolean[2]', rows: ['[0,1] | [0,0]', '[1,1] | [1,0]', '[1,0] | [0,1]'] },
  ],
};
