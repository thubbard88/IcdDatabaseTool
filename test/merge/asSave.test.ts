// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { conflictId } from '../../src/core/diff';
import type { Project } from '../../src/core/model/types';
import { shownTogether, together } from '../../src/core/together';
import { base as software, ROWS } from '../blocks/mergeRows';
import { dice, edited, randomModel } from '../blocks/mergePairs';
import { readFolder } from '../folder';
import { jsonRepository } from '../present';
import { clone, merge, saved, unmarked, type Clone } from './clone';

/** Issue #464. What the command writes is, to the byte, what a save of our version on top of theirs leaves. */

const read = async (folder: string) => (await jsonRepository(folder).load())!.project;
/** The three versions, read from what Git has checked out. */
async function three(c: Clone): Promise<{ base: Project; ours: Project; theirs: Project; files: Record<string, string> }> {
  const at = async (commit: string) => { const to = `${c.top}/../${c.top.split('/').pop()}-${commit.replace(/\W/g, '')}`; c.git('worktree', 'add', '-q', '--detach', to, commit); try { const icd = `${to}/my icd`; return { p: await read(icd), files: Object.fromEntries(Object.entries(readFolder(icd)).filter(([n]) => !/(^|\/)\./.test(n))) }; } finally { c.git('worktree', 'remove', '--force', to); } };
  const [b, o, t] = [await at('main~1'), await at('main'), await at('ann')];
  return { base: b.p, ours: o.p, theirs: t.p, files: t.files };
}
/** Finishes the merge with these answers in turn, and gives what the command said last. */
async function finish(c: Clone, side: 'mine' | 'theirs') {
  let r = await merge(c.icd);
  expect(r, JSON.stringify(r)).toHaveProperty('questions');
  const choose = r.questions.flatMap((q: { number: number }) => ['--choose', `${q.number}=${side}`]);
  if (r.questions.length) r = await merge(c.icd, ...choose);
  expect(r, JSON.stringify(r)).toHaveProperty('unfit');
  const accept = r.unfit.flatMap((u: { key: string }) => ['--accept', u.key]);
  return accept.length ? merge(c.icd, ...choose, ...accept) : r;
}
async function sameAsSave(c: Clone, side: 'mine' | 'theirs'): Promise<void> {
  const v = await three(c);
  const conflicts = shownTogether(v.base, v.ours, v.theirs).conflicts;
  const { merged } = shownTogether(v.base, v.ours, v.theirs, Object.fromEntries(conflicts.map((x) => [conflictId(x), side === 'mine' ? 'local' as const : 'disk' as const])));
  const alone = together(v.base, v.ours, v.theirs);
  const want = await saved(v.files, async (dir) => { const now = (await jsonRepository(dir).load())!; await jsonRepository(dir).save('project' in alone ? alone.project : merged, now.revision); });
  const r = await finish(c, side);
  expect(r, JSON.stringify(r)).toMatchObject({ code: 0 });
  expect(unmarked(c.files())).toEqual(unmarked(want));
}

// PAIRS looks at every row, and at that many random pairs.
describe('the result is that of a save', () => {
  it.each(ROWS.filter((_row, i) => process.env.PAIRS || i % 5 === 1))('$what', async ({ one, other }) => {
    const c = await clone(software);
    // A merge that Git made alone is looked at as well, before it is committed.
    await c.branches(one, other, 'merge', '-q', '--no-commit', '--no-ff', 'ann');
    await sameAsSave(c, 'mine');
  }, 60_000);

  it('for random edits of two people', async () => {
    const PAIRS = Number(process.env.PAIRS ?? 3);
    for (let seed = Number(process.env.FROM ?? 0), n = 0; n < PAIRS; seed++, n++) {
      const d = dice(seed + 1);
      const start = randomModel(d);
      const c = await clone(start);
      const [a, b] = [edited(start, d, 4).project, edited(start, d, 4).project];
      await c.branches(() => a, () => b, 'merge', '-q', '--no-commit', '--no-ff', 'ann');
      try { await sameAsSave(c, seed % 2 ? 'mine' : 'theirs'); } catch (e) { throw new Error(`seed ${seed}`, { cause: e }); }
    }
  }, 600_000);
});
