// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareSave } from '../../src/extension/prepareSave';
import { SessionHost } from '../../src/extension/session';
import type { Answers, GovernedAct, Question } from '../../src/core/model/governed';
import type { Project } from '../../src/model/types';
import { copyProject } from '../../src/storage/copyProject';
import { LIMITS } from '../../src/storage/acts';
import { checkFormat } from '../../src/storage/jsonFiles';
import type { ToWebview } from '../../src/storage/messages';
import { named } from '../../src/storage/names';
import { setUpTables } from '../../src/storage/postgresRepository';
import { SCHEMA, TABLES } from '../../src/storage/postgresTables';
import { ConflictError, EMPTY, type Stored } from '../../src/storage/repository';
import { approvalStates, approve, removeApproval } from '../../src/webview/lib/approvals';
import { candidateOf, release, releaseBlockers } from '../../src/webview/lib/baselines';
import { changeId } from '../../src/webview/lib/diff';
import { commitChanges, pendingChanges } from '../../src/webview/lib/changes';
import { runChecks } from '../../src/webview/lib/checks';
import { releaseAct } from '../../src/webview/lib/governed';
import { historyProblems, mergeProjects } from '../../src/webview/lib/commits';
import { acceptWarning, withdrawDecision } from '../../src/webview/lib/dispositions';
import { rename } from '../../src/webview/lib/rename';
import { checksum } from '../../src/webview/lib/sha256';
import { setSymbolList } from '../../src/webview/lib/bindings/edit';
import { made, withIntegration } from '../integrationFixture';
import { hasReal, real } from '../postgresServer';
import { checked, jsonRepository, postgresRepository } from '../present';
import { releasable } from '../releaseFixture';
import { setting, type Setting, type Who } from './setting';

/** A governed project through the connector, as the workbench uses it, each person with an account of their own. */

const NOW = '2026-01-02T03:04:05.000Z';
const described = (p: Project, text: string, i = 0): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
const commit = (p: Project, message = 'why') => { const next = commitChanges(p, pendingChanges(p).map(changeId), { message, author: 'Typed Name', date: NOW }); expect(next).not.toBe(p); return next; };
const given = (p: Project, role: string) => { const x = approve(p, candidateOf(p), role, 'Typed Name', NOW); expect(x.error).toBeUndefined(); return x.project; };
const released = (p: Project, label: string) => { const x = release(p, candidateOf(p), label, 'Typed Name', NOW); expect(x.error).toBeUndefined(); return x.project; };
const failure = (work: Promise<unknown>): Promise<any> => work.then(() => expect.fail('It was not refused.'), (e) => e);

describe.skipIf(!hasReal)('a governed project in the workbench', () => {
  let s: Setting;
  let id: number;
  let name: string;
  const open = (who: Who, project = name) => checked(postgresRepository(project, { connect: async () => ({ query: (sql, values) => s.at[who].query(sql, values), close: () => {}, lost: false }), user: s.as(who), pollMs: 10 }));
  /** By name, as the screens have it. */
  const load = async (who: Who) => { const x = (await open(who).load())!; return { ...x, project: named(x.project) }; };
  /** What somebody does to what is stored now, as the extension host saves it. */
  const does = async (who: Who, change: (p: Project) => Project) => {
    const was = await load(who);
    const ready = prepareSave(was.project, change(was.project), 'Typed Name', NOW);
    if ('refused' in ready) throw new Error(ready.refused);
    return open(who).save(ready.project, was.revision);
  };
  /** What the server does at once, on what is stored now. */
  const acts = async (who: Who, act: GovernedAct) => open(who).act!(act, (await load(who)).revision);
  const asks = async <K extends keyof Answers>(who: Who, q: Extract<Question, { about: K }>) => (await open(who).ask!(q)).answer as Answers[K];
  const eventOf = async (role: string) => (await open('eve').load())!.governed!.approvals.find((a) => a.role === role)!.event!;
  const refusals = async () => (await s.events(id, 'refused')).map((e) => [e.login, e.tried]);
  const content = async () => {
    const all: unknown[] = [];
    for (const t of ['project_parts', ...Object.values(TABLES).map((x) => x.table), 'integration_records']) all.push(await s.server.sql(`select x::text from ${SCHEMA}.${t} x where project_id = $1 order by 1`, [id]));
    return JSON.stringify(all);
  };

  beforeAll(async () => { s = await setting(); }, 60_000);
  beforeEach(async () => { ({ id, name } = await s.governed(releasable())); await s.usualRights(id); });
  afterAll(() => s?.stop());

  it('goes from an edit to a release, each step by who may take it', async () => {
    await does('ann', (p) => commit(described(p, 'by ann')));
    expect((await load('eve')).project.approvalRecords).toEqual([]);
    expect(releaseBlockers((await load('max')).project).join()).toContain('missing approval');
    await does('rita', (p) => given(p, 'Systems'));
    await does('rolf', (p) => given(p, 'Safety'));
    const seen = (await load('max')).project;
    // The account and the time of the server, whatever name was typed.
    expect(approvalStates(seen).map((a) => a.current?.name)).toEqual([s.as('rita'), s.as('rolf')]);
    await does('max', (p) => released(p, '9.1'));
    const p = (await load('eve')).project;
    const [b, ...older] = p.baselines;
    expect(b).toMatchObject({ label: '9.1', state: 'Released', actor: s.as('max'), approvals: { missing: [] }, validation: { errors: 0 } });
    expect(b.approvals!.given.map((a) => a.name).sort()).toEqual([s.as('rita'), s.as('rolf')]);
    expect(checksum(b.snapshot)).toBe(b.checksum);
    expect([p.baseline, p.nextRelease, p.history[0].message]).toEqual(['9.1', '9.2', 'why']);
    // Whatever name and date were typed for the commit.
    expect(p.history[0].author).toBe(s.as('ann'));
    expect(p.history[0].date).not.toBe(NOW);
    expect(older.every((x) => x.state === 'Superseded')).toBe(true);
    expect(historyProblems(p)).toEqual([]);

    // The next one takes its place, and nothing is written to it.
    const row = () => s.server.sql(`select data::text, position, xmin::text from ${SCHEMA}.baselines where project_id = $1 and record = '9.1'`, [id]);
    const before = await row();
    await does('bob', (q) => commit(described(q, 'by bob')));
    await does('rita', (q) => given(q, 'Systems'));
    await does('rolf', (q) => given(q, 'Safety'));
    await does('max', (q) => released(q, '9.2'));
    expect((await load('eve')).project.baselines.slice(0, 2).map((x) => [x.label, x.state])).toEqual([['9.2', 'Released'], ['9.1', 'Superseded']]);
    expect(await row()).toEqual(before);
    expect(await s.rows('eve', 'select icd_governed.verify($1)', [id])).toEqual([]);
  });

  it('gives back the revision of what is stored, or lets the next look bring what the server made of it', async () => {
    const r = open('ann');
    const was = (await r.load())!;
    const edited = described(named(was.project), 'x');
    const revision = await r.save(edited, was.revision);
    expect((await load('ann')).revision).toBe(revision);
    // Saved again, it is there already.
    expect(await open('ann').save(edited, was.revision)).toBe(revision);

    // A commit gets the account and the time of the server. Whoever saves on it before the next look is told, and combines without a question.
    const next = commit(edited);
    const typed1 = await r.save(next, revision);
    const e = await failure(open('ann').save(described(next, 'y', 1), typed1)) as ConflictError;
    expect(e).toBeInstanceOf(ConflictError);
    const { merged, conflicts } = mergeProjects(next, described(next, 'y', 1), named(e.stored!.project));
    expect(conflicts).toEqual([]);
    expect(merged.history[0]).toMatchObject({ message: 'why', author: s.as('ann') });
    await open('ann').save(merged, e.stored!.revision);
    // The same when the answer to the commit was lost, and it is saved again on what was there before.
    const lost = await failure(open('ann').save(next, revision)) as ConflictError;
    const again = mergeProjects(edited, next, named(lost.stored!.project));
    expect([again.conflicts.length, again.merged.history.length]).toEqual([0, next.history.length]);
    await open('ann').save(again.merged, lost.stored!.revision);
    expect(await s.events(id, 'commit')).toHaveLength(1);
    await does('ann', (p) => commit(p, 'the rest'));

    const reviewer = open('rita');
    const before = (await reviewer.load())!;
    const seen = vi.fn();
    const watching = reviewer.watch!(seen, () => {});
    const typed = given(named(before.project), 'Systems');
    const mine = await reviewer.save(typed, before.revision);
    await vi.waitFor(() => expect(seen).toHaveBeenCalled());
    watching.dispose();
    expect(seen.mock.calls[0][0].project.approvalRecords).toMatchObject([{ name: s.as('rita') }]);
    // Whoever saves on it before that is told, and nothing is lost.
    expect(await failure(open('rita').save(removeApproval(typed, typed.approvalRecords![0]), mine))).toBeInstanceOf(ConflictError);
  });

  it('keeps the edits and says what was refused, when one save holds both', async () => {
    const was = await load('ann');
    // An editor who may not release: the edits are in the same save as the release.
    const before = await content();
    const both = released(given(given(commit(described(was.project, 'kept')), 'Systems'), 'Safety'), '9.1');
    const oneAct: Project = { ...released(given(given(was.project, 'Systems'), 'Safety'), '9.1'), approvalRecords: was.project.approvalRecords, signals: described(was.project, 'kept').signals };
    const e = await failure(open('ann').save(oneAct, was.revision));
    expect(e.message).toBe('Nothing was written. This account may not release. Your edits are still in the workbench, and not stored.');
    expect(await refusals()).toEqual([[s.as('ann'), 'release']]);
    expect(await content()).toBe(before);
    // Several acts, of which a later one is refused: all of it, or none.
    expect((await failure(open('ann').save(both, was.revision))).message).toBe('Nothing was written. This account may not give this approval. Your edits are still in the workbench, and not stored.');
    expect(await s.events(id, 'commit')).toEqual([]);
    expect(await content()).toBe(before);
    // The same edits can be saved without it, on what they were made on.
    await open('ann').save(described(was.project, 'kept'), was.revision);
    expect((await load('eve')).project.signals[0].description).toBe('kept');
  });

  it('keeps the edits in the session, and tells the page what was refused', async () => {
    const posts: ToWebview[] = [];
    const last = <T extends ToWebview['type']>(type: T) => posts.filter((m): m is Extract<ToWebview, { type: T }> => m.type === type).pop();
    const host = new SessionHost(() => open('ann'), { post: (m) => posts.push(m), ask: async () => undefined, error: () => {}, show: () => {}, reopen: () => {} }, { known: 'Ann', need: async () => 'Ann' });
    await host.start(s.server.at(name, s.as('ann')));
    const { session, revision } = last('project')!;
    const was = (await load('ann')).project;
    // The decision is within the rights of an editor, the approval is not.
    const warning = runChecks(was).findings.find((f) => f.level === 'Warning')!;
    const mine = described(given(acceptWarning(was, warning, 'is meant so', 'Typed Name', NOW), 'Systems'), 'mine');
    const before = await content();
    await host.receive({ type: 'save', session, version: 1, base: revision, project: mine });
    expect(last('saveFailed')!.message).toBe('Nothing was written. This account may not give this approval. Your edits are still in the workbench, and not stored.');
    expect([last('saved'), await content()]).toEqual([undefined, before]);
    expect(host.shown!.project.signals[0].description).toBe('mine');
    // Without the approval the rest goes through, from where it was.
    await host.receive({ type: 'save', session, version: 2, base: revision, project: { ...mine, approvalRecords: was.approvalRecords } });
    expect(last('saved')).toMatchObject({ version: 2 });
    const now = (await load('eve')).project;
    expect([now.signals[0].description, now.dispositions!.length]).toEqual(['mine', 1]);
  });

  it('does not show an approval from before the project was governed as one that counts', async () => {
    const was = given({ ...releasable(), approvals: ['Systems', 'Safety'] }, 'Systems');
    const own = await s.governed(was);
    await s.usualRights(own.id);
    expect(was.approvalRecords).toHaveLength(1);
    expect((await open('eve', own.name).load())!.project.approvalRecords).toEqual([]);
  });

  it('takes a new name of an LRU and of a bus, saved and committed, together or one after the other', async () => {
    const rows = await s.server.sql(`select value::text from ${SCHEMA}.project_parts where project_id = $1 and name = 'oldNames'`, [id]);
    await does('ann', (p) => rename(rename(p, 'devices', 'FCC-A', 'FLIGHT-1'), 'buses', 'CAN-A', 'BUS-ONE'));
    let p = (await load('bob')).project;
    expect(pendingChanges(p).map((c) => [changeId(c), c.after])).toEqual([['devices/ICD-DEV-0004/name', 'FLIGHT-1'], ['buses/ICD-BUS-0001/name', 'BUS-ONE']]);
    await does('bob', (q) => commit(q, 'new names'));
    p = (await load('ann')).project;
    expect([pendingChanges(p), historyProblems(p), p.history[0].message]).toEqual([[], [], 'new names']);
    await does('ann', (q) => commit(rename(q, 'devices', 'FLIGHT-1', 'FLIGHT-2'), 'again'));
    p = (await load('eve')).project;
    expect([p.devices.some((d) => d.id === 'FLIGHT-2'), pendingChanges(p)]).toEqual([true, []]);
    expect(historyProblems(p)).toEqual([]);
    // The former names in there are of projects from before LRUs had IDs. A rename does not touch them.
    expect(await s.server.sql(`select value::text from ${SCHEMA}.project_parts where project_id = $1 and name = 'oldNames'`, [id])).toEqual(rows);
  });

  it('records several commits of one save one by one', async () => {
    await does('ann', (p) => commit(described(commit(described(p, 'one'), 'first'), 'two', 1), 'second'));
    const p = (await load('eve')).project;
    expect(p.history.slice(0, 2).map((h) => h.message)).toEqual(['second', 'first']);
    expect((await s.events(id, 'commit')).map((e) => e.after)).toEqual(p.history.slice(0, 2).map((h) => h.design).reverse());
    expect(historyProblems(p)).toEqual([]);
  });

  it('records a decision and its withdrawal, which end the approvals on screen too', async () => {
    const finding = runChecks((await load('ann')).project).findings.find((f) => f.level === 'Warning')!;
    await does('rita', (p) => given(p, 'Systems'));
    await does('ann', (p) => acceptWarning(p, finding, 'is meant so', 'Typed Name', NOW));
    let p = (await load('eve')).project;
    expect(p.dispositions).toMatchObject([{ finding: finding.id, reason: 'is meant so', reviewer: s.as('ann') }]);
    expect(p.dispositions![0].date).not.toBe(NOW);
    expect(p.approvalRecords).toEqual([]);
    await does('rita', (q) => given(q, 'Systems'));
    expect((await failure(does('ann', (q) => withdrawDecision(q, finding.id)))).message).toContain('taken back at once and with a reason');
    expect((await failure(acts('ann', { kind: 'withdraw', finding: finding.id, reason: ' ' }))).message).toContain('and why');
    expect((await failure(acts('rita', { kind: 'withdraw', finding: finding.id, reason: 'x' }))).message).toContain('may not edit');
    expect((await acts('ann', { kind: 'withdraw', finding: finding.id, reason: 'it is wrong after all' }))!.project.dispositions).toEqual([]);
    p = (await load('eve')).project;
    expect([p.dispositions, p.approvalRecords]).toEqual([[], []]);
    expect((await s.events(id, 'decide')).map((e) => [e.login, e.reason])).toEqual([[s.as('ann'), 'is meant so'], [s.as('ann'), 'it is wrong after all']]);
  });

  it('releases with, and withdraws, an accepted warning that names an LRU or a bus, which are stored by ID', async () => {
    const start = (await load('ann')).project;
    const finding = runChecks(start).findings.find((f) => f.level === 'Warning' && [...start.buses, ...start.devices].some((x) => f.id.includes(x.name!)))!;
    await does('ann', (p) => acceptWarning(p, finding, 'is meant so', 'Typed Name', NOW));
    const [kept] = await s.server.sql(`select record from ${SCHEMA}.dispositions where project_id = $1`, [id]);
    expect(kept.record).not.toBe(finding.id);
    await does('rita', (p) => given(p, 'Systems'));
    await does('rolf', (p) => given(p, 'Safety'));
    // As the screens ask for it: in names, and at once.
    const { project: seen } = await load('max');
    const got = releaseAct(seen, candidateOf(seen), '9.1', (await open('max').load())!.governed!, NOW);
    if ('error' in got) throw new Error(got.error);
    await acts('max', got.act);
    expect((await load('eve')).project.baselines[0].validation!.decisions!.map((d) => d.finding)).toEqual([kept.record]);
    expect((await acts('ann', { kind: 'withdraw', finding: finding.id, reason: 'it is wrong after all' }))!.project.dispositions).toEqual([]);
  });

  it('takes an approval back, and keeps that it was given', async () => {
    await does('rita', (p) => given(p, 'Systems'));
    expect((await failure(does('rita', (p) => removeApproval(p, p.approvalRecords![0])))).message).toContain('taken back at once and with a reason');
    const event = await eventOf('Systems');
    expect((await failure(acts('ann', { kind: 'revoke', event, reason: 'x' }))).message).toContain('may not revoke');
    expect((await failure(acts('rita', { kind: 'revoke', event, reason: '' }))).message).toContain('Give a reason');
    await acts('rita', { kind: 'revoke', event, reason: 'looked at the wrong one' });
    expect((await load('eve')).project.approvalRecords).toEqual([]);
    expect([(await s.events(id, 'approve')).length, (await s.events(id, 'revoke')).length]).toEqual([1, 1]);
  });

  it('approves and releases at once, for people who may not edit, and tells how the project stands', async () => {
    await does('ann', (p) => commit(described(p, 'by ann')));
    const seen = (await load('rita')).revision;
    const now = (await open('rita').act!({ kind: 'approve', role: 'Systems' }, seen))!;
    expect(now.governed).toMatchObject({ account: s.as('rita'), rights: [{ right: 'review', role: 'Systems' }], rules: { number: 1, required: ['Systems', 'Safety'], selfApproval: false }, commits: 1, releases: 0, approvals: [{ role: 'Systems', name: s.as('rita'), verified: true, counts: true }] });
    expect(now.revision).toBe((await load('rita')).revision);
    // What was on screen was overtaken by that.
    expect(await failure(open('rolf').act!({ kind: 'approve', role: 'Safety' }, seen))).toBeInstanceOf(ConflictError);
    expect((await failure(acts('rita', { kind: 'approve', role: 'Safety' }))).message).toContain('may not give this approval');
    await acts('rolf', { kind: 'approve', role: 'Safety' });
    const p = (await load('max')).project;
    const [b] = released(p, '9.1').baselines;
    const act: GovernedAct = { kind: 'release', release: { label: '9.1', validation: b.validation, generator: b.generator }, next: '9.2' };
    expect((await failure(acts('rolf', act))).message).toContain('may not release');
    const done = (await acts('max', act))!;
    expect([done.project.baselines[0].actor, done.project.nextRelease, done.governed!.releases]).toEqual([s.as('max'), '9.2', 1]);
    // Once each, although each was asked on a connection that also answers questions.
    expect(await refusals()).toEqual([[s.as('rita'), 'approve'], [s.as('rolf'), 'release']]);
    expect(await s.rows('eve', 'select icd_governed.verify($1)', [id])).toEqual([]);
  });

  it('says what to look at when an account cannot have rights', async () => {
    for (const account of [s.as('eve').toUpperCase(), s.server.at('').user]) expect((await failure(acts('manager', { kind: 'right', account, right: 'read', give: true, reason: 'x' }))).message).toMatch(/This account cannot have rights here\. Check that it is spelled exactly as it signs in.*icd_members, to edit, or icd_readers\./);
  });

  it('changes rights and rules, and answers what the screens ask', async () => {
    const was = (await load('manager')).revision;
    await does('ann', (p) => described(p, 'meanwhile'));
    // About the account, so it does not matter what changed in the project. The rest is brought by the watch.
    expect(await open('manager').act!({ kind: 'right', account: s.as('eve'), right: 'edit', give: true, reason: 'helps out' }, was)).toBeUndefined();
    await does('eve', (p) => described(p, 'by eve'));
    await acts('manager', { kind: 'right', account: s.as('eve'), right: 'edit', give: false, reason: 'done' });
    expect((await failure(acts('ann', { kind: 'right', account: s.as('ann'), right: 'release', give: true, reason: 'x' }))).message).toContain('may not give or take rights');
    await acts('rita', { kind: 'approve', role: 'Systems' });
    const now = (await acts('manager', { kind: 'rules', seen: 1, required: ['Systems'], selfApproval: true, reason: 'two people only' }))!;
    expect(now.governed).toMatchObject({ rules: { number: 2, required: ['Systems'], selfApproval: true }, approvals: [{ role: 'Systems', counts: false }] });
    expect((await failure(acts('manager', { kind: 'rules', seen: 1, required: ['Safety'], selfApproval: true, reason: 'x' }))).message).toContain('changed by somebody else meanwhile');

    expect(await asks('eve', { about: 'protection' })).toEqual({ problems: [], altered: [] });
    const rights = await asks('eve', { about: 'rights' });
    expect(rights).toContainEqual({ account: s.as('rita'), right: 'review', role: 'Systems', holds: true });
    expect(rights).toHaveLength(7);
    const { list, more } = await asks('eve', { about: 'events' });
    expect([more, list[0].number, list.at(-1)]).toEqual([false, list.length, expect.objectContaining({ number: 1, action: 'governed', manager: s.as('manager'), required: ['Systems', 'Safety'], selfApproval: false })]);
    expect(list.slice(0, 3)).toMatchObject([
      { action: 'policy', account: s.as('manager'), required: ['Systems'], selfApproval: true, reason: 'two people only' },
      { action: 'approve', account: s.as('rita'), role: 'Systems' }, { action: 'right', to: s.as('eve'), right: 'edit', given: false, reason: 'done' },
    ]);
    expect((await asks('eve', { about: 'events', before: list[2].number })).list).toEqual(list.slice(3));
    expect((await asks('eve', { about: 'refusals' })).list).toMatchObject([{ account: s.as('ann'), tried: 'right', why: 'This account may not give or take rights.' }]);
    // More than fit on a page.
    for (let i = 0; i < 100; i++) await s.right(id, 'eve', 'edit', '', i % 2 === 0);
    const first = await asks('eve', { about: 'events' });
    expect([first.more, first.list.length]).toEqual([true, 100]);
    expect((await asks('eve', { about: 'events', before: first.list.at(-1)!.number })).list).toHaveLength(list.length);

    await s.server.sql('alter table icd_workbench.signals disable row level security');
    try { expect((await asks('eve', { about: 'protection' })).problems.join()).toContain('signals has no row security'); } finally { await s.server.sql('alter table icd_workbench.signals enable row level security'); }
    await expect(open('ann', (await s.project(releasable())).name).ask!({ about: 'rights' })).rejects.toThrow('not governed');
  }, 60_000);

  it('hands back what the server made of a commit, and the next save goes on from it', async () => {
    const r = open('ann');
    const was = (await r.load())!;
    const told: Stored[] = [];
    const next = commit(described(named(was.project), 'x'));
    const revision = await r.save(next, was.revision, undefined, undefined, (x) => told.push(x));
    expect(told).toHaveLength(1);
    expect([told[0].revision, told[0].project.history[0].author, told[0].governed!.commits]).toEqual([revision, s.as('ann'), 1]);
    expect((await load('eve')).revision).toBe(revision);
    // Only the working copy, which is stored as it was handed in: there is nothing to tell.
    await r.save(described(named(told[0].project), 'y', 1), revision, undefined, undefined, (x) => told.push(x));
    expect(told).toHaveLength(1);
  });

  it('tells the page of one’s own commit and approvals without a word of changed files', async () => {
    const posts: ToWebview[] = [];
    const all = <T extends ToWebview['type']>(type: T) => posts.filter((m): m is Extract<ToWebview, { type: T }> => m.type === type);
    const errors: string[] = [];
    const host = (who: Who) => new SessionHost(() => open(who), { post: (m) => posts.push(m), ask: async () => undefined, error: (m) => errors.push(m), show: () => {}, reopen: () => {} }, { known: 'Typed Name', need: async () => 'Typed Name' });
    const ann = host('ann');
    await ann.start(s.server.at(name, s.as('ann')));
    const { session, revision, governed } = all('project')[0];
    expect(governed).toMatchObject({ account: s.as('ann'), commits: 0 });
    const committed = commit(described((await load('ann')).project, 'x'));
    await ann.receive({ type: 'save', session, version: 1, base: revision, project: committed, act: 'commit' });
    const [saved] = all('saved');
    expect((saved.stored as Project).history[0].author).toBe(s.as('ann'));
    expect(all('access').at(-1)).toMatchObject({ governed: { commits: 1 } });
    await ann.receive({ type: 'save', session, version: 2, base: saved.revision, project: described((await load('ann')).project, 'y', 1) });
    expect([all('saved').length, all('conflict').length, all('project').length, errors]).toEqual([2, 0, 1, []]);
    await ann.receive({ type: 'govern', session, id: 1, base: all('saved')[1].revision, act: { kind: 'approve', role: 'Systems' } });
    expect(all('governed')).toEqual([{ type: 'governed', session, id: 1, why: expect.stringContaining('may not give this approval') }]);
    await ann.closed();

    posts.length = 0;
    const rita = host('rita');
    await rita.start(s.server.at(name, s.as('rita')));
    const seen = all('project')[0];
    expect(seen.readOnly).toContain('Editing needs the right to edit');
    await rita.receive({ type: 'govern', session: seen.session, id: 2, base: seen.revision, act: { kind: 'approve', role: 'Systems' } });
    expect((all('governed')[0].stored!.project as Project).approvalRecords).toMatchObject([{ role: 'Systems', name: s.as('rita') }]);
    expect(all('access').at(-1)).toMatchObject({ readOnly: seen.readOnly, governed: { approvals: [{ counts: true }] } });
    await rita.receive({ type: 'question', session: seen.session, id: 3, question: { about: 'rights' } });
    expect(all('answer')[0]).toMatchObject({ id: 3, answer: { about: 'rights' } });
    // Asked again on what was on screen before.
    await rita.receive({ type: 'govern', session: seen.session, id: 4, base: seen.revision, act: { kind: 'approve', role: 'Systems' } });
    expect(all('governed')[1]).toMatchObject({ id: 4, why: expect.stringContaining('changed meanwhile'), stored: { revision: all('governed')[0].stored!.revision } });
    await rita.closed();
    expect(errors).toEqual([]);
  });

  it('refuses an approval on rules that changed since it was opened, also when the project looks the same', async () => {
    const was = await load('rita');
    await s.call('manager', 'set_policy', id, ['Systems', 'Safety'], true, 'two people only');
    expect(await failure(open('rita').save(given(was.project, 'Systems'), was.revision))).toBeInstanceOf(ConflictError);
    expect(await s.events(id, 'approve')).toEqual([]);
  });

  it('lets nobody edit who may only approve, release or read, and says so', async () => {
    const before = await content();
    for (const who of ['rita', 'max', 'eve'] as Who[]) expect((await failure(does(who, (p) => described(p, 'mine')))).message).toContain('has no right to edit it. Your edits are still in the workbench.');
    expect((await failure(does('ann', (p) => ({ ...p, approvals: ['Systems'] })))).message).toContain('are rules of this governed project');
    expect(await content()).toBe(before);
  });

  it('stores targets, bindings and configurations, which end no approval and make nobody an author', async () => {
    await does('bob', (p) => commit(described(p, 'by bob')));
    await does('rita', (p) => given(p, 'Systems'));
    await does('ann', (p) => withIntegration(p));
    const p = (await load('eve')).project;
    expect(p.signalBindings).toHaveLength(4);
    expect(p.approvalRecords).toHaveLength(1);
    expect(await s.server.sql('select login_id from icd_governed.contributors where project_id = $1', [id])).toEqual([]);
    expect((await failure(does('rita', (q) => ({ ...q, signalBindings: q.signalBindings!.slice(1) })))).message).toContain('no right to edit');
  });

  it('takes a list of names, and is made of a project with one (#339)', async () => {
    const listed = (p: Project) => made(setSymbolList(p, { id: 'ICD-TGT-0001', file: 'build.csv', read: NOW, symbols: [{ name: 'a' }] })).project;
    await does('ann', (p) => listed(described(p, 'mine')));
    expect((await load('eve')).project.symbolLists).toHaveLength(1);
    const before = await content();
    const why = (await failure(does('ann', (p) => made(setSymbolList(p, { id: 'ICD-TGT-0001', file: 'build.csv', read: NOW, symbols: [{ name: 'x'.repeat(LIMITS.list) }] })).project))).message;
    expect(why).toContain('Nothing was written. The list of names from build.csv is longer');
    expect(await content()).toBe(before);

    const other = await s.project(releasable());
    const govern = () => s.server.sql(`select icd_governed.govern($1, $2, '{Systems}', false, 'test')`, [other.id, s.as('manager')]).then(() => 'governed', (e: Error) => e.message);
    const store = () => open('ann', other.name);
    const was = (await store().load())!;
    await store().save(listed(was.project), was.revision);
    // One that makes no sense stops it, and the message names the row.
    const set = (data: string) => s.server.sql(`update ${SCHEMA}.integration_records set data = ${data} where project_id = $1 and kind = 'symbolList'`, [other.id]);
    await set(`(data::jsonb || '{"more":1}')::json`);
    expect(await govern()).toContain('the row "ICD-TGT-0001" of the table integration_records');
    await set(`(data::jsonb - 'more')::json`);
    expect(await govern()).toBe('governed');
    expect((await open('manager', other.name).load())!.project.symbolLists).toHaveLength(1);
  });

  it('keeps a variable with a unit, and stays closed to versions that do not know governed projects', async () => {
    const format = async () => (await s.server.sql(`select format from ${SCHEMA}.projects where id = $1`, [id]))[0].format;
    expect(await format()).toBe(1004);
    // What each version before did with the number it found.
    expect(() => checkFormat(1004, 'The format of the project')).toThrow('newer version');
    const withUnit = (p: Project): Project => ({ ...p, mappings: p.mappings.map((m, i) => (i ? m : { ...m, unit: 'm/s' })) });
    expect(await open('ann').conversion!(withUnit((await load('ann')).project))).toBeUndefined();
    await does('ann', (p) => commit(withUnit(p)));
    expect(await format()).toBe(1005);
    expect((await load('eve')).project.committed.mappings[0].unit).toBe('m/s');
  });

  it('combines the work of two editors after a conflict, commits included', async () => {
    const was = await load('bob');
    await does('ann', (p) => commit(described(p, 'by ann')));
    const mine = commit(described(was.project, 'by bob', 1));
    const e = await failure(open('bob').save(mine, was.revision)) as ConflictError;
    const { merged, conflicts } = mergeProjects(was.project, mine, named(e.stored!.project));
    expect(conflicts).toEqual([]);
    await open('bob').save(merged, e.stored!.revision);
    const p = (await load('eve')).project;
    expect(p.committed.signals.slice(0, 2).map((x) => x.description)).toEqual(['by ann', 'by bob']);
    expect(historyProblems(p)).toEqual([]);
    expect((await s.events(id, 'commit')).map((x) => x.login)).toEqual([s.as('ann'), s.as('bob')]);
  });

  it('is not there for an account without a right, also when it wants the name, nor for the administrator', async () => {
    const hidden = await s.governed(releasable());
    expect(await open('ann', hidden.name).load()).toBeUndefined();
    expect((await failure(open('ann', hidden.name).save(releasable(), EMPTY))).message).toContain('may not see. Choose another name');
    const admin = checked(postgresRepository(name, { connect: () => s.server.connect(), user: s.server.at('').user }));
    expect((await failure(admin.load())).message).toContain('has no right in it');
  });

  it('is copied out as an ordinary project', async () => {
    await does('rita', (p) => given(p, 'Systems'));
    const folder = mkdtempSync(join(tmpdir(), 'governed-'));
    try {
      await copyProject(open('eve'), checked(jsonRepository(folder)));
      expect((await checked(jsonRepository(folder)).load())!.project.approvalRecords).toMatchObject([{ role: 'Systems', name: s.as('rita') }]);
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });

  it('beside it, an ordinary project is stored to the byte as in a database without the protection', async () => {
    const without = await real();
    try {
      const c = await without.connect();
      await setUpTables(c);
      c.close();
      const rows = [];
      for (const [sql, connect, user] of [[(q: string, v: unknown[]) => without.sql(q, v), () => without.connect(), without.at('').user], [(q: string, v: unknown[]) => s.server.sql(q, v), async () => ({ query: (q: string, v?: unknown[]) => s.at.ann.query(q, v), close: () => {}, lost: false }), s.as('ann')]] as const) {
        const r = () => checked(postgresRepository('ordinary', { connect, user }));
        const first = await r().save(releasable(), EMPTY);
        const p = commit(described(named((await r().load())!.project), 'x'));
        const second = await r().save(p, first);
        const done = released(given(p, p.approvals[0]), '9.1');
        const third = await r().save(released(commit(described(done, 'more')), '9.2'), second);
        const removed = (await r().load())!.project;
        const last = await r().save(removeApproval(removed, removed.approvalRecords![0]), third);
        const held: unknown[] = [first, second, third, last];
        for (const t of ['project_parts', ...Object.values(TABLES).map((x) => x.table)]) held.push(await sql(`select to_jsonb(x) - 'project_id' as x, ${t === 'project_parts' ? 'value' : 'data'}::text as data from ${SCHEMA}.${t} x where project_id = (select id from ${SCHEMA}.projects where name = $1) order by ${t === 'project_parts' ? 'name' : 'position, record, copy'}`, ['ordinary']));
        rows.push(held);
      }
      expect(rows[1]).toEqual(rows[0]);
      // As ever, the earlier release says itself that it is superseded.
      expect((await s.server.sql(`select state from ${SCHEMA}.baselines b join ${SCHEMA}.projects p on p.id = b.project_id where p.name = 'ordinary' and label = '9.1'`))[0].state).toBe('Superseded');
    } finally { await without.stop(); }
  });
});
