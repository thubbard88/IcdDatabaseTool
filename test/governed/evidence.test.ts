// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasReal } from '../postgresServer';
import { CHECKER, checking, COUNTS, policyWith, reason, RECHECKED, WEAKER, type Checking } from './checking';
import type { Place } from '../../src/core/places';
import { codeOf, PEOPLE, setting, type Setting, type Who } from './setting';

/**
 * The second check of a governed project (docs/design/release-policy.md, section 4): what a release waits for, what the evidence is bound to,
 * and each way in which an editor, a reviewer, a release manager, a project manager or a checker could try to do without it.
 */
const ENGINES: [string, boolean][] = [['the embedded engine', true], ...(hasReal ? [['a real server', false] as [string, boolean]] : [])];
const DECISION = JSON.stringify({ finding: 'rule/x', item: 'x', text: 'x', evidence: 'x', reason: 'is meant so', reviewer: 'x', date: '2026-01-01' });
const MAY_NOT = { ok: false, why: 'This account may not record a check.' };
const NO_PROJECT = { ok: false, why: 'There is no such project for this account.' };

describe.each(ENGINES)('a second check on %s', (_, inside) => {
  let s: Setting;
  let c: Checking;
  const as = (who: string) => s.as(who);
  const admin = (sql: string, values?: unknown[]) => s.server.sql(sql, values);
  const tryIt = async (who: Who, sql: string) => { const code = await codeOf(s.at[who].query(sql)); if (code !== 'done') await s.at[who].query('rollback'); return code; };
  const evidence = async (p: number) => (await admin('select number::int as number, report from icd_governed.evidence where project_id = $1 order by number', [p])) as { number: number; report: Record<string, any> }[];
  const baseline = async (p: number, label: string) => (await admin('select data from icd_workbench.baselines where project_id = $1 and record = $2', [p, label]))[0].data as Record<string, any>;
  /** The projects that ask for the check of an account. */
  const listed = async (who: Who) => ((await s.rows(who, 'select icd_governed.to_check() as x'))[0].x as { projects: { project: number }[] }).projects.map((x) => x.project);
  const why = async (p: number, label = '9') => (await c.release(p, label)).why;
  beforeAll(async () => { s = await setting({ embedded: inside }); c = checking(s); await c.name('checker'); }, 60_000);
  afterAll(() => s?.stop());

  describe('what a release waits for', () => {
    it('is the check, and nothing once it passed', async () => {
      const { id: p, name } = await c.ready();
      const listed = (await s.rows('checker', 'select icd_governed.to_check() as x'))[0].x as { projects: object[] };
      const now = await c.row(p);
      expect(listed.projects).toContainEqual({ project: p, name, commit: now.commit_no, revision: 'r2', checksum: now.checksum, policy: now.policy_no, decisions: now.decisions_no, recheck: CHECKER, evidence: null });
      // The order of the check and the approvals is free.
      const made = await c.check(p, await c.report(p, [reason('Bus A', 'reported')], { validation: { errors: 0, warnings: 3 } }));
      expect(made).toMatchObject({ ok: true, passed: true });
      expect(await c.fitting(p)).toBe(made.event);
      await c.approveAll(p);
      expect(await c.release(p, '1')).toMatchObject({ ok: true });
      const { checked, policy, evaluation, validation } = await baseline(p, '1');
      expect(checked).toEqual({ name: as('checker'), date: expect.stringMatching(/^\d{4}-/), ...CHECKER, event: made.event });
      expect(policy).toMatchObject({ number: now.policy_no, checksum: now.policy_sum, effective: { recheck: CHECKER } });
      expect(evaluation.reasons).toEqual([reason('Bus A', 'reported')]);
      // What the releasing account said of the checks was another thing, and does not count.
      expect(validation).toEqual({ errors: 0, warnings: 3 });
      expect((await s.events(p, 'release'))[0]).toMatchObject({ check: made.event, policySum: now.policy_sum });
      expect([await c.lines('problems', p), await c.lines('verify', p)]).toEqual([[], []]);
    });

    it('none: r12 has not been checked independently. The checker was last seen on ...', async () => {
      const { id: p, name } = await c.ready();
      await s.rows('checker', 'select icd_governed.to_check()');
      await c.approveAll(p);
      expect(await why(p)).toMatch(new RegExp(`^r2 has not been checked independently\\. The checker was last seen on \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC\\. Run it again: icd-checker --project "${name}"\\.$`));
      const { recheck } = await c.standing(name);
      expect(recheck).toMatchObject({ evidence: null, last: null, checkers: [{ account: as('checker'), seen: expect.stringMatching(/^\d{4}-.*Z$/) }] });
      expect(recheck.says).toBe(await why(p));
    });

    it('never seen: The checker has never been here. Ask the administrator of the database.', async () => {
      const { id: p } = await c.ready();
      await admin('update icd_governed.checkers set last_seen = null');
      await c.approveAll(p);
      const never = 'r2 has not been checked independently. The checker has never been here. Ask the administrator of the database.';
      expect(await why(p)).toBe(never);
      // The same where no account has the right.
      await s.right(p, 'checker', 'check', '', false);
      await s.rows('checker', 'select icd_governed.to_check()');
      expect(await why(p)).toBe(never);
    });

    it('old: The last independent check was of r11. The design, the policy, the accepted warnings or the last release changed since.', async () => {
      const { id: p, name } = await c.ready();
      const old = (what: string, of = 'r2') => `The last independent check was of ${of}. ${what} changed since.`;
      const again = async () => { await c.approveAll(p); return why(p); };
      expect(await c.check(p)).toMatchObject({ ok: true });
      await s.commit(p, 'ann', 'r3');
      expect(await again()).toBe(old('The design'));
      expect(await c.check(p)).toMatchObject({ ok: true });
      await c.setPolicy(p, WEAKER);
      expect(await again()).toBe(old('The policy', 'r3'));
      expect(await c.check(p)).toMatchObject({ ok: true });
      expect(await s.call('ann', 'decide', p, 'rule/x', DECISION, 'test')).toMatchObject({ ok: true });
      expect(await again()).toBe(old('The accepted warnings', 'r3'));
      expect(await c.check(p)).toMatchObject({ ok: true });
      expect(await c.release(p, '1')).toMatchObject({ ok: true });
      // The coverage was held against another release.
      expect((await c.standing(name)).recheck.says).toBe(old('The last release', 'r3'));
      expect(await c.check(p)).toMatchObject({ ok: true });
      // The same commit with the same approvals once more is no new release. With another approval it is one.
      expect(await why(p, '2')).toBe('Nothing has changed since the last release, 1.');
      const [{ event }] = (await c.standing(name)).approvals.filter((a: { role: string }) => a.role === 'Systems');
      expect(await s.call('rita', 'revoke_approval', p, event, 'once more')).toMatchObject({ ok: true });
      expect(await s.approve(p, 'rita', 'Systems')).toMatchObject({ ok: true });
      expect(await c.release(p, '2')).toMatchObject({ ok: true });
      expect([await c.lines('problems', p), await c.lines('verify', p)]).toEqual([[], []]);
    });

    it('failed: The independent check of r12 found 2 things that block a release: the first three', async () => {
      const { id: p } = await c.ready();
      await c.approveAll(p);
      for (const [items, said] of [[['A'], '1 thing that blocks a release: A.'], [['A', 'B'], '2 things that block a release: A, B.'], [['A', 'B', 'C', 'D'], '4 things that block a release: A, B, C and 1 more.']] as const) {
        expect(await c.check(p, await c.report(p, [reason('no', 'accepted'), ...items.map((x) => reason(x))]))).toMatchObject({ ok: true, passed: false });
        expect(await why(p)).toBe(`The independent check of r2 found ${said}`);
      }
      // One without a name is said by its key.
      await c.check(p, await c.report(p, [{ ...reason('x'), item: '' }]));
      expect(await why(p)).toBe('The independent check of r2 found 1 thing that blocks a release: rule/x.');
      // The newest counts: a pass after it lets the release go, and another failure stops it.
      await c.check(p, await c.report(p, [reason('a', 'reported')]));
      await c.check(p, await c.report(p, [reason('b')]));
      expect(await why(p)).toContain('found 1 thing');
      await c.check(p);
      expect(await c.release(p, '1')).toMatchObject({ ok: true });
    });

    it('account without the right: The account that checked r12 may not do so any more. Run the check with another one.', async () => {
      const { id: p, name } = await c.ready();
      await c.approveAll(p);
      const { event } = await c.check(p);
      expect(await s.right(p, 'checker', 'check', '', false)).toMatchObject({ ok: true });
      expect(await c.fitting(p)).toBeNull();
      expect(await why(p)).toBe('The account that checked r2 may not do so any more. Run the check with another one.');
      // What it said before does not come back with the right: the checker finds the project due, and its new report counts.
      expect(await s.right(p, 'checker', 'check')).toMatchObject({ ok: true });
      expect(await c.fitting(p)).toBeNull();
      expect(await why(p)).toBe(`The account that checked r2 was named as a checker, or given the right to check, anew since. Run the check again: icd-checker --project "${name}".`);
      const due = ((await s.rows('checker', 'select icd_governed.to_check() as x'))[0].x as { projects: { project: number; evidence: number | null }[] }).projects.find((x) => x.project === p)!;
      expect(due.evidence).toBeNull();
      const again = await c.check(p);
      expect(again.event).toBeGreaterThan(event!);
      expect(await c.fitting(p)).toBe(again.event);
      // The same when the administrator names the account anew, and in every project where it checks.
      await c.name('checker', true, 'it has a new password');
      expect(await c.fitting(p)).toBeNull();
      expect(await why(p)).toContain('anew since. Run the check again');
      await c.check(p);
      expect(await c.release(p, '1')).toMatchObject({ ok: true });
    });

    it('the newest check, whoever made it: where that does not count, no older one takes its place', async () => {
      const { id: p } = await c.ready();
      await c.name('spare');
      try {
        expect(await s.right(p, 'spare', 'check')).toMatchObject({ ok: true });
        await c.approveAll(p);
        expect(await c.check(p, undefined, { by: 'spare' })).toMatchObject({ passed: true });
        expect(await c.check(p, await c.report(p, [reason('a')]))).toMatchObject({ passed: false });
        expect(await why(p)).toContain('found 1 thing that blocks a release');
        expect(await s.right(p, 'checker', 'check', '', false)).toMatchObject({ ok: true });
        expect(await c.fitting(p)).toBeNull();
        expect(await why(p)).toBe('The account that checked r2 may not do so any more. Run the check with another one.');
        expect(await c.check(p, undefined, { by: 'spare' })).toMatchObject({ passed: true });
        expect(await c.release(p, '1')).toMatchObject({ ok: true });
      } finally { await c.name('spare', false); }
    });

    it('another checker: This project asks for checker 0.0.40, and this is 0.0.41.', async () => {
      const { id: p } = await c.ready();
      expect(await c.check(p, undefined, { checker: { ...CHECKER, version: '0.0.41' } })).toEqual({ ok: false, why: 'This project asks for checker 0.0.40, and this is 0.0.41.' });
      expect(await c.check(p, undefined, { checker: { ...CHECKER, sha256: 'b'.repeat(64) } })).toEqual({ ok: false, why: `This project asks for checker 0.0.40 with the SHA-256 ${'a'.repeat(64)}, and this one has ${'b'.repeat(64)}.` });
      for (const checker of [null, {}, [], 'x', { version: '0.0.40' }, { ...CHECKER, version: 40 }, { ...CHECKER, sha256: 'A'.repeat(64) }]) expect([checker, await c.check(p, undefined, { checker })]).toEqual([checker, { ok: false, why: 'Say which checker this is, with its "version" and its "sha256".' }]);
      expect(await evidence(p)).toEqual([]);
      // A new version of it is a change of the policy, and ends the approvals.
      await c.approveAll(p);
      expect(await c.setPolicy(p, { ...RECHECKED, recheck: { ...CHECKER, version: '0.0.41' } })).toMatchObject({ ok: true });
      expect(await why(p)).toBe('These approvals are missing: Systems, Safety.');
    });
  });

  describe('is bound to', () => {
    it('the commit and its content, as they are stored', async () => {
      const { id: p } = await c.ready();
      const seen = await c.report(p);
      const [then, stale] = [await c.row(p), { ok: false, why: 'The committed design is not the one that was checked.' }];
      expect(await c.check(p, undefined, { commit: then.commit_no - 1 })).toEqual(stale);
      expect(await c.check(p, undefined, { checksum: 'x' })).toEqual(stale);
      await s.commit(p, 'ann', 'r3');
      expect(await c.check(p, seen, { commit: then.commit_no, checksum: then.checksum })).toEqual(stale);
      // A report on the design of before, said to be about that of now.
      expect(await c.check(p, seen)).toEqual({ ok: false, why: 'The report is about another design.' });
      const good = await c.report(p);
      expect(await c.check(p, { ...good, candidate: { ...good.candidate, revision: 'r2' } })).toEqual({ ok: false, why: 'The report is about another design.' });
      // An administrator changed the stored design.
      const change = (to: string) => admin(`update icd_workbench.project_parts set value = $2 where project_id = $1 and name = 'committed'`, [p, to]);
      const [{ was }] = await admin(`select value::text as was from icd_workbench.project_parts where project_id = $1 and name = 'committed'`, [p]);
      await admin('alter table icd_workbench.project_parts disable trigger user');
      await change(JSON.stringify({ ...JSON.parse(was as string), signals: [] }));
      await admin('alter table icd_workbench.project_parts enable trigger user');
      expect(await c.check(p)).toEqual({ ok: false, why: 'The committed design was changed without a commit.' });
      expect(await evidence(p)).toEqual([]);
    });

    it('the accepted warnings, the policy and the last release', async () => {
      const { id: p } = await c.ready();
      const { policy_no, decisions_no } = await c.row(p);
      const good = await c.report(p);
      expect(await c.check(p, undefined, { decisions: decisions_no - 1 })).toEqual({ ok: false, why: 'The accepted warnings changed.' });
      expect(await c.check(p, undefined, { policy: policy_no - 1 })).toEqual({ ok: false, why: 'The rules changed.' });
      const other = { ok: false, why: 'The report goes by another release policy.' };
      for (const policy of [{ ...good.policy, number: policy_no - 1 }, { ...good.policy, checksum: 'x' }, { ...good.policy, preset: 'own' }]) expect(await c.check(p, { ...good, policy })).toEqual(other);
      const base = { ok: false, why: 'The report was held against another last release.' };
      expect(await c.check(p, { ...good, base: { label: '1', checksum: 'x' } })).toEqual(base);
      const { base: _none, ...unsaid } = good;
      expect(await c.check(p, unsaid)).toMatchObject({ ok: false });
      expect(await c.check(p, good)).toMatchObject({ ok: true });
      await c.approveAll(p);
      expect(await c.release(p, '1')).toMatchObject({ ok: true });
      expect(await c.check(p, good)).toEqual(base);
      const { checksum } = await c.row(p);
      for (const x of [{ label: '1', checksum: '' }, { label: '2', checksum }, { label: '1' }, [], '1']) expect(await c.check(p, { ...good, base: x })).toEqual(base);
      expect(await c.check(p, { ...good, base: { label: '1', checksum } })).toMatchObject({ ok: true });
    });
  });

  it('works out the result itself, and takes no report that the workbench could not read', async () => {
    const { id: p } = await c.ready();
    const good = await c.report(p, [reason('a', 'reported')]);
    const odd = { ok: false, why: 'The report is not one that ICD Workbench can read.' };
    const wrong: [unknown, object][] = [
      [{ ...good, result: 'blocked' }, { ok: false, why: 'The report has another result than its reasons give.' }], [{ ...await c.report(p, [reason('a')]), result: 'passes' }, { ok: false, why: 'The report has another result than its reasons give.' }],
      [null, { ok: false, why: 'Say what the checks found by the release policy of this project.' }], [[], odd], [{}, odd], [{ ...good, reasons: {} }, odd], [{ ...good, reasons: null }, odd], [{ ...good, result: 'fine' }, odd],
      ...['none', 'Blocks', null, 1].map((effect): [unknown, object] => [{ ...good, reasons: [{ ...reason('a'), effect }] }, odd]),
      [{ ...good, reasons: [{ ...reason('a'), effect: undefined }] }, odd], [{ ...good, reasons: [{ ...reason('a'), rule: 'other' }] }, odd], [{ ...good, policy: null }, odd],
      [{ ...good, validation: { errors: 5, warnings: 0 } }, { ok: false, why: 'The report counts errors, and names nothing that blocks a release.' }],
      ...[{ screen: 5 }, { screen: 'a b' }, { param: 'x' }, { screen: 'checks', param: 5 }, { screen: 'checks', target: 'x' }, { screen: 'checks', target: { signal: 5 } }, 'checks', null].map((place): [unknown, object] => [{ ...good, reasons: [{ ...reason('a', 'reported'), place }] }, odd]),
      [{ ...good, validation: undefined }, { ok: false, why: 'The report does not say what the checks found, in "validation".' }], [{ ...good, validation: { errors: 'none' } }, odd],
      [{ ...good, validation: { ...COUNTS, decisions: [{ finding: 'rule/nobody', item: 'x', text: 'x', reason: 'x', reviewer: 'x', date: '2026-01-01', evidence: 'x' }] } }, { ok: false, why: 'What the checks found names a warning that nobody accepted.' }],
    ];
    for (const [report, answer] of wrong) expect([report, await c.check(p, report)]).toEqual([report, answer]);
    // A key twice: the program and the server could each read another one.
    const now = await c.row(p);
    const text = JSON.stringify(await c.report(p, [reason('a')])).replace('"effect":"blocks"', '"effect":"blocks","effect":"reported"').replace('"result":"blocked"', '"result":"passes"');
    expect(await s.call('checker', 'record_check', p, now.commit_no, now.checksum, now.policy_no, now.decisions_no, JSON.stringify(CHECKER), text)).toEqual(odd);
    expect(await c.check(p, { ...good, reasons: [{ ...reason('a', 'reported'), text: 'x'.repeat(20_000_000) }] })).toEqual({ ok: false, why: 'A report can have at most 20,000,000 characters.' });
    expect(await evidence(p)).toEqual([]);
    expect((await s.events(p, 'refused')).filter((r) => r.tried === 'check').length).toBe(wrong.length + 2);
    expect(await c.lines('verify', p)).toEqual([]);
  }, 60_000);

  it('takes a place in the project with a reason, as the workbench writes it', async () => {
    const { id: p } = await c.ready();
    const place: Place = { screen: 'baselines', param: 'A', target: { signal: 'ICD-SIG-0001', show: 'open-needs' } };
    expect(await c.check(p, await c.report(p, [{ ...reason('a', 'reported'), place }, { ...reason('b', 'reported'), place: { screen: 'endtoend' } }]))).toMatchObject({ ok: true });
  });

  it('gives back the first for the same report on the same state, and adds nothing', async () => {
    const { id: p } = await c.ready();
    const report = await c.report(p, [reason('a')]);
    const first = await c.check(p, report);
    const before = await admin('select events, last_sum from icd_governed.projects where project_id = $1', [p]);
    for (let i = 0; i < 3; i++) expect(await c.check(p, report)).toEqual(first);
    expect(await admin('select events, last_sum from icd_governed.projects where project_id = $1', [p])).toEqual(before);
    expect(await evidence(p)).toEqual([{ number: first.event, report }]);
    // Other words, or another state, are a new one.
    expect((await c.check(p, await c.report(p, [reason('b')]))).event).toBe(first.event! + 1);
    expect(await c.lines('verify', p)).toEqual([]);
  });

  describe('is not made or gone round by', () => {
    it('an account without the right, whatever else it may do, also with the role of the checker', async () => {
      const { id: p } = await c.ready();
      for (const who of ['ann', 'bob', 'rita', 'rolf', 'max', 'manager', 'eve'] as Who[]) expect([who, await c.check(p, undefined, { by: who })]).toEqual([who, MAY_NOT]);
      expect(await c.check(p, undefined, { by: 'spare' })).toEqual(NO_PROJECT);
      for (const who of PEOPLE) expect((await s.rows(who, 'select icd_governed.to_check() as x'))[0].x).toEqual({ ok: false, why: 'This account is not a checker.' });
      const [now, report] = [await c.row(p), JSON.stringify(await c.report(p))];
      const call = `icd_governed.record_check(${p}, ${now.commit_no}, '${now.checksum}', ${now.policy_no}, ${now.decisions_no}, '${JSON.stringify(CHECKER)}', '${report}')`;
      await admin(`grant ${as('checker')} to ${as('max')}`);
      try {
        expect((await s.rows('max', `select ${call} as a`))[0].a).toEqual(MAY_NOT);
        const results = (await s.at.max.query(`begin; set local role ${as('checker')}; select ${call} as a, icd_governed.to_check() as b; commit`)) as unknown as { rows: { a: unknown; b: unknown }[] }[];
        expect(results.flatMap((r) => r.rows)).toEqual([{ a: MAY_NOT, b: { ok: false, why: 'This account is not a checker.' } }]);
        // Two names could stand for one person, so everything waits, and no such account is named.
        const lines = await c.lines('problems', p);
        expect(lines).toEqual([expect.stringMatching(new RegExp(`^${as('max')} can take on the account ${as('checker')}, which has a right here \\(${as('max')} in ${as('checker')}, granted by .*\\)\\.`))]);
        expect(await c.check(p)).toEqual({ ok: false, why: `The database is not set up safely: ${lines[0]}` });
        await expect(c.name('checker')).rejects.toThrow(`${as('max')} can take it on`);
      } finally { await admin(`revoke ${as('checker')} from ${as('max')}`); }
      expect(await evidence(p)).toEqual([]);
    });

    it('a statement on the tables, also by the checker, and also with all rights to them', async () => {
      const { id: p } = await c.ready();
      await c.check(p, await c.report(p, [reason('a')]));
      const all = async () => [await evidence(p), await admin('select * from icd_governed.checkers'), await admin('select number from icd_governed.events where project_id = $1', [p]), await admin('select * from icd_governed.rights order by project_id, login, what, role')];
      const before = await all();
      const ways = [
        `update icd_governed.evidence set report = '{}'`, 'delete from icd_governed.evidence', `insert into icd_governed.evidence (project_id, number, report) values (${p}, 1, '{}')`,
        `insert into icd_governed.checkers (login, login_id, named_by, reason) select rolname, oid, 'x', 'x' from pg_roles where rolname = session_user`, 'delete from icd_governed.checkers', 'update icd_governed.checkers set login_id = 1',
        `insert into icd_governed.events (project_id, number, data, previous, sum) values (${p}, 9999, '{"action":"check"}', '', '')`,
        `insert into icd_governed.rights (project_id, login, login_id, what) select ${p}, rolname, oid, 'check' from pg_roles where rolname = session_user`,
        `select icd_governed.name_checker(session_user, true, 'me')`, `select icd_governed.record(${p}, 'check', '{"x":1}')`, `select icd_governed.take(${p})`, `select icd_governed.hold_policy(${p}, null)`,
      ];
      const who: Who[] = ['ann', 'rita', 'max', 'manager', 'checker', 'spare'];
      for (const x of who) for (const sql of ways) expect([x, sql, await tryIt(x, sql)]).toEqual([x, sql, '42501']);
      const right = `insert, update, delete on icd_governed.evidence, icd_governed.checkers, icd_governed.rights, icd_governed.events`;
      await admin(`grant ${right} to ${as('max')}, ${as('checker')}`);
      try {
        for (const x of ['max', 'checker'] as Who[]) for (const sql of ways) expect([x, sql, ['done', '42501']]).toEqual([x, sql, expect.arrayContaining([await tryIt(x, sql)])]);
        expect((await c.lines('problems', p)).join()).toContain('may write to icd_governed.evidence');
      } finally { await admin(`revoke ${right} from ${as('max')}, ${as('checker')}`); }
      expect(await all()).toEqual(before);
      // Nobody but the administrator reads who is named. And the report stays, also when an administrator slips.
      for (const x of who) expect(await tryIt(x, 'select * from icd_governed.checkers')).toBe('42501');
      for (const sql of ['delete from icd_governed.evidence', `update icd_governed.evidence set report = '{}'`, 'truncate icd_governed.evidence']) expect([sql, await codeOf(admin(sql))]).toEqual([sql, '42501']);
      expect([await c.lines('problems', p), await c.lines('verify', p)]).toEqual([[], []]);
    });

    it('a project manager, who gives the right only to an account that was named, and no other right to that', async () => {
      const { id: p } = await c.ready();
      const named = { ok: false, why: 'Only an account that the administrator of the database named as a checker can have this right.' };
      for (const who of ['manager', 'max', 'ann', 'spare'] as Who[]) expect([who, await s.right(p, who, 'check')]).toEqual([who, named]);
      for (const what of ['read', 'edit', 'release', 'manage']) expect([what, await s.right(p, 'checker', what)]).toEqual([what, { ok: false, why: 'This account is a checker, and a checker can have no other right.' }]);
      expect(await s.right(p, 'checker', 'review', 'Systems')).toMatchObject({ ok: false });
      expect(await s.call('ann', 'set_right', p, as('ann'), 'check', '', true, 'me')).toMatchObject({ ok: false, why: 'This account may not give or take rights.' });
      // The checker itself does nothing but check.
      const now = await c.row(p);
      expect(await c.setPolicy(p, policyWith(), { by: 'checker' })).toMatchObject({ ok: false });
      expect(await c.release(p, '1', { by: 'checker' })).toMatchObject({ ok: false, why: 'This account may not release.' });
      expect(await s.commit(p, 'checker', 'x')).toMatchObject({ ok: false, why: 'This account may not edit.' });
      expect(await s.approve(p, 'checker', 'Systems')).toMatchObject({ ok: false });
      expect(await s.call('checker', 'decide', p, 'rule/x', DECISION, 'x')).toMatchObject({ ok: false });
      expect(await tryIt('checker', `update icd_workbench.signals set position = 1 where project_id = ${p}`)).toBe('42501');
      expect(await c.row(p)).toEqual(now);
      expect((await s.rows('checker', 'select count(*)::int as n from icd_workbench.signals where project_id = $1', [p]))[0].n).toBeGreaterThan(0);
    });

    it('a weaker policy: that is recorded, and ends the approvals and the check', async () => {
      const { id: p } = await c.ready();
      await c.approveAll(p);
      const { event } = await c.check(p);
      expect(await c.fitting(p)).toBe(event);
      expect(await c.setPolicy(p, policyWith(), { why: 'no checker this week' })).toMatchObject({ ok: true });
      expect((await s.events(p, 'policy')).at(-1)).toMatchObject({ login: as('manager'), reason: 'no checker this week', releasePolicy: { recheck: null }, before: { releasePolicy: { recheck: CHECKER } } });
      const evaluation = await c.report(p);
      expect(await c.release(p, '1', { evaluation })).toEqual({ ok: false, why: 'These approvals are missing: Systems, Safety.' });
      // Set back, the check of before is not one for these rules.
      expect(await c.setPolicy(p, RECHECKED)).toMatchObject({ ok: true });
      expect(await c.fitting(p)).toBeNull();
      await c.approveAll(p);
      expect(await why(p)).toBe('The last independent check was of r2. The policy changed since.');
      // Without it, the release says that nobody checked again.
      await c.setPolicy(p, policyWith());
      await c.approveAll(p);
      expect(await c.release(p, '1', { evaluation: await c.report(p) })).toMatchObject({ ok: true });
      expect((await baseline(p, '1')).checked).toBeNull();
    });

    it('what the releasing account says, or a project that asks for no check', async () => {
      const { id: p } = await c.ready();
      await c.approveAll(p);
      const evaluation = await c.report(p);
      expect(await c.release(p, '1', { evaluation })).toMatchObject({ ok: false, why: expect.stringContaining('has not been checked independently') });
      await c.check(p, await c.report(p, [reason('a')]));
      expect(await c.release(p, '1', { evaluation })).toMatchObject({ ok: false, why: expect.stringContaining('found 1 thing that blocks') });
      const { id: q } = await c.ready(policyWith());
      expect(await c.check(q)).toEqual({ ok: false, why: 'The release policy of this project asks for no independent check.' });
      expect(await listed('checker')).not.toContain(q);
    });

    it('a checker of another project', async () => {
      const [{ id: p }, { id: q }] = [await c.ready(), await c.ready()];
      await c.name('spare');
      try {
        expect(await s.right(q, 'spare', 'check')).toMatchObject({ ok: true });
        expect(await c.check(p, undefined, { by: 'spare' })).toEqual(NO_PROJECT);
        const theirs = await listed('spare');
        expect(theirs).toEqual([q]);
        const { event } = await c.check(p);
        expect(await s.rows('spare', 'select * from icd_governed.evidence where project_id = $1', [p])).toEqual([]);
        expect(await c.fitting(p, 'spare')).toBeNull();
        expect(await c.fitting(p)).toBe(event);
        expect(await c.fitting(q)).toBeNull();
      } finally { await c.name('spare', false); }
    });
  });

  describe('the administrator names a checker', () => {
    const name = (...x: Parameters<Checking['name']>) => c.name(...x).then(() => 'done', (e) => (e as Error).message);

    it('that can do nothing else, with a reason, and an event in each governed project', async () => {
      const { id: p } = await c.ready();
      const only = (who: string, what: string) => `The account ${as(who)} cannot be a checker, which reads and does nothing else: ${what}. Nothing was changed.`;
      expect(await name('ann')).toBe(only('ann', `it belongs to ${as('icd_members')}, and so can edit`));
      expect(await name('nobody')).toBe(`There is no account ${as('nobody')} that can sign in. Nothing was changed.`);
      expect(await name('icd_readers')).toContain('that can sign in');
      expect(await name('spare', true, ' ')).toContain('give a reason');
      expect(await name('spare', false)).toBe(`The account ${as('spare')} is not named as a checker. Nothing was changed.`);
      expect(await s.right(p, 'spare', 'read')).toMatchObject({ ok: true });
      expect(await name('spare')).toBe(only('spare', 'it has another right in a governed project'));
      await s.right(p, 'spare', 'read', '', false);
      await admin(`revoke ${as('icd_readers')} from ${as('spare')}`);
      expect(await name('spare')).toBe(only('spare', `it does not belong to ${as('icd_readers')}`));
      await admin(`grant ${as('icd_readers')} to ${as('spare')}; alter role ${as('spare')} createrole`);
      expect(await name('spare')).toContain('it can make and change accounts');
      await admin(`alter role ${as('spare')} nocreaterole`);
      await admin(`grant ${as('checker')} to ${as('spare')}`);
      expect(await name('spare')).toBe(only('spare', `it can take on the account ${as('checker')}`));
      await admin(`revoke ${as('checker')} from ${as('spare')}`);
      expect(await name('spare', true, 'the second one')).toBe('done');
      expect((await s.events(p, 'checker')).at(-1)).toMatchObject({ to: as('spare'), given: true, reason: 'the second one' });
      // A project that was governed after that has it in the event of the right.
      const { id: q } = await s.governed();
      expect(await s.right(q, 'spare', 'check')).toMatchObject({ ok: true });
      expect(await s.events(q, 'checker')).toEqual([]);
      expect((await s.events(q, 'right')).at(-1)).toMatchObject({ to: as('spare'), named: { by: s.server.at('').user, at: expect.stringMatching(/^\d{4}-.*Z$/), reason: 'the second one' } });
      // And no checker becomes a project manager.
      const { id: r } = await s.project();
      await expect(admin(`select icd_governed.govern($1, $2, array['A'], false, 'test')`, [r, as('spare')])).rejects.toThrow('is a checker, and a checker can have no other right');
      // Ended, its right goes in every project, and so do its checks.
      expect(await s.right(p, 'spare', 'check')).toMatchObject({ ok: true });
      const { event } = await c.check(p, undefined, { by: 'spare' });
      expect(await c.fitting(p)).toBe(event);
      expect(await name('spare', false, 'gone')).toBe('done');
      expect(await c.fitting(p)).toBeNull();
      expect((await s.events(p, 'right')).at(-1)).toMatchObject({ to: as('spare'), right: 'check', given: false, reason: 'gone' });
      expect(await c.check(p, undefined, { by: 'spare' })).toEqual(NO_PROJECT);
      expect([await c.lines('problems', p), await c.lines('verify', p)]).toEqual([[], []]);
    });

    it('and approvals, checks and releases wait while it can do more after all', async () => {
      const { id: p } = await c.ready();
      const { id: q } = await s.governed();
      const waits = async (what: string) => {
        const lines = await c.lines('problems', p);
        expect(lines).toEqual([expect.stringContaining(what)]);
        for (const a of [await c.check(p), await s.approve(p, 'rita', 'Systems'), await c.release(p, '1')]) expect(a).toEqual({ ok: false, why: `The database is not set up safely: ${lines[0]}` });
      };
      await admin(`grant ${as('icd_members')} to ${as('checker')}`);
      await waits(`${as('checker')} checks here, and a checker can do nothing else: it belongs to ${as('icd_members')}`);
      await admin(`revoke ${as('icd_members')} from ${as('checker')}`);
      const give = `insert into icd_governed.rights (project_id, login, login_id, what) select ${q}, rolname, oid, 'release' from pg_roles where rolname = '${as('checker')}'`;
      await admin(give);
      await waits('it has another right in a governed project');
      await admin(`delete from icd_governed.rights where project_id = ${q} and what = 'release'`);
      const [held] = await admin('select login_id, named_by, reason from icd_governed.checkers where login = $1', [as('checker')]);
      await admin('delete from icd_governed.checkers where login = $1', [as('checker')]);
      await waits(`${as('checker')} may check here, and is not named as a checker of this database.`);
      await admin('insert into icd_governed.checkers (login, login_id, named_by, reason) values ($1, $2, $3, $4)', [as('checker'), held.login_id, held.named_by, held.reason]);
      expect(await c.lines('problems', p)).toEqual([]);
      expect(await c.check(p)).toMatchObject({ ok: true });
    });

    it('anew after it was renamed or made again: until then no check of it counts', async () => {
      const { id: p } = await c.ready();
      await c.approveAll(p);
      const { event } = await c.check(p);
      const gone = `The account ${as('checker')} is not the one the right was given to.`;
      await admin(`alter role ${as('checker')} rename to ${as('renamed')}`);
      try {
        expect(await c.fitting(p)).toBeNull();
        expect(await c.lines('problems', p)).toEqual([gone]);
      } finally { await admin(`alter role ${as('renamed')} rename to ${as('checker')}`); }
      expect(await c.fitting(p)).toBe(event);
      // Another account with the same name, as after a move to another server: neither its right nor its checks came along.
      await admin(`alter role ${as('checker')} rename to ${as('before')}; create role ${as('checker')} login; grant ${as('icd_readers')} to ${as('checker')}`);
      try {
        expect(await c.fitting(p)).toBeNull();
        expect(await c.lines('problems', p)).toEqual([gone]);
        expect(await why(p)).toContain(gone);
        expect(await s.right(p, 'checker', 'check')).toMatchObject({ ok: false, why: expect.stringContaining('Only an account that the administrator') });
        await c.name('checker');
        expect(await s.right(p, 'checker', 'check')).toMatchObject({ ok: true });
        expect(await c.lines('problems', p)).toEqual([]);
        expect(await c.fitting(p)).toBeNull();
        expect(await why(p)).toBe('The account that checked r2 may not do so any more. Run the check with another one.');
      } finally {
        await admin(`drop role ${as('checker')}`);
        await admin(`alter role ${as('before')} rename to ${as('checker')}`);
        await c.name('checker');
      }
      expect(await c.lines('verify', p)).toEqual([]);
    });
  });

  it('shows in verify() when somebody with all rights changed a report, took it away or added one', async () => {
    const { id: p } = await c.ready();
    const { event } = await c.check(p, await c.report(p, [reason('a')]));
    const [{ was }] = await admin('select report::text as was from icd_governed.evidence where project_id = $1', [p]);
    await admin('alter table icd_governed.evidence disable trigger user');
    try {
      await admin('update icd_governed.evidence set report = $2 where project_id = $1', [p, JSON.stringify(await c.report(p))]);
      expect(await c.lines('verify', p)).toEqual([`The report of event ${event} was changed or removed.`]);
      await admin('delete from icd_governed.evidence where project_id = $1', [p]);
      expect(await c.lines('verify', p)).toEqual([`The report of event ${event} was changed or removed.`]);
      await admin(`insert into icd_governed.evidence (project_id, number, report) values ($1, 1, '{}'), ($1, $2, $3)`, [p, event, was]);
      expect(await c.lines('verify', p)).toEqual(['The report 1 was added without an event.']);
      await admin('delete from icd_governed.evidence where project_id = $1 and number = 1', [p]);
    } finally { await admin('alter table icd_governed.evidence enable trigger user'); }
    expect([await c.lines('problems', p), await c.lines('verify', p)]).toEqual([[], []]);
  });

  describe('where the policy asks for no second check', () => {
    it('is refused with errors that the checks counted, for another revision, and without a change since the last', async () => {
      const { id: p } = await c.ready(policyWith());
      await c.approveAll(p);
      const good = await c.report(p);
      expect(await c.release(p, '1', { found: { errors: 3, warnings: 0 }, evaluation: good })).toEqual({ ok: false, why: 'What the checks found counts errors, and an error always blocks a release.' });
      expect(await c.release(p, '1', { evaluation: { ...good, validation: { errors: 3, warnings: 0 } } })).toMatchObject({ ok: false, why: expect.stringContaining('counts errors') });
      expect(await c.release(p, '1', { evaluation: { ...good, candidate: { ...good.candidate, revision: 'r1' } } })).toEqual({ ok: false, why: 'The report is about another design.' });
      expect(await c.release(p, '1', { evaluation: good })).toMatchObject({ ok: true });
      expect(await c.release(p, '2', { evaluation: await c.report(p) })).toEqual({ ok: false, why: 'Nothing has changed since the last release, 1.' });
    });
  });

  describe.skipIf(inside)('at the same moment', () => {
    const waiting = (n = 1) => expect.poll(async () => (await admin(`select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock'`))[0].n, { timeout: 10_000 }).toBeGreaterThanOrEqual(n);

    it('as a commit, the check waits for it, and is refused as it is about the design of before', async () => {
      const { id: p } = await c.ready();
      const [now, report] = [await c.row(p), await c.report(p)];
      await s.at.ann.query('begin');
      try {
        expect(await s.commit(p, 'ann', 'r3')).toMatchObject({ ok: true });
        const late = c.check(p, report, { commit: now.commit_no, checksum: now.checksum });
        await waiting();
        await s.at.ann.query('commit');
        expect(await late).toEqual({ ok: false, why: 'The committed design is not the one that was checked.' });
      } finally { await s.at.ann.query('rollback').catch(() => {}); }
    });

    it('as the end of its checker, a report waits for it, and is refused', async () => {
      const { id: p } = await c.ready();
      const [now, report, second] = [await c.row(p), await c.report(p), await s.server.connect()];
      try {
        await second.query('begin');
        await second.query('select icd_governed.name_checker($1, false, $2)', [as('checker'), 'ended']);
        const late = s.call('checker', 'record_check', p, now.commit_no, now.checksum, now.policy_no, now.decisions_no, JSON.stringify(CHECKER), JSON.stringify(report));
        await waiting();
        await second.query('commit');
        expect((await late).ok).toBe(false);
        expect(await evidence(p)).toEqual([]);
      } finally { await second.query('rollback').catch(() => {}); second.close(); await c.name('checker'); }
    });

    it('as a change of the policy, or the end of the right to check, a release waits for it, and is refused', async () => {
      for (const change of [(p: number) => c.setPolicy(p, policyWith()), (p: number) => s.right(p, 'checker', 'check', '', false)]) {
        const { id: p } = await c.ready();
        await c.approveAll(p);
        await c.check(p);
        const now = await c.row(p);
        await s.at.manager.query('begin');
        try {
          expect(await change(p)).toMatchObject({ ok: true });
          const late = s.call('max', 'release', p, now.commit_no, now.checksum, now.policy_no, '1', JSON.stringify(COUNTS), 'test', null, null);
          await waiting();
          await s.at.manager.query('commit');
          expect((await late).ok).toBe(false);
        } finally { await s.at.manager.query('rollback').catch(() => {}); }
      }
    });

    it('as a save, a change of the policy waits, and both go through', async () => {
      const { id: p } = await c.ready(undefined);
      await s.at.ann.query('begin');
      try {
        await s.at.ann.query('update icd_workbench.signals set data = data where project_id = $1', [p]);
        const policy = c.setPolicy(p, RECHECKED);
        await waiting();
        await s.at.ann.query('update icd_workbench.signals set data = data where project_id = $1', [p]);
        await s.at.ann.query(`update icd_workbench.projects set saved_at = now() where id = $1`, [p]);
        await s.at.ann.query('commit');
        expect(await policy).toMatchObject({ ok: true });
      } finally { await s.at.ann.query('rollback').catch(() => {}); }
      expect(await c.lines('verify', p)).toEqual([]);
    });

    it('as an administrator who names it, a checker with an open transaction holds up no project', async () => {
      const { id: p } = await c.ready();
      // A connection of its own: the usual one could not ask who waits while it waits itself.
      const second = await s.server.connect();
      await s.at.checker.query('begin');
      try {
        await s.at.checker.query('select icd_governed.to_check()');
        const named = second.query('select icd_governed.name_checker($1, true, $2)', [s.as('checker'), 'once more']);
        await waiting();
        expect(await s.commit(p, 'ann', 'r3')).toMatchObject({ ok: true });
        await s.at.checker.query('commit');
        await named;
      } finally { await s.at.checker.query('rollback').catch(() => {}); second.close(); }
      expect(await c.lines('verify', p)).toEqual([]);
    });
  });
});
