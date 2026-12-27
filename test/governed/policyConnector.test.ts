// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { approve } from '../../src/core/approvals';
import { candidateOf, release, releaseBlockers } from '../../src/core/baselines';
import { commitChanges, pendingChanges } from '../../src/core/changes';
import { changeId } from '../../src/core/diff';
import { acceptWarning } from '../../src/core/dispositions';
import { checkStanding, checkState, eventText, governedPolicy, missingRoles, nameCheckerSql, POLICY_WAITS, policyBlocker, releaseAct, releaseBlocker, reportDiffers, rightsToGive, rulesAct, weakened } from '../../src/core/governed';
import type { Answers, GovernedAct, Question } from '../../src/core/model/governed';
import type { Project } from '../../src/core/model/types';
import { evaluateRelease } from '../../src/core/releaseEvaluation';
import { policyIn, PRESETS, presetPolicy, rulingSum, type PolicyValues, type ReleasePolicy } from '../../src/core/releasePolicy';
import { approvalsUnderPolicy } from '../../src/core/releaseRule';
import { editRecords } from '../../src/core/editRecords';
import { runChecks } from '../../src/core/checks';
import { named } from '../../src/core/stored/names';
import { prepareSave } from '../../src/extension/prepareSave';
import { SessionHost } from '../../src/extension/session';
import { copyProject } from '../../src/storage/copyProject';
import type { ToWebview } from '../../src/storage/messages';
import { carryOut, perform } from '../../src/storage/postgresGoverned';
import { protectionForms } from '../../src/storage/postgresProtection';
import { SCHEMA } from '../../src/storage/postgresTables';
import { ConflictError } from '../../src/storage/repository';
import { hasReal } from '../postgresServer';
import { checked, jsonRepository, postgresRepository } from '../present';
import { releasable } from '../releaseFixture';
import { CHECKER, checking, type Checking } from './checking';
import { setting, type Setting, type Who } from './setting';

/** Issues #403 and #405: the release policy and the second check of a governed project through the connector, as the workbench uses it. */

const NOW = '2026-01-02T03:04:05.000Z';
const described = (p: Project, text: string): Project => ({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, description: text })) });
const commit = (p: Project) => commitChanges(p, pendingChanges(p).map(changeId), { message: 'why', author: 'Typed Name', date: NOW });
const given = (p: Project, role: string) => { const x = approve(p, candidateOf(p), role, 'Typed Name', NOW); expect(x.error).toBeUndefined(); return x.project; };
const failure = (work: Promise<unknown>): Promise<Error> => work.then(() => expect.fail('It was not refused.'), (e) => e as Error);
/** Nothing in the sample stands in its way but the approvals. */
const LOOSE: PolicyValues = { rules: { ...PRESETS.development.rules, approvals: 'block' }, files: [] };
/** Every open warning waits for a reason. */
const STRICT: PolicyValues = { ...LOOSE, rules: { ...LOOSE.rules, warnings: 'settle', receivers: 'settle' } };

/** The embedded engine has one session for all, so each transaction, and each question beside one, waits until the one before is over, also those of the test itself. */
function takingTurns(s: Setting) {
  let last = Promise.resolve();
  const turn = () => { let done = () => {}; const before = last; last = new Promise((r) => { done = r; }); return before.then(() => done); };
  const alone = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => { const done = await turn(); try { return await f(...a); } finally { done(); } };
  const at = { ...s.at };
  for (const who of Object.keys(at) as Who[]) s.at[who] = { ...at[who], query: alone((sql: string, values?: unknown[]) => at[who].query(sql, values)) };
  s.server.sql = alone(s.server.sql);
  return (who: Who) => {
    let mine: (() => void) | undefined;
    return {
      close: () => { mine?.(); mine = undefined; }, lost: false,
      query: async (sql: string, values?: unknown[]) => {
        if (mine) {
          try { return await at[who].query(sql, values); } finally { if (/^(commit|rollback)$/.test(sql)) { mine(); mine = undefined; } }
        }
        const done = await turn();
        if (!/^begin/.test(sql)) { try { return await at[who].query(sql, values); } finally { done(); } }
        mine = done;
        return at[who].query(sql, values);
      },
    };
  };
}

function people(s: Setting, name: () => string) {
  const turns = takingTurns(s);
  const open = (who: Who) => checked(postgresRepository(name(), { connect: async () => turns(who), user: s.as(who), pollMs: 10 }));
  const load = async (who: Who) => { const x = (await open(who).load())!; return { ...x, project: named(x.project), governed: x.governed! }; };
  const does = async (who: Who, change: (p: Project) => Project) => {
    const was = await load(who);
    const ready = prepareSave(was.project, change(was.project), 'Typed Name', NOW, was.governed);
    if ('refused' in ready) throw new Error(ready.refused);
    return open(who).save(ready.project, was.revision);
  };
  const acts = async (who: Who, act: GovernedAct) => open(who).act!(act, (await load(who)).revision);
  const asks = async <K extends keyof Answers>(who: Who, q: Extract<Question, { about: K }>) => (await open(who).ask!(q)).answer as Answers[K];
  const sets = async (policy: ReleasePolicy | null | undefined, { required = ['Systems', 'Safety'], self = false, who = 'manager' as Who } = {}) => {
    const { governed } = await load(who);
    return acts(who, { kind: 'rules', seen: governed.rules.number, required, selfApproval: self, ...(policy === undefined ? {} : { policy }), reason: 'agreed' });
  };
  const approves = async () => { await acts('rita', { kind: 'approve', role: 'Systems' }); await acts('rolf', { kind: 'approve', role: 'Safety' }); };
  /** As the screen asks for it. */
  const releases = async (label: string) => {
    const { project, governed } = await load('max');
    const got = releaseAct(project, candidateOf(project), label, governed, NOW);
    if ('error' in got) throw new Error(got.error);
    return acts('max', got.act);
  };
  const host = (who: Who, posts: ToWebview[], errors: string[] = []) => new SessionHost(() => open(who), { post: (m) => posts.push(m), ask: async () => undefined, error: (m) => errors.push(m), show: () => {}, reopen: () => {} }, { known: 'Typed Name', need: async () => 'Typed Name' });
  return { open, load, does, acts, asks, sets, approves, releases, host };
}

describe('the release policy of a governed project in the workbench', () => {
  let s: Setting;
  let c: Checking;
  let id: number;
  let name: string;
  let w: ReturnType<typeof people>;
  const policy = async () => policyIn((await w.load('eve')).project)?.policy;

  beforeAll(async () => { s = await setting({ embedded: true }); c = checking(s); w = people(s, () => name); await c.name('checker'); }, 60_000);
  beforeEach(async () => { ({ id, name } = await s.governed(releasable())); await s.usualRights(id); });
  afterAll(() => s?.stop());

  /** The approvals and the checksum are the same here as on the server. */
  const agrees = async () => {
    const [{ project }, standing] = [await w.load('eve'), await c.standing(name)];
    expect(rulingSum(project)).toBe(standing.policySum ?? undefined);
    const content = candidateOf(project).checksum;
    expect(approvalsUnderPolicy(project).filter((a) => a.checksum === content).map((a) => a.role).sort())
      .toEqual((standing.approvals as { role: string; counts: boolean }[]).filter((a) => a.counts).map((a) => a.role).sort());
    return project;
  };

  it('is set by the project manager, at once and with a reason, and by nobody else', async () => {
    const strict = governedPolicy('controlled', null);
    expect((await failure(w.sets(strict, { who: 'ann' }))).message).toBe('Nothing was written. This account may not change the rules.');
    const done = (await w.sets(strict))!;
    expect(done.governed!.rules).toEqual({ number: 2, required: ['Systems', 'Safety'], selfApproval: false });
    expect(await policy()).toEqual({ ...strict, number: 2 });
    await agrees();
    // The other rules change without it, and it goes along.
    await w.sets(undefined, { required: ['Systems'], self: true });
    expect(await policy()).toEqual({ ...strict, number: 3 });
    expect((await agrees()).selfApproval).toBe(true);
    // Somebody saw the rules of before.
    expect((await failure(w.acts('manager', { kind: 'rules', seen: 2, required: ['Systems'], selfApproval: true, policy: null, reason: 'x' }))).message).toContain('changed by somebody else meanwhile');
    await w.sets(null);
    const { project } = await w.load('eve');
    expect(['releasePolicy', 'selfApproval'].filter((k) => k in project)).toEqual([]);
    const { list } = await w.asks('eve', { about: 'events' });
    expect(list.slice(0, 3).map((e) => eventText(e))).toEqual([
      'Set the rules: Systems and Safety to approve. Nobody can approve changes they wrote themselves. There is no release policy any more. Less strict than before: receivers, bindings, unassessed, estimated, coverage, retired, warnings and files.',
      'Set the rules: Systems to approve. People may approve changes they wrote themselves.',
      'Set the rules: Systems and Safety to approve. Nobody can approve changes they wrote themselves. The release policy is now "controlled".',
    ]);
    expect(list[2].policy).toEqual({ ...strict, number: 2 });
    expect((await w.asks('eve', { about: 'refusals' })).list).toMatchObject([{ account: s.as('ann'), tried: 'policy' }]);
  });

  it('refuses one that lets a release go without its approvals, here and on the server', async () => {
    const { governed: g } = await w.load('manager');
    const weak = governedPolicy('development', null);
    const text = '"approvals" in its release policy can only be "block".';
    expect(rulesAct(g, g.rules, { required: ['Systems'], selfApproval: false, policy: weak }, 'x')).toEqual({ error: expect.stringContaining(text) });
    expect((await failure(w.sets(weak))).message).toContain(text);
    expect(rulesAct(g, g.rules, { required: ['Systems'], selfApproval: false, policy: governedPolicy(LOOSE, { version: '1', sha256: 'x' }) }, 'x')).toEqual({ error: expect.stringContaining('SHA-256') });
    expect(policyBlocker((await w.load('ann')).governed)).toContain('Only a project manager');
    expect(await policy()).toBeUndefined();
  });

  it('is never changed by a save, and unsaved edits stay as they are when it is set', async () => {
    await w.sets(governedPolicy(LOOSE, null));
    const text = /What blocks a release is a rule of this governed project/;
    for (const change of [(p: Project) => ({ ...p, releasePolicy: presetPolicy('controlled', 3) }), (p: Project) => { const { releasePolicy: _gone, ...rest } = p; return rest as Project; }]) {
      expect((await failure(w.does('ann', change))).message).toMatch(text);
    }
    // What the server said beside it is no part of what is stored.
    await w.does('ann', (p) => described(p, 'mine'));
    expect((await s.server.sql(`select count(*)::int as n from ${SCHEMA}.project_parts where project_id = $1 and name = 'selfApproval'`, [id]))[0].n).toBe(0);

    await s.right(id, 'manager', 'edit');
    const posts: ToWebview[] = [];
    const all = <T extends ToWebview['type']>(type: T) => posts.filter((m): m is Extract<ToWebview, { type: T }> => m.type === type);
    const host = w.host('manager', posts);
    await host.start(s.server.at(name, s.as('manager')));
    const { session, revision } = all('project')[0];
    const edited = described((await w.load('manager')).project, 'not saved');
    await host.receive({ type: 'draft', session, version: 1, base: revision, project: edited });
    await host.receive({ type: 'govern', session, id: 1, base: revision, act: { kind: 'rules', seen: 2, required: ['Systems', 'Safety'], selfApproval: true, policy: governedPolicy(STRICT, null), reason: 'r' } });
    const [{ why, stored }] = all('governed');
    expect(why).toBeUndefined();
    // The edits are still there, unsaved, on the new policy.
    const shown = host.shown!.project;
    expect([shown.signals[0].description, policyIn(shown)!.policy, shown.selfApproval]).toEqual(['not saved', { ...governedPolicy(STRICT, null), number: 3 }, true]);
    expect((await w.load('manager')).project.signals[0].description).toBe('mine');
    await host.receive({ type: 'save', session, version: 2, base: stored!.revision, project: shown });
    expect(all('saveFailed')).toEqual([]);
    expect((await w.load('eve')).project.signals[0].description).toBe('not saved');
    expect(await policy()).toMatchObject({ preset: 'own', number: 3 });
    await host.closed();
  });

  it('ends approvals with any change, on both sides alike', async () => {
    await w.does('ann', (p) => commit(described(p, 'x')));
    await w.approves();
    expect((await agrees()).approvalRecords).toHaveLength(2);
    await w.sets(governedPolicy(LOOSE, null));
    expect((await agrees()).approvalRecords).toEqual([]);
    await w.approves();
    expect(approvalsUnderPolicy(await agrees())).toHaveLength(2);
    // Given in a save, as the program of an ordinary project does it.
    await w.sets(governedPolicy(STRICT, null));
    expect(approvalsUnderPolicy(await agrees())).toEqual([]);
    await w.does('rita', (p) => given(p, 'Systems'));
    expect(approvalsUnderPolicy(await agrees()).map((a) => a.name)).toEqual([s.as('rita')]);
    // One that says it was given under another policy is not taken for this one.
    expect((await failure(w.does('rolf', (p) => { const x = given(p, 'Safety'); return { ...x, approvalRecords: x.approvalRecords!.map((a) => (a.role === 'Safety' ? { ...a, policy: 'f'.repeat(64) } : a)) }; }))).message).toContain('The rules for approvals changed.');
    // Only who may approve their own work: the same rules otherwise.
    await w.sets(undefined, { self: true });
    expect(approvalsUnderPolicy(await agrees())).toEqual([]);
  });

  it('is what a release goes by, with the evaluation as evidence, and each side refuses with the reason', async () => {
    await w.sets(governedPolicy(STRICT, null));
    await w.does('ann', (p) => commit(described(p, 'x')));
    await w.approves();
    let { project: p, governed: g } = await w.load('max');
    expect(releaseBlocker(g)).toBeUndefined();
    expect(releaseBlockers(p).join()).toMatch(/points? of the release policy/);
    expect(releaseAct(p, candidateOf(p), '9.1', g, NOW)).toEqual({ error: expect.stringContaining('of the release policy') });
    // A page that asks all the same.
    const evaluation = evaluateRelease(p);
    const act = (more: object): GovernedAct => ({ kind: 'release', release: { label: '9.1', validation: { errors: 0, warnings: 0 }, generator: 'x', ...more } });
    expect((await failure(w.acts('max', act({ evaluation })))).message).toMatch(/By the release policy .* that blocks? a release/);
    expect((await failure(w.acts('max', act({})))).message).toContain('Say what the checks found by the release policy');
    expect((await failure(w.acts('max', act({ evaluation: { ...evaluation, policy: { ...evaluation.policy!, number: 1 } } })))).message).toContain('another release policy');

    const warnings = runChecks(p).findings.filter((f) => f.level === 'Warning');
    await w.does('ann', (q) => warnings.reduce((x, f) => acceptWarning(x, f, 'is meant so', 'Typed Name', NOW), q));
    await w.approves();
    expect(releaseBlockers((await w.load('max')).project)).toEqual([]);
    await w.releases('9.1');
    ({ project: p, governed: g } = await w.load('eve'));
    const [b] = p.baselines;
    expect(b).toMatchObject({ label: '9.1', actor: s.as('max'), policy: { number: 2, checksum: rulingSum(p), effective: { selfApproval: false } }, evaluation: { result: 'passes' }, checked: null });
    expect(await c.lines('verify', id)).toEqual([]);

    // The same in a save, as an ordinary project is released.
    await w.does('ann', (q) => commit(described(q, 'y')));
    await w.approves();
    await w.does('max', (q) => { const x = release(q, candidateOf(q), '9.2', 'Typed Name', NOW); expect(x.error).toBeUndefined(); return x.project; });
    expect((await w.load('eve')).project.baselines[0]).toMatchObject({ label: '9.2', evaluation: { result: 'passes', base: { label: '9.1' } } });
  });

  it('waits for the second check in each of its states, and releases with the report', async () => {
    const asked = governedPolicy(LOOSE, CHECKER);
    await w.sets(asked);
    await w.does('ann', (p) => commit(described(p, 'x')));
    await w.approves();
    const state = async () => { const { governed } = await w.load('max'); const x = checkState(governed)!; if (x.state !== 'passed' && !missingRoles(governed).length) expect(releaseBlocker(governed)).toBe(x.text); return x; };
    const refused = async (why: string) => {
      const { project, governed } = await w.load('max');
      expect(releaseAct(project, candidateOf(project), '9.1', governed, NOW)).toEqual({ error: expect.stringContaining('1 point of the release policy') });
      const e = evaluateRelease(project, project, undefined, { recheck: checkStanding(governed) });
      expect(e.reasons.find((r) => r.key === 'recheck:evidence')!.text).toBe(why);
      expect((await failure(w.acts('max', { kind: 'release', release: { label: '9.1', validation: { errors: 0, warnings: 0 }, generator: 'x', evaluation: e } }))).message).toContain(why);
    };

    // Never here.
    expect(await state()).toMatchObject({ state: 'never seen', text: expect.stringContaining('The checker has never been here'), mend: expect.stringContaining('administrator of the database') });
    expect((await failure(w.acts('manager', { kind: 'right', account: s.as('spare'), right: 'check', give: true, reason: 'r' }))).message).toContain('Only an account that the administrator of the database named as a checker');
    await w.acts('manager', { kind: 'right', account: s.as('checker'), right: 'check', give: true, reason: 'r' });
    await s.call('checker', 'to_check');
    expect(await state()).toMatchObject({ state: 'none', text: expect.stringContaining('The checker was last seen on') });
    await refused((await state()).text);

    // By another checker, and then a failed one.
    expect((await c.check(id, undefined, { checker: { ...CHECKER, version: '0.0.41' } })).why).toBe('This project asks for checker 0.0.40, and this is 0.0.41.');
    const bad = { key: 'errors:x', rule: 'errors' as const, effect: 'blocks' as const, nature: 'failing' as const, item: 'AirSpeed', text: 'is wrong', mend: 'Mend it.' };
    expect(await c.check(id, await c.report(id, [bad]))).toMatchObject({ ok: true, passed: false });
    const failed = await state();
    expect(failed).toMatchObject({ state: 'failed', text: expect.stringContaining('found 1 thing that blocks a release: AirSpeed.') });
    await refused(failed.text);
    const report = await w.asks('eve', { about: 'report', event: failed.report! });
    expect(report).toMatchObject({ result: 'blocked', reasons: [bad], validation: { errors: 0 } });
    const mine = evaluateRelease((await w.load('eve')).project);
    expect(reportDiffers(mine, report)!.checker).toEqual([bad]);
    expect(reportDiffers(mine, { ...mine, validation: undefined })).toBeUndefined();

    // Passed, by the very evaluation of the workbench.
    const found = { ...mine, reasons: mine.reasons.filter((r) => !['recheck', 'approvals', 'standing'].includes(r.rule)), result: 'passes', validation: { errors: 0, warnings: 7 } };
    const good = await c.check(id, found);
    expect(good).toMatchObject({ ok: true, passed: true });
    expect(await state()).toMatchObject({ state: 'passed', report: Number(good.event), text: expect.stringContaining(`by the account ${s.as('checker')} with checker 0.0.40`) });
    // Without the right it ends, and comes back with it.
    await w.acts('manager', { kind: 'right', account: s.as('checker'), right: 'check', give: false, reason: 'r' });
    expect(await state()).toMatchObject({ state: 'no right' });
    await refused((await state()).text);
    await w.acts('manager', { kind: 'right', account: s.as('checker'), right: 'check', give: true, reason: 'r' });
    // A newer one that failed counts more, and the next that passes ends that.
    await c.check(id, await c.report(id, [bad]));
    expect((await state()).state).toBe('failed');
    const again = await c.check(id, { ...found, validation: { errors: 0, warnings: 7, unassessed: 1 } });
    await w.releases('9.1');
    const { project: p } = await w.load('eve');
    expect(p.baselines[0]).toMatchObject({ label: '9.1', validation: { warnings: 7 }, checked: { name: s.as('checker'), version: '0.0.40', event: Number(again.event) } });

    // The design moved on.
    await w.does('ann', (q) => commit(described(q, 'y')));
    expect(await state()).toMatchObject({ state: 'old', text: expect.stringContaining('The design changed since.') });
    const { list } = await w.asks('eve', { about: 'events' });
    expect(list.filter((e) => e.action === 'check').map((e) => eventText(e))).toEqual(['passed', 'something blocks a release', 'passed', 'something blocks a release'].map((x) => expect.stringMatching(new RegExp(`^Checked r\\d+ with checker 0\\.0\\.40: ${x}\\.$`))));
    await expect(w.asks('eve', { about: 'report', event: 1 })).rejects.toThrow('no report');
  }, 60_000);

  it('tells this window when somebody sets a policy, and when a check comes in', async () => {
    await w.does('ann', (p) => commit(described(p, 'x')));
    await w.acts('manager', { kind: 'right', account: s.as('checker'), right: 'check', give: true, reason: 'r' });
    const posts: ToWebview[] = [];
    const all = <T extends ToWebview['type']>(type: T) => posts.filter((m): m is Extract<ToWebview, { type: T }> => m.type === type);
    const errors: string[] = [];
    const host = w.host('ann', posts, errors);
    await host.start(s.server.at(name, s.as('ann')));
    await w.sets(governedPolicy(LOOSE, CHECKER));
    await vi.waitFor(() => expect(all('project').at(-1)).toMatchObject({ reason: 'external' }), 5000);
    expect(all('access').at(-1)!.governed).toMatchObject({ rules: { number: 2 }, check: { last: null } });
    const n = all('project').length;
    await c.check(id);
    await vi.waitFor(() => expect(all('access').at(-1)!.governed!.check).toMatchObject({ says: null, last: { passed: true } }), 5000);
    // The project is the same, so nothing else is sent.
    expect([all('project').length, errors]).toEqual([n, []]);
    await host.closed();
  });

  it('is copied out as an ordinary project, which waits for no second check', async () => {
    await w.sets(governedPolicy(LOOSE, CHECKER));
    const folder = mkdtempSync(join(tmpdir(), 'governed-'));
    try {
      await copyProject(w.open('eve'), checked(jsonRepository(folder)));
      const { project } = (await checked(jsonRepository(folder)).load())!;
      expect(policyIn(project)!.policy).toEqual({ ...governedPolicy(LOOSE, null), number: 2 });
      expect('selfApproval' in project).toBe(false);
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });

  it('goes by the row of the server where the part that is read says something else', async () => {
    await w.sets(governedPolicy(STRICT, null));
    // As only an administrator can, who switches the protection off for it.
    await s.server.sql(`begin; set local session_replication_role = replica; update ${SCHEMA}.project_parts set value = '${JSON.stringify({ ...governedPolicy(LOOSE, null), number: 2 })}' where project_id = ${id} and name = 'releasePolicy'; commit`);
    expect((await policy())!.rules.warnings).toBe('settle');
    await agrees();
  });

  it('lets people who may not edit approve in a project that needs more than one name', async () => {
    await w.sets(governedPolicy(LOOSE, null));
    await w.does('ann', (p) => editRecords(p, (d) => ({ design: { ...structuredClone(d), sourceNeeds: [{ id: 'ICD-SRC-0001', signalId: d.signals[0].id, receiver: d.devices[0].id, nominal: 2, minimum: 1 }] }, problems: [], notes: [] })).project);
    await w.does('ann', commit);
    expect((await s.server.sql(`select value from ${SCHEMA}.project_parts where project_id = $1 and name = 'needs'`, [id]))[0].value).toEqual(expect.arrayContaining(['release-policy', 'sources']));
    await w.does('rita', (p) => given(p, 'Systems'));
    expect(approvalsUnderPolicy(await agrees())).toHaveLength(1);
  });
});

describe('what a policy asks for less', () => {
  it('is named by its rules, its files and the second check', () => {
    const strict = governedPolicy('controlled', CHECKER);
    expect(weakened(strict, strict)).toEqual([]);
    expect(weakened(undefined, strict)).toEqual([]);
    expect(weakened(strict, governedPolicy('integration', null))).toEqual(['bindings', 'estimated', 'retired', 'warnings', 'files', 'recheck']);
    expect(weakened(governedPolicy('integration', null), strict)).toEqual([]);
  });
  it('and a checker is named in SQL that holds any name as it is', () => {
    expect(nameCheckerSql('checker', true, 'why')).toBe(`select icd_governed.name_checker('checker', true, 'why');`);
    expect(nameCheckerSql(`o'x`, false, 'a\\b')).toBe(`select icd_governed.name_checker('o''x', false, E'a\\\\b');`);
  });
});

describe.each([1, 2, 3])('with form %i of the protection', (form) => {
  let s: Setting;
  let id: number;
  let name: string;
  let w: ReturnType<typeof people>;
  beforeAll(async () => {
    s = await setting({ embedded: true, change: (sql) => sql.replace(protectionForms(), () => protectionForms(form)) });
    w = people(s, () => name);
    ({ id, name } = await s.governed(releasable()));
    await s.usualRights(id);
  }, 60_000);
  afterAll(() => s?.stop());

  it('everything goes on as before, and a policy waits for the administrator', async () => {
    const { governed: g } = await w.load('manager');
    expect([g.noPolicy, g.updateDue, g.check]).toEqual([true, true, undefined]);
    expect(policyBlocker(g)).toBe(POLICY_WAITS);
    expect(rightsToGive(g)).not.toContain('check');
    const before = await s.events(id, 'policy');
    for (const p of [governedPolicy('controlled', null), null]) expect((await failure(w.sets(p))).message).toBe(`Nothing was written. ${POLICY_WAITS}`);
    expect((await failure(w.acts('manager', { kind: 'right', account: s.as('checker'), right: 'check', give: true, reason: 'r' }))).message).toBe(`Nothing was written. ${POLICY_WAITS}`);
    await expect(w.asks('eve', { about: 'report', event: 1 })).rejects.toThrow('older form');
    expect(await s.events(id, 'policy')).toEqual(before);
    // The rules of before, a commit, approvals and a release.
    await w.sets(undefined, { self: true });
    await w.does('ann', (p) => commit(described(p, 'x')));
    // Somebody wrote a policy by SQL: the server knows of none, and so it holds up nothing here.
    await s.at.ann.query(`insert into ${SCHEMA}.project_parts (project_id, name, kind, value) values ($1, 'releasePolicy', 'value', $2)`, [id, JSON.stringify(presetPolicy('controlled', 1))]);
    await w.approves();
    await w.releases('9.1');
    const { project } = await w.load('eve');
    expect(project.baselines[0]).toMatchObject({ label: '9.1', actor: s.as('max') });
    expect(['releasePolicy', 'selfApproval'].filter((k) => k in project)).toEqual([]);
    expect((await w.asks('eve', { about: 'events' })).list[0]).toMatchObject({ action: 'release', label: '9.1' });
  });
});

describe.skipIf(!hasReal)('two people at the same moment', () => {
  let s: Setting;
  let id: number;
  let name: string;
  beforeAll(async () => { s = await setting(); ({ id, name } = await s.governed(releasable())); await s.usualRights(id); }, 60_000);
  afterAll(() => s?.stop());
  const open = async (who: Who) => { const c = await s.session(who); return { c, r: checked(postgresRepository(name, { connect: async () => ({ query: (sql, values) => c.query(sql, values), close: () => {}, lost: false }), user: s.as(who) })) }; };

  it('set the policy, and only one of them does', async () => {
    const both = await Promise.all([open('manager'), open('manager')]);
    try {
      const { revision } = (await both[0].r.load())!;
      const act = (choice: PolicyValues): GovernedAct => ({ kind: 'rules', seen: 1, required: ['Systems'], selfApproval: false, policy: governedPolicy(choice, null), reason: 'r' });
      const got = await Promise.allSettled(both.map((x, i) => x.r.act!(act(i ? LOOSE : STRICT), revision)));
      expect(got.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((got.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason.message).toContain('changed by somebody else meanwhile');
      expect(await s.events(id, 'policy')).toHaveLength(1);
    } finally { both.forEach((x) => x.c.close()); }
  });

  it('approve while the policy changes, and no approval counts for a policy that nobody saw with it', async () => {
    const [manager, rita] = await Promise.all([open('manager'), open('rita')]);
    try {
      const [m, r] = [(await manager.r.load())!, (await rita.r.load())!];
      const got = await Promise.allSettled([
        manager.r.act!({ kind: 'rules', seen: m.governed!.rules.number, required: ['Systems'], selfApproval: false, policy: governedPolicy('controlled', null), reason: 'r' }, m.revision),
        rita.r.act!({ kind: 'approve', role: 'Systems' }, r.revision),
      ]);
      expect(got[0].status).toBe('fulfilled');
      if (got[1].status === 'rejected') expect(got[1].reason instanceof ConflictError || /rules for approvals changed/.test(got[1].reason.message)).toBe(true);
      const now = (await rita.r.load())!;
      expect(now.governed!.approvals.filter((a) => a.counts)).toEqual([]);
      expect(approvalsUnderPolicy(named(now.project))).toEqual([]);
    } finally { manager.c.close(); rita.c.close(); }
  });
});

it('names the revision of an evaluation as the server has it, also after two Git branches were merged, and that of a commit in the same save', async () => {
  const sent: string[] = [];
  const all: unknown[][] = [];
  const c = { query: async (_sql: string, values?: unknown[]) => { sent.push(...(values ?? []).filter((v): v is string => typeof v === 'string' && v.includes('"candidate"'))); all.push(values ?? []); return { rows: [{ answer: { ok: true, event: 1 } }] }; }, close: () => {}, lost: false } as never;
  const design = releasable().committed as never;
  const evaluation = { candidate: { revision: 'r3 + r4', checksum: 'x' }, result: 'passes', reasons: [] };
  const act = { kind: 'release', release: { label: '1', validation: { errors: 0, warnings: 0 }, generator: 'x', evaluation }, next: undefined };
  const standing = { format: 4, project: 1, commit: 1, policy: 2, decisions: 1, revision: 'r4', recheck: null } as never;
  await carryOut(c, standing, act as never, design);
  await perform(c, standing, [act] as never);
  await perform(c, standing, [{ kind: 'commit', record: { id: 'n', rev: 'r5' }, design }, act] as never);
  // A server of before says nothing of it.
  await carryOut(c, { ...(standing as object), revision: undefined } as never, act as never, design);
  expect(sent.map((x) => JSON.parse(x).candidate)).toEqual(['r4', 'r4', 'r5', 'r3 + r4'].map((revision) => ({ revision, checksum: 'x' })));
  // With the rules goes the number of those that were on screen.
  await carryOut(c, standing, { kind: 'rules', seen: 2, required: ['Systems'], selfApproval: false, reason: 'r' }, design);
  expect(all.at(-1)).toEqual([1, ['Systems'], false, 'r', null, 2]);
});
