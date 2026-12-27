// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { approve } from '../../src/core/approvals';
import { candidateOf, release } from '../../src/core/baselines';
import { commitChanges, pendingChanges } from '../../src/core/changes';
import { changeId } from '../../src/core/diff';
import type { Project } from '../../src/core/model/types';
import { named, stored } from '../../src/core/stored/names';
import { ConflictError } from '../../src/storage/repository';
import { checked, postgresRepository } from '../present';
import { releasable } from '../releaseFixture';
import { setting, type Setting, type Who } from './setting';

/**
 * A governed project: a commit, release or approval of one person against what another stored a moment before, which the
 * first has not seen. On the embedded engine, where two cannot act at the very same moment: see governed.test.ts for what a
 * real server does with that. Issue #388.
 */

const NOW = '2026-01-02T03:04:05.000Z';
const described = (p: Project, text: string, i = 0): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
const commit = (p: Project) => commitChanges(p, pendingChanges(p).map(changeId), { message: 'why', author: 'Typed Name', date: NOW });
const done = <T extends { project: Project; error?: string }>(x: T) => { expect(x.error).toBeUndefined(); return x.project; };
const approved = (p: Project, role: string) => done(approve(p, candidateOf(p), role, 'Typed Name', NOW));
const released = (p: Project, label: string) => done(release(p, candidateOf(p), label, 'Typed Name', NOW));

describe('a governed project, and a save that somebody has not seen', () => {
  let s: Setting;
  let id: number;
  let name: string;
  const open = (who: Who) => checked(postgresRepository(name, { connect: async () => ({ query: (sql, values) => s.at[who].query(sql, values), close: () => {}, lost: false }), user: s.as(who), pollMs: 10 }));
  const load = async (who: Who) => { const x = (await open(who).load())!; return { ...x, project: named(x.project) }; };
  type Seen = Awaited<ReturnType<typeof load>>;
  const save = (who: Who, seen: Seen, change: (p: Project) => Project) => open(who).save(stored(change(seen.project)), seen.revision);
  const does = async (who: Who, change: (p: Project) => Project) => save(who, await load(who), change);
  const refused = async (work: Promise<unknown>) => expect(await work.then(() => 'stored', (e: unknown) => e)).toBeInstanceOf(ConflictError);
  const acted = async () => ({ commits: (await s.events(id, 'commit')).length, approvals: (await s.events(id, 'approve')).length, releases: (await s.events(id, 'release')).length });

  beforeAll(async () => { s = await setting({ embedded: true }); }, 60_000);
  beforeEach(async () => { ({ id, name } = await s.governed(releasable())); await s.usualRights(id); });
  afterAll(() => s?.stop());

  it('commits nothing that its author did not see, whether the other saved or committed', async () => {
    await does('ann', (p) => described(p, 'pending'));
    for (const change of [(p: Project) => commit(described(p, 'by bob', 1)), (p: Project) => described(p, 'by bob again', 1)]) {
      const seen = await load('ann');
      await does('bob', change);
      const before = await acted();
      await refused(save('ann', seen, commit));
      expect(await acted()).toEqual(before);
    }
  });

  const approveBoth = async () => { for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as [Who, string][]) await does(who, (p) => approved(p, role)); };

  it('takes an approval and a release neither on a save nor on a commit that was not seen', async () => {
    for (const change of [(p: Project) => commit(described(p, 'by bob', 1)), (p: Project) => described(p, 'by bob again', 1)]) {
      const rita = await load('rita');
      // What the release asks for, as things are when it is looked at.
      await approveBoth();
      const max = await load('max');
      await does('bob', change);
      const before = await acted();
      await refused(save('rita', rita, (p) => approved(p, 'Systems')));
      await refused(open('rita').act!({ kind: 'approve', role: 'Systems' }, rita.revision));
      await refused(save('max', max, (p) => released(p, '9.1')));
      expect(await acted()).toEqual(before);
    }
    expect((await acted()).releases).toBe(0);
  });

  it('takes no approval for content that a commit has replaced', async () => {
    const rita = await load('rita');
    await does('ann', (p) => commit(described(p, 'by ann')));
    await refused(save('rita', rita, (p) => approved(p, 'Systems')));
    expect(await acted()).toEqual({ commits: 1, approvals: 0, releases: 0 });
    expect((await load('eve')).project.approvalRecords).toEqual([]);
  });

  it.each([['one label', '9.1'], ['two labels', '9.2']])('keeps the first of two releases made on the same content, with %s', async (_what, label) => {
    await approveBoth();
    const [first, second] = [await load('max'), await load('max')];
    await save('max', first, (p) => released(p, '9.1'));
    const same = label === '9.1';
    // The other one is another release by its date, so it is not taken for the very same.
    await refused(save('max', second, (p) => done(release(p, candidateOf(p), label, 'Typed Name', '2026-01-03T03:04:05.000Z'))));
    expect(await acted()).toMatchObject({ releases: 1 });
    const now = (await load('max')).project;
    expect(now.baselines.filter((b) => b.state === 'Released').map((b) => b.label)).toEqual(['9.1']);
    // Asked again on what is stored, the server takes another label, and not the same one.
    const again = await s.release(id, 'max', label);
    expect(again.ok).toBe(!same);
  });
});
