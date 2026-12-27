import { compareLimits, LEVELS_OPEN, readLimit, type Compared } from '../discreteLevels';
import type { DiscreteLink, Project } from '../model/types';
import { busByName } from '../routing';
import { finding, rule } from './rule';
import type { Finding, Unassessed } from './types';

/** Whether the levels that the source of a discrete gives fit what its receiver reads. */

/** The levels. A debounce is no level, so only the form holds it against the latency. */
const KINDS = ['discrete-ground', 'discrete-overlap'] as const;

/**
 * The characteristics belong to the link, so there is one case for each link and pair. A link has no ID of its own: that of
 * its bus stands for it, with that of its first discrete where the bus has more than one link.
 */
const aboutLink = (p: Project, l: DiscreteLink) => {
  const bus = busByName(p, l.bus)?.id ?? l.bus;
  return p.discreteLinks.filter((x) => x.bus === l.bus).length > 1 ? `${bus}/${l.discretes[0].id}` : bus;
};

export const discreteLevels = rule({
  id: 'discrete-levels', gives: KINDS, says: 'Every discrete level fits its receiver',
  applies: ({ p }) => p.discreteLinks.some((l) => l.discretes.length),
  check: ({ p }) => {
    const findings: Finding[] = [];
    const unassessed: Unassessed[] = [];
    for (const l of p.discreteLinks) {
      // Without a discrete there is no wire, and no form in which to mend it.
      if (!l.discretes.length) continue;
      const rows = new Map([...l.source, ...l.receiver]);
      // Editing any discrete of a link sets the characteristics of the link.
      const param = l.discretes[0].id;
      const pairs = compareLimits((label) => rows.get(label) ?? '').filter((c) => c.kind !== 'debounce');
      // One line for the link, as the pairs have a value in common.
      const open = pairs.filter((c) => c.fits === undefined);
      if (open.length) unassessed.push({ item: l.bus, where: 'discretes', param, text: notKnown(l, open) });
      for (const c of pairs) {
        if (c.fits === false) {
          const about = aboutLink(p, l);
          const found = {
            item: l.bus, level: 'Warning' as const, where: 'discretes' as const, devices: [l.from, l.to], evidence: `${c.a} | ${c.b}`,
            targets: [{ label: l.bus, action: 'Open' as const, screen: 'discretes' as const, param }],
          };
          findings.push(c.kind === 'ground'
            ? finding('discrete-ground', about, { ...found, text: `${l.from} gives ${c.a} when closed, but ${l.to} reads ground only below ${c.b}.`, actual: c.a, expected: `below ${c.b}` })
            : finding('discrete-overlap', about, { ...found, text: `${l.to} reads ground below ${c.a}, which overlaps open above ${c.b}, on the link from ${l.from}.` }));
        }
      }
    }
    return { findings, unassessed, holds: !findings.length && !unassessed.length };
  },
});

/** Which values are missing, so that not all levels of the link are compared: "the voltage when closed of ADC-L". */
export function missingLevels(l: DiscreteLink, open: Compared[]): string[] {
  const values = new Map(open.flatMap((c) => [[c.low, c.a], [c.high, c.b]] as const));
  return [...values].flatMap(([label, text]) => {
    const who = label === 'Voltage when closed' ? `the voltage when closed of ${l.from}` : `"${label}" of ${l.to}`;
    return !text ? [who] : readLimit(label, text) === undefined ? [`${who} ("${text}" cannot be read)`] : [];
  });
}
const notKnown = (l: DiscreteLink, open: Compared[]) => `${LEVELS_OPEN}. Not stated: ${missingLevels(l, open).join(', ')}.`;
