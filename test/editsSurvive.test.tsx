import { describe, expect, it } from 'vitest';
import { played } from './playedWorkbench';

/* Issue #389: whatever crosses, an edit is stored, on the page, among the kept edits, or given up by an answer. ICD_COURSES=from-to plays others. */

const [from, to] = (process.env.ICD_COURSES ?? '1-60').split('-').map(Number);

describe('any course of edits, saves, commits, moves, closings, crashes and changes by others', () => {
  it('loses no edit, says nothing is saved that is not, and mixes no projects', async () => {
    const found: Record<string, { seeds: number[]; log: string }> = {};
    const sent = { sets: 0, wholes: 0, wanted: 0, told: 0, unfit: 0 };
    // One in which others went back to an earlier version while the answer to a commit was on its way, and one in which the page cannot use a set of the host.
    for (const seed of [...Array.from({ length: to - from + 1 }, (_, i) => from + i), ...(process.env.ICD_COURSES ? [] : [30754, 103])]) {
      const { problems, log, ...how } = await played(seed);
      for (const k of ['sets', 'wholes', 'wanted', 'told', 'unfit'] as const) sent[k] += how[k];
      for (const p of new Set(problems.map((x) => x.replace(/:.*/, '')))) {
        const of = (found[p] ??= { seeds: [], log: '' });
        of.seeds.push(seed);
        const text = log.join('\n');
        if (!of.log || text.length < of.log.length) of.log = text;
      }
    }
    // The shortest course for each thing that did not hold.
    expect(Object.entries(found).map(([p, { seeds, log }]) => `${p}: ${seeds.length} courses, such as ${seeds.slice(0, 5).join(', ')}\n${log}`).join('\n\n')).toBe('');
    // Both ways are gone, and the host has asked for the whole. Only one in some drafts is damaged.
    expect(sent.sets).toBeGreaterThan(sent.wholes);
    expect(sent.wanted).toBeGreaterThan(0);
    // And the other way: sets of the host, some of which the page could not use.
    expect(sent.told).toBeGreaterThan(0);
    expect(sent.unfit).toBeGreaterThan(0);
  }, 3_600_000);
});
