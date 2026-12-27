// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { version } from '../../package.json';
import { run } from '../../src/checker/run';
import { checkedText } from '../../src/core/baselines';
import { serverSays } from '../../src/core/governed';
import { judgeContent, subjectOf } from '../../src/core/releaseEvaluation';
import { effectivePolicy, presetPolicy, PRESETS, type ReleasePolicy } from '../../src/core/releasePolicy';
import type { Connection } from '../../src/storage/connection';
import { connect } from '../../src/storage/postgresDriver';
import { SCHEMA, TABLES } from '../../src/storage/postgresTables';
import { hasReal } from '../postgresServer';
import { checked, postgresRepository } from '../present';
import { releasable } from '../releaseFixture';
import { checking, type Checking } from './checking';
import { setting, type Setting, type Who } from './setting';

/** Issue #405: icd-checker itself against the server, from a commit to a release, and each way in which what it read can be out of date. */

const ME = { version, sha256: 'c'.repeat(64) };
/** As mild as a governed project can have it. */
const RECHECK: ReleasePolicy = { ...presetPolicy('development', 1), preset: 'own', rules: { ...PRESETS.development.rules, approvals: 'block' }, recheck: ME };
const STRICT: ReleasePolicy = { ...presetPolicy('controlled', 1), recheck: ME };
const ENGINES: [string, boolean][] = [['the embedded engine', true], ...(hasReal ? [['a real server', false] as [string, boolean]] : [])];

describe.each(ENGINES)('the checker on %s', (_, inside) => {
  let s: Setting;
  let c: Checking;
  beforeAll(async () => { s = await setting({ embedded: inside }); c = checking(s); await c.name('checker'); }, 60_000);
  afterAll(() => s?.stop());

  /** The program as somebody starts it. `between` happens after it has read the project, and before it hands in its report. */
  const checker = async (project: string, { who = 'checker' as Who, sha256 = ME.sha256, password = s.password, between = undefined as (() => Promise<unknown>) | undefined } = {}) => {
    const to = s.server.at('');
    const wrapped = (x: Connection): Connection => ({
      close: () => { if (!inside) x.close(); }, get lost() { return x.lost; },
      query: async (sql, values) => { if (between && sql.includes('record_check(')) { const first = between; between = undefined; await first(); } return x.query(sql, values); },
    });
    // The embedded engine has no accounts to sign in to, so there the program is given the session of the account.
    const r = await run(['--host', to.host, '--port', String(to.port), '--database', to.database, '--user', s.as(who), '--project', project, '--json'], {
      env: { PGPASSWORD: password || 'none' }, sha256, connect: async (at, word) => wrapped(inside ? s.at[who] : await connect(at, word, { encryption: 'auto' })),
    });
    const { projects: [line], error } = JSON.parse(r.stdout) as { projects: { outcome: string; why?: string; event?: number; before?: true; report?: { reasons: object[]; result: string } }[]; error: string | null };
    return { code: r.code, out: r.stdout + r.stderr, line, error };
  };
  const ready = async (policy = RECHECK) => {
    const made = await s.governed(releasable());
    await s.usualRights(made.id);
    for (const a of [await s.right(made.id, 'checker', 'check'), await s.commit(made.id, 'ann', 'r2'), await c.setPolicy(made.id, policy)]) if (!a.ok) throw new Error(a.why);
    return made;
  };
  const accept = (p: number, finding: string) => s.call('ann', 'decide', p, finding, JSON.stringify({ finding, item: 'An item', text: 'A warning', evidence: '', reason: 'Known', reviewer: 'x', date: '2026-01-01T00:00:00Z' }), 'Known');
  const events = async (p: number) => (await s.events(p, 'check')).length;

  it('takes a project from a commit to a release, and does no work twice', async () => {
    const { id: p, name } = await ready();
    await c.approveAll(p);
    expect(await c.release(p, '9')).toMatchObject({ ok: false, why: expect.stringContaining('r2 has not been checked independently') });
    const first = await checker(name);
    expect([first.code, first.line]).toEqual([0, expect.objectContaining({ outcome: 'passes', revision: 'r2', event: expect.any(Number) })]);
    expect(await c.fitting(p)).toBe(first.line.event);
    expect((await checker(name)).line).toEqual({ project: name, outcome: 'passes', before: true, revision: 'r2', event: first.line.event });
    expect(await events(p)).toBe(1);
    // What the releasing account says of the checks does not count.
    expect(await c.release(p, '9', { found: { errors: 77, warnings: 0 } })).toMatchObject({ ok: true });
    const [{ data }] = await s.server.sql(`select data from ${SCHEMA}.baselines where project_id = $1 and record = '9'`, [p]) as [{ data: Record<string, any> }];
    expect(data.checked).toMatchObject({ name: s.as('checker'), ...ME, event: first.line.event });
    expect([data.validation.errors, data.evaluation.reasons]).toEqual([0, first.line.report!.reasons]);
    expect(await c.lines('verify', p)).toEqual([]);
    // What the next one no longer covers is held against this release, so the old report is out of date.
    expect((await c.standing(name)).recheck.says).toContain('The last release changed since');
    expect((await checker(name)).line).toMatchObject({ outcome: 'passes', report: { base: { label: '9' } } });
  });

  it('is named by a release only where the server recorded its check', async () => {
    // Written while the project was an ordinary one.
    const written = { name: s.as('checker'), date: '2026-05-06T07:08:09.000Z', ...ME, event: 12 };
    const p = releasable();
    const { id, name } = await s.governed({ ...p, baselines: p.baselines.map((b, i) => (i ? b : { ...b, checked: written })) });
    await s.usualRights(id);
    for (const a of [await s.right(id, 'checker', 'check'), await s.commit(id, 'ann', 'r2'), await c.setPolicy(id, RECHECK)]) if (!a.ok) throw new Error(a.why);
    await c.approveAll(id);
    await checker(name);
    expect(await c.release(id, '9')).toMatchObject({ ok: true });
    const at = s.at.eve;
    const repository = checked(postgresRepository(name, { connect: async () => ({ query: (sql, values) => at.query(sql, values), close: () => {}, lost: false }), user: s.as('eve') }));
    const { project: { baselines: [now, before] }, governed } = (await repository.load())!;
    expect(before.checked).toEqual(written);
    expect(checkedText(now, serverSays(governed!, now))).toMatch(/^Checked again by the account /);
    expect(checkedText(before, serverSays(governed!, before))).toBe('Checks as written before the project was governed, not verified');
  });

  it('finds what the workbench finds in the same project', async () => {
    const { name } = await ready(STRICT);
    const { line, code } = await checker(name);
    const at = s.at.eve;
    const { project } = (await checked(postgresRepository(name, { connect: async () => ({ query: (sql, values) => at.query(sql, values), close: () => {}, lost: false }), user: s.as('eve') })).load())!;
    const workbench = judgeContent({ ...subjectOf(project), policy: effectivePolicy(STRICT, { approvals: ['Systems', 'Safety'], selfApproval: false })! });
    expect(line.report!.reasons).toEqual(JSON.parse(JSON.stringify(workbench)));
    expect([code, line.outcome]).toEqual([20, 'blocked']);
  });

  it('records what blocks, and nobody can release with it', async () => {
    const { id: p, name } = await ready(STRICT);
    const { line } = await checker(name);
    expect(line).toMatchObject({ outcome: 'blocked', event: expect.any(Number) });
    await c.approveAll(p);
    expect(await c.release(p, '9')).toMatchObject({ ok: false, why: expect.stringMatching(/The independent check of r2 found \d+ things? that blocks? a release/) });
    const again = await checker(name);
    expect([again.code, again.line]).toEqual([20, expect.objectContaining({ outcome: 'blocked', before: true, why: expect.stringContaining('The independent check of r2 found') })]);
    expect(await events(p)).toBe(1);
  });

  it('has its report refused when something changed while it ran', async () => {
    const { id: p, name } = await ready();
    const refused = async (between: () => Promise<unknown>, why: string) => {
      const before = await events(p);
      const r = await checker(name, { between });
      expect([r.code, r.line.outcome, r.line.why]).toEqual([30, 'not checked', `The server refused the report: ${why}`]);
      expect(await events(p)).toBe(before);
      expect((await checker(name)).line.outcome).toBe('passes');
    };
    await refused(() => s.commit(p, 'ann', 'r3'), 'The committed design is not the one that was checked.');
    await s.commit(p, 'ann', 'r4');
    await refused(() => accept(p, 'finding-1'), 'The accepted warnings changed.');
    await s.commit(p, 'ann', 'r5');
    await refused(() => c.setPolicy(p, { ...RECHECK, rules: { ...RECHECK.rules, warnings: 'settle' } }).then(() => c.setPolicy(p, RECHECK)), 'The rules changed.');
    // The working copy is no part of it.
    await s.commit(p, 'ann', 'r6');
    expect((await checker(name, { between: () => s.rows('ann', `update ${SCHEMA}.devices set position = position where project_id = $1`, [p]) })).line.outcome).toBe('passes');
  });

  it('checks again after each change that ends its report', async () => {
    const { id: p, name } = await ready();
    await checker(name);
    const steps: [string, () => Promise<unknown>][] = [['The design changed', () => s.commit(p, 'ann', 'r3')], ['The accepted warnings changed', () => accept(p, 'finding-1')], ['The policy changed', () => c.setPolicy(p, RECHECK, { roles: ['Systems'] })]];
    for (const [says, change] of steps) {
      const was = await c.fitting(p);
      await change();
      expect(await c.fitting(p), says).toBeNull();
      expect((await c.standing(name)).recheck.says).toContain(says);
      const { line } = await checker(name);
      expect([line.outcome, line.before], says).toEqual(['passes', undefined]);
      expect(await c.fitting(p)).toBeGreaterThan(was!);
    }
  });

  it('cannot hand in an old report, nor one about a design that somebody changed without a commit', async () => {
    const { id: p, name } = await ready();
    const { report } = (await checker(name)).line;
    const old = await c.row(p);
    await s.commit(p, 'ann', 'r3');
    const { validation, ...evaluation } = report as Record<string, unknown>;
    const now = await c.row(p);
    const given = (commit: number, checksum: string) => s.call('checker', 'record_check', p, commit, checksum, now.policy_no, now.decisions_no, JSON.stringify(ME), JSON.stringify({ ...evaluation, validation }));
    expect(await given(old.commit_no, old.checksum)).toMatchObject({ ok: false, why: 'The committed design is not the one that was checked.' });
    expect(await given(now.commit_no, now.checksum)).toMatchObject({ ok: false, why: 'The report is about another design.' });
    // Only an administrator can do this, with the triggers off. The checksum that the program works out is then another one.
    await s.server.sql(`begin; set local session_replication_role = replica; update ${SCHEMA}.project_parts set value = jsonb_set(value::jsonb, '{signals,0,description}', '"by hand"')::json where project_id = ${p} and name = 'committed'; commit`);
    const r = await checker(name);
    expect([r.code, r.line.why]).toEqual([30, 'The server refused the report: The committed design is not the one that was checked.']);
  });

  it('is refused as another file or another account, and says where nobody checks', async () => {
    const { id: p, name } = await ready();
    expect((await checker(name, { sha256: 'd'.repeat(64) })).line).toMatchObject({ outcome: 'not checked', why: expect.stringContaining('asks for another file of checker') });
    expect(await checker(name, { who: 'spare' })).toMatchObject({ code: 30, error: expect.stringContaining('This account is not a checker') });
    await s.right(p, 'checker', 'check', '', false);
    expect((await checker(name)).line).toMatchObject({ outcome: 'not checked', why: expect.stringContaining('There is no such project for this account') });
    expect(await events(p)).toBe(0);
    await c.approveAll(p);
    expect(await c.release(p, '9')).toMatchObject({ ok: false, why: expect.stringMatching(/r2 has not been checked independently\. The checker (has never been here|was last seen)/) });
  });

  it('has an account that can write nothing but a report', async () => {
    const { id: p } = await ready();
    const { commit_no, checksum, policy_no, decisions_no } = await c.row(p);
    const held = async () => JSON.stringify(await Promise.all(['project_parts', ...Object.values(TABLES).map((x) => x.table)].map((t) => s.server.sql(`select x::text from ${SCHEMA}.${t} x where project_id = $1 order by 1`, [p]))));
    const before = await held();
    for (const t of ['project_parts', ...Object.values(TABLES).map((x) => x.table)]) {
      expect(await s.attempt('checker', `delete from ${SCHEMA}.${t} where project_id = $1`, [p]), t).toBe('denied');
      expect(await s.attempt('checker', `update ${SCHEMA}.${t} set project_id = project_id where project_id = $1`, [p]), t).toBe('denied');
      expect(await s.attempt('checker', `insert into ${SCHEMA}.${t} (project_id) values ($1)`, [p]), t).toBe('denied');
    }
    for (const t of ['projects', 'events', 'evidence', 'rights', 'checkers', 'refused']) expect(await s.attempt('checker', `delete from icd_governed.${t}`), t).toBe('denied');
    const acts: [string, ...unknown[]][] = [
      ['commit', p, commit_no, '{}', '{}'], ['decide', p, 'x', '{}', 'why'], ['approve', p, commit_no, checksum, policy_no, decisions_no, 'Systems'],
      ['release', p, commit_no, checksum, policy_no, '9', '{}', 'test'], ['set_right', p, s.as('checker'), 'edit', '', true, 'why'], ['set_policy', p, ['Systems'], true, 'why'],
    ];
    for (const [f, ...values] of acts) expect(await s.call('checker', f, ...values), f).toMatchObject({ ok: false });
    await expect(s.rows('checker', `select icd_governed.name_checker($1, true, 'why')`, [s.as('spare')])).rejects.toMatchObject({ code: '42501' });
    expect(await held()).toBe(before);
  });

  it.skipIf(inside)('signs in by itself, and a wrong password is in no output', async () => {
    const { name } = await ready();
    const r = await checker(name, { password: 'wrong-geheim' });
    expect([r.code, r.error]).toEqual([30, expect.stringContaining('did not accept the password')]);
    expect(r.out).not.toContain('wrong-geheim');
  });
});
