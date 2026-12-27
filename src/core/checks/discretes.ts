import { compareLimits, readLimit, type Compared } from '../discreteLevels';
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
      for (const c of compareLimits((label) => rows.get(label) ?? '')) {
        if (c.kind === 'debounce' || c.fits) continue;
        if (c.fits === undefined) unassessed.push({ item: l.bus, where: 'discretes', param, text: open(l, c) });
        else {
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

/** Why the pair is not assessed. */
function open(l: DiscreteLink, c: Compared): string {
  const [low, high] = c.kind === 'ground' ? [`The voltage when closed of ${l.from}`, `"${c.high}" of ${l.to}`] : [`"${c.low}" of ${l.to}`, `"${c.high}" of ${l.to}`];
  const missing = ([[low, c.low, c.a], [high, c.high, c.b]] as const).flatMap(([who, label, text]) => (
    !text ? [`${who} is not stated`] : readLimit(label, text) === undefined ? [`${who}, "${text}", cannot be read`] : []));
  const then = c.kind === 'ground' ? `it is not checked against what ${l.to} reads as ground` : 'it is not checked for an overlap with what it reads as ground';
  return `${missing.join(', and ')}, so ${then}.`;
}
