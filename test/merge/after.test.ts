// @vitest-environment node
import { rmSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { candidateOf, release } from '../../src/core/baselines';
import { commitChanges, pendingChanges } from '../../src/core/changes';
import { historyProblems } from '../../src/core/commits';
import { changeId } from '../../src/core/diff';
import type { Project } from '../../src/core/model/types';
import { named, stored } from '../../src/core/stored/names';
import { copyProject } from '../../src/storage/copyProject';
import { setUpTables } from '../../src/storage/postgresRepository';
import { run } from '../../src/cli/run';
import { embedded } from '../postgresServer';
import { jsonRepository, postgresRepository } from '../present';
import { releasable } from '../releaseFixture';
import { clone, merge, type Edit } from './clone';

/** Issue #464. Two branches with a commit and a release each: what the command makes of them is a project to go on with, in the folder and after a copy into a database. */

vi.setConfig({ testTimeout: 120_000 });
const text = (at: number, field: string, value: string) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, i) => (i === at ? { ...s, [field]: value } : s)) });
const commits = (who: string, e: (p: Project) => Project, date = '2026-02-01T08:00:00.000Z'): Edit => (p) => { const q = named(e(p)); return stored(commitChanges(q, pendingChanges(q).map(changeId), { author: who, message: `${who} did it`, date })); };
const makes = (label: string, at: string): Edit => (p) => { const q = named(p); const r = release(q, candidateOf(q), label, 'A. Writer', at); if (r.error) throw new Error(r.error); return stored(r.project); };
it('is compared, committed and released again, in the folder and in a database', async () => {
  const c = await clone(stored(releasable()));
  await c.branches((p) => makes('3.1', '2026-06-01T08:00:00.000Z')(commits('Ann', text(1, 'description', 'Ann'))(p)), (p) => makes('3.2', '2026-06-02T08:00:00.000Z')(commits('Ben', text(2, 'description', 'Ben'))(p)));
  const r = await merge(c.icd);
  expect(r, JSON.stringify(r)).toMatchObject({ code: 0 });
  const server = await embedded();
  try {
    const on = await server.connect(); await setUpTables(on);
    const pg = () => postgresRepository('air', { connect: () => server.connect(), user: '' } as never);
    await copyProject(jsonRepository(c.icd), pg());
    for (const at of [() => jsonRepository(c.icd), pg]) {
      for (const e of [commits('Cid', text(3, 'description', 'Cid'), '2026-06-03T08:00:00.000Z'), makes('4.0', '2026-06-04T08:00:00.000Z')]) {
        const got = (await at().load())!;
        expect(got.warning).toBeUndefined();
        await at().save(e(got.project), got.revision);
      }
      const p = (await at().load())!.project;
      expect(historyProblems(p)).toEqual([]);
      expect(p.baselines.slice(0, 3).map((b) => [b.label, b.state])).toEqual([['4.0', 'Released'], ['3.2', 'Superseded'], ['3.1', 'Superseded']]);
      expect([p.signals[1].description, p.signals[2].description]).toEqual(['Ann', 'Ben']);
    }
    c.git('add', '-A'); c.git('commit', '-qm', 'x');
    for (const a of [['validate'], ['release', 'check']]) expect((await run([...a, c.icd])).code).not.toBe(30);
    // No commit and no release of either branch is missed.
    for (const b of ['ann', 'main~1']) {
      const to = `${c.top}-${b.replace('~', '')}`;
      c.git('worktree', 'add', '-q', '--detach', to, b);
      const x = await run(['records', c.icd, '--against', `${to}/my icd`]);
      rmSync(to, { recursive: true, force: true });
      expect([b, x.code], x.stdout + x.stderr).toEqual([b, 0]);
    }
  } finally { await server.stop(); }
});
