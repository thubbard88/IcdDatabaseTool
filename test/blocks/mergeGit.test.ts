// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { executionChanges } from '../../src/core/blocks/merged';
import { commitChanges, pendingChanges } from '../../src/core/changes';
import { runChecks } from '../../src/core/checks';
import { changeId } from '../../src/core/diff';
import type { Project } from '../../src/core/model/types';
import { jsonRepository } from '../present';
import type { Edit } from './edits';
import { base, ROWS } from './mergeRows';

/** Issue #462. Each row of the table of cases by Git alone, which asks nobody: it stops, or Checks or "How the program runs" says what came out. */

let dir: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
const repo = () => jsonRepository(dir);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'icd-merge-git-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'gc.auto', '0');
  await repo().save(base, 'empty');
  git('add', '-A');
  git('commit', '-qm', 'base');
}, 30_000);
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

/** Both edits on a branch of their own, and then merged. Gives the files that Git stopped at. */
async function merged(a: Edit, b: Edit): Promise<string[]> {
  git('reset', '-q', '--hard');
  git('checkout', '-q', 'main');
  for (const x of ['a', 'b']) try { git('branch', '-qD', x); } catch { /* The first time there is none. */ }
  for (const [who, edit] of [['a', a], ['b', b]] as const) {
    git('checkout', '-qb', who, 'main');
    const got = (await repo().load())!;
    await repo().save(edit(got.project), got.revision);
    git('add', '-A');
    git('commit', '-qm', who);
  }
  git('checkout', '-q', 'a');
  try { git('merge', '-q', '-m', 'merged', 'b'); return []; } catch { return git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean); }
}
const errors = (p: Project) => runChecks(p).findings.filter((f) => f.level === 'Error' && f.where === 'blocks').map((f) => `${f.id} ${f.text}`);

describe('a merge by Git alone', () => {
  it.each(ROWS)('$what', async ({ one, other, save, holds }) => {
    const stopped = await merged(one, other);
    if (stopped.length) {
      expect(stopped.every((f) => /^(blocks|block-types)\//.test(f) || f === 'removed.json' || f === 'people.json'), stopped.join()).toBe(true);
      return;
    }
    const p = (await repo().load())!.project;
    if (save === 'both') { expect(holds!(p)).toBe(true); return; }
    const before = errors(base);
    const found = errors(p).filter((x) => !before.includes(x));
    // An order that nobody had is no error, and is said there.
    const runs = executionChanges(one(base), p).filter((x) => x.what === 'order');
    expect(found.length + runs.length, 'nobody is told').toBeGreaterThan(0);
  }, 30_000);

  it('of two branches that were committed leaves nothing pending, and the comparison with the release still says it', async () => {
    const commit = (e: Edit, who: string): Edit => (p) => { const q = e(p); return commitChanges(q, pendingChanges(q).map(changeId), { author: who, message: who, date: '2026-05-06T07:08:09.000Z' }); };
    const row = ROWS.at(-1)!;
    expect(await merged(commit(row.one, 'Ann'), commit(row.other, 'Ben'))).toEqual([]);
    const p = (await repo().load())!.project;
    expect(pendingChanges(p)).toEqual([]);
    expect(executionChanges(p.committed, p)).toEqual([]);
    expect(executionChanges(base.committed, p).map((x) => x.text)).toEqual([expect.stringContaining('b now runs before a')]);
  }, 30_000);
});
