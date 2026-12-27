import { describe, expect, it } from 'vitest';
import { playedTogether } from './playedTogether';

/* Issue #388: two people who edit one project at the same time. ICD_COURSES=from-to plays others. 1 to 10,000 were played once. */

const [from, to] = (process.env.ICD_COURSES ?? '1-40').split('-').map(Number);

describe('any course of two people who edit, save, commit, undo and end at one place', () => {
  it('leaves both pages, both hosts and the storage with the same project, and every edit in it', async () => {
    const found: Record<string, { seeds: number[]; log: string }> = {};
    const all = { onTop: 0, asked: 0, wanted: 0, whole: 0, told: 0, unfit: 0 };
    for (let seed = from; seed <= to; seed++) {
      const { problems, log, ...how } = await playedTogether(seed);
      for (const k of Object.keys(all) as (keyof typeof all)[]) all[k] += how[k];
      for (const p of new Set(problems.map((x) => x.replace(/:.*/, '').replace(/ICD-SIG-\d+/, 'a signal')))) {
        const of = (found[p] ??= { seeds: [], log: '' });
        of.seeds.push(seed);
        const text = log.join('\n');
        if (!of.log || text.length < of.log.length) of.log = text;
      }
    }
    // The shortest course for each thing that did not hold.
    expect(Object.entries(found).map(([p, { seeds, log }]) => `${p}: ${seeds.length} courses, such as ${seeds.slice(0, 5).join(', ')}\n${log}`).join('\n\n')).toBe('');
    // Each way was gone: on top of others' work, asked, and the whole wanted by the host and by the page.
    for (const k of Object.keys(all) as (keyof typeof all)[]) expect(all[k], k).toBeGreaterThan(0);
  }, 3_600_000);
});
