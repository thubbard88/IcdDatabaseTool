import { compareLimits, readLimit, type Compared } from '../discreteLevels';
import type { DiscreteLink, Project } from '../model/types';
import { busByName, deviceById } from '../routing';
import { finding, rule } from './rule';
import type { Finding, Unassessed } from './types';

/** Whether the levels that the source of a discrete gives fit what its receiver reads. */

/** The levels. A debounce is no level, so only the form holds it against the latency. */
const KINDS = ['discrete-ground', 'discrete-overlap'] as const;

/** The characteristics belong to the link, so there is one case for each link and pair, by the IDs of its bus and LRUs. */
const aboutLink = (p: Project, l: DiscreteLink) => [busByName(p, l.bus)?.id ?? l.bus, ...[l.from, l.to].map((d) => deviceById(p, d)?.uid ?? d)].join('/');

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
        const about = aboutLink(p, l);
        if (c.fits === undefined) unassessed.push({ item: l.bus, about: `${about}/${c.kind}`, where: 'discretes', param, text: open(l, c) });
        else {
          const found = {
            item: l.bus, level: 'Warning' as const, where: 'discretes' as const, devices: [l.from, l.to], evidence: `${c.a} | ${c.b}`,
            targets: [{ label: l.bus, action: 'Open' as const, screen: 'discretes' as const, param }],
          };
          findings.push(c.kind === 'ground'
            ? finding('discrete-ground', about, { ...found, text: `${l.from} gives ${c.a} when closed, but ${l.to} reads ground only below ${c.b}.`, actual: c.a, expected: `below ${c.b}` })
            : finding('discrete-overlap', about, { ...found, text: `${l.to} reads ground below ${c.a}, which overlaps open above ${c.b}. ${l.from} drives this input.` }));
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
