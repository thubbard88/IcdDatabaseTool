import { describe, expect, it } from 'vitest';
import { played } from './playedWorkbench';

/* Issue #389: whatever crosses, an edit is stored, on the page, among the kept edits, or given up by an answer. ICD_COURSES=from-to plays others. */

const [from, to] = (process.env.ICD_COURSES ?? '1-60').split('-').map(Number);

describe('any course of edits, saves, commits, moves, closings, crashes and changes by others', () => {
  it('loses no edit, says nothing is saved that is not, and mixes no projects', async () => {
    const found: Record<string, { seeds: number[]; log: string }> = {};
    for (let seed = from; seed <= to; seed++) {
      const { problems, log } = await played(seed);
      for (const p of new Set(problems.map((x) => x.replace(/:.*/, '')))) {
        const of = (found[p] ??= { seeds: [], log: '' });
        of.seeds.push(seed);
        const text = log.join('\n');
        if (!of.log || text.length < of.log.length) of.log = text;
      }
    }
    // The shortest course for each thing that did not hold.
    expect(Object.entries(found).map(([p, { seeds, log }]) => `${p}: ${seeds.length} courses, such as ${seeds.slice(0, 5).join(', ')}\n${log}`).join('\n\n')).toBe('');
  }, 3_600_000);
});
