import type { Definition } from '../definition';
import { booleans } from '../shapeRules';

/** It compares with the step before. At the first step there is none, so its memory starts with nothing. */
export const edge: Definition<{ kind: 'edge'; edge: 'rising' | 'falling' | 'both' }> = {
  kind: 'edge', group: 'Memory and time', name: 'Edge detect', face: ({ edge: which }) => (which === 'both' ? 'edge' : `${which} edge`),
  ports: 1,
  options: { edge: (o) => (['rising', 'falling', 'both'].includes(o.edge) ? undefined : 'has to look for a rising edge, a falling edge or both.') },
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
};
