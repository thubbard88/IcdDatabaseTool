// @vitest-environment node
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { database } from '../../src/cli/history';
import { run } from '../../src/cli/run';
import { candidateOf, release } from '../../src/core/baselines';
import { auditRows, readAudit } from '../../src/core/auditMark';
import { parseCsv, toCsv } from '../../src/core/csv';
import type { AuditMark, AuditSaid } from '../../src/core/model/governed';
import type { Project } from '../../src/core/model/types';
import { MANIFEST, packageFolder, releaseFiles, writeRelease } from '../../src/core/releaseFiles';
import { sha256 } from '../../src/core/sha256';
import { RefusedError } from '../../src/storage/postgresRepository';
import { UnreachableError } from '../../src/storage/repository';
import { folderOf, scratch } from '../cliFolder';
import { hasReal } from '../postgresServer';
import { postgresRepository } from '../present';
import { releasable } from '../releaseFixture';
import { setting, type Setting, type Who } from './setting';

/*
 * Issue 182: the manifest of a release of a governed project names the last event of the audit history, and "govern verify" says
 * whether the history in the database still leads to it. See history.test.ts for how the command gets its session.
 */

const folders: string[] = [];
const temporary = () => { const f = scratch(); folders.push(f); return f; };
let s: Setting;
let p: { id: number; name: string };
let project: Project;
let copy: string;
/** The manifest that is kept elsewhere, and what it said. */
let kept: string;
let mark: AuditMark;

const url = (who: Who) => { const to = s.server.at(''); return `postgresql://${s.as(who)}@${to.host}:${to.port}/${to.database}`; };
const cli = async (...args: string[]) => { const r = await run([...args, '--json']); return { code: r.code, ...JSON.parse(r.stdout) }; };
const signIn = () => {
  vi.stubEnv('ICD_WORKBENCH_PASSWORD', s.password);
  if (!hasReal) vi.spyOn(database, 'connect').mockImplementation(async (where) => {
    const who = (Object.keys(s.at) as Who[]).find((x) => s.as(x) === where.user)!;
    return { query: (sql, values) => s.at[who].query(sql, values), close: () => {}, lost: false };
  });
};
const from = (who: Who, name = p.name) => ['--database', url(who), '--project', name];
const exportTo = async (out: string, ...more: string[]) => {
  const r = await cli('export', copy, '--baseline', '9.1', '--out', out, ...more);
  const at = join(out, packageFolder(project.baselines[0]), MANIFEST);
  return { ...r, at, manifest: r.code === 0 || r.code === 20 ? readFileSync(at, 'utf8') : '' };
};
const look = (...more: string[]) => cli('govern', 'verify', kept, ...more);
const said = (text: string) => readAudit(parseCsv(text));
const without = (text: string) => text.replace(/^# Audit .*\r\n/gm, '');
const events = async () => (await s.server.sql('select number::int, data::text as data from icd_governed.events where project_id = $1 order by number', [p.id])) as { number: number; data: string }[];
/** What somebody can do who may change everything, and works out all sums again. */
const rewrite = async (change: (data: string) => string) => {
  let previous = '';
  for (const e of await events()) {
    const data = change(e.data);
    const sum = sha256(previous + data);
    await s.server.sql('update icd_governed.events set data = $3, previous = $4, sum = $5 where project_id = $1 and number = $2', [p.id, e.number, data, previous, sum]);
    previous = sum;
  }
  await s.server.sql('update icd_governed.projects set last_sum = $2 where project_id = $1', [p.id, previous]);
};

beforeAll(async () => {
  s = await setting({ embedded: !hasReal });
  p = await s.governed(releasable());
  await s.usualRights(p.id);
  await s.commit(p.id, 'ann', 'c1');
  await s.approve(p.id, 'rita', 'Systems');
  await s.approve(p.id, 'rolf', 'Safety');
  expect(await s.release(p.id, 'max', '9.1')).toMatchObject({ ok: true });
  project = (await repository('eve').load())!.project;
  copy = folderOf(project);
  folders.push(copy);
}, 120_000);
afterAll(async () => { await s?.stop(); folders.forEach((f) => rmSync(f, { recursive: true, force: true })); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const repository = (who: Who, name = p.name) => postgresRepository(name, { connect: async () => ({ query: (sql, values) => s.at[who].query(sql, values), close: () => {}, lost: false }), user: s.as(who), pollMs: 10 });

describe('the manifest of a release of a governed project', () => {
  it('names the last event, its sum and the time of the server', async () => {
    signIn();
    const r = await exportTo(temporary(), ...from('eve'));
    expect([r.code, r.error]).toEqual([0, undefined]);
    kept = r.at;
    mark = said(r.manifest) as AuditMark;
    const [last] = await s.server.sql('select number::int, sum from icd_governed.events where project_id = $1 order by number desc limit 1', [p.id]);
    expect(mark).toEqual({ project: p.name, number: last.number, sum: last.sum, read: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/) });
    expect(r.audit).toEqual(mark);
    expect((await cli('release', 'verify', join(kept, '..'), '--project', copy, '--fail-on', 'none')).findings.filter((f: { level: string }) => f.level === 'Error')).toEqual([]);
  });

  it('is byte for byte as before without a governed project', async () => {
    const plain = await exportTo(temporary());
    expect(plain.manifest).not.toContain('# Audit');
    expect(plain).not.toHaveProperty('audit');
    expect(without(readFileSync(kept, 'utf8'))).toBe(plain.manifest);
    let screen = '';
    const b = project.baselines[0];
    await writeRelease(b, releaseFiles(b, 'values', {}), [], {}, async (path, content) => { if (path === MANIFEST) screen = new TextDecoder().decode(content); return { outcome: 'saved' }; }, () => {}, { mode: 'values' });
    expect(screen).toBe(plain.manifest);
  });

  it('is asked of the server by the workbench too, for that release only', async () => {
    const b = project.baselines[0];
    const ask = async (who: Who, about = { label: b.label, checksum: b.checksum }, name = p.name) => (await repository(who, name).ask!({ about: 'mark', release: about })).answer as AuditSaid;
    expect(await ask('eve')).toEqual({ ...mark, read: expect.any(String), release: { check: null } });
    // One from before the project was governed: the server recorded nothing of it.
    const plain = releasable();
    const before = release(plain, candidateOf(plain), '2.4', 'someone', '2026-05-06T07:08:09Z').project;
    const { id, name } = await s.governed(before);
    await s.usualRights(id);
    expect(await ask('eve', { label: '2.4', checksum: before.baselines[0].checksum }, name)).toMatchObject({ number: expect.any(Number), release: null });
    expect(await ask('eve', { label: '9.1', checksum: 'f'.repeat(64) })).toEqual({ missing: 'The governed project in the database does not hold this release.' });
    const other = await s.governed();
    expect(await ask('eve', undefined, other.name)).toEqual({ missing: expect.stringContaining('no such project for this account') });
  });

  it('gives the whole history to the workbench as the command line tool writes it', async () => {
    signIn();
    const out = join(temporary(), 'a.json');
    await cli('govern', 'history', p.name, '--database', url('eve'), '--out', out);
    expect((await repository('eve').ask!({ about: 'history' })).answer).toBe(readFileSync(out, 'utf8'));
  });

  it('is exported all the same where the number cannot be read, and says why without naming the server', async () => {
    signIn();
    const missing = async (why: string, detail: string | undefined, ...more: string[]) => {
      const r = await exportTo(temporary(), ...more);
      expect([r.code, r.audit]).toEqual([0, { missing: expect.stringContaining(why), ...(detail ? { detail: expect.stringContaining(detail) } : {}) }]);
      expect(said(r.manifest)).toEqual({ missing: r.audit.missing });
      expect(r.manifest).not.toContain('db.example.org');
      expect((await cli('govern', 'verify', r.at, '--database', url('eve')))).toMatchObject({ code: 21, verdict: 'cannot be told', why: expect.stringContaining(why) });
    };
    const other = await s.governed();
    await missing('no such project for this account', undefined, ...from('eve', other.name));
    await missing('does not hold this release', undefined, ...from('manager', other.name));
    vi.spyOn(database, 'connect').mockRejectedValue(new UnreachableError('The server db.example.org did not answer in time.'));
    await missing('could not be reached', 'db.example.org', ...from('eve'));
    vi.spyOn(database, 'connect').mockRejectedValue(new RefusedError('The server at db.example.org does not let "eve" in.'));
    await missing('did not accept the connection', 'db.example.org', ...from('eve'));
    expect((await exportTo(temporary(), ...from('eve'), '--fail-on', 'no-audit')).code).toBe(20);
  });

  it('refuses half a question before anything is written', async () => {
    signIn();
    for (const more of [['--project', p.name], ['--database', url('eve')], ['--database', 'http://x', '--project', p.name]]) expect((await cli('export', copy, '--baseline', '9.1', ...more)).code).toBe(2);
    expect((await cli('export', copy, ...from('eve'))).code).toBe(2);
  });

  it('keeps names that a spreadsheet would run, and is not believed when its rows contradict each other', () => {
    const m = { project: '=1+1, "x"', number: 3, sum: 'a'.repeat(64), read: 'then' };
    expect(said(toCsv(auditRows(m)))).toEqual(m);
    expect(said('# Baseline,x\r\n')).toBeUndefined();
    for (const rows of [[...auditRows(m), ...auditRows(m)], auditRows(m).slice(1), auditRows({ ...m, number: 0 }), auditRows({ ...m, sum: 'x' }), [...auditRows(m), ...auditRows({ missing: 'x' })]]) expect(said(toCsv(rows))).toBeNull();
  });
});

describe('holding the history against a manifest', () => {
  it('matches, also when there are newer events', async () => {
    signIn();
    expect(await look('--database', url('eve'))).toMatchObject({ code: 0, verdict: 'matches', last: { number: mark.number, sum: mark.sum }, database: { newer: 0 }, findings: [] });
    expect(await s.commit(p.id, 'bob', 'c2')).toMatchObject({ ok: true });
    expect(await look('--database', url('eve'))).toMatchObject({ code: 0, verdict: 'matches', database: { newer: 1 } });
  });

  it('cannot tell without a database or without a number, and refuses what it cannot read', async () => {
    signIn();
    expect(await look()).toMatchObject({ code: 21, outcome: 'not assessed', verdict: 'cannot be told' });
    const at = join(temporary(), MANIFEST);
    writeFileSync(at, without(readFileSync(kept, 'utf8')));
    expect(await cli('govern', 'verify', at, '--database', url('eve'))).toMatchObject({ code: 21, verdict: 'cannot be told' });
    writeFileSync(at, readFileSync(kept, 'utf8').replace(/^# Audit read.*\r\n/m, ''));
    expect((await cli('govern', 'verify', at, '--database', url('eve'))).code).toBe(30);
    expect((await look('--control', 'a'.repeat(64))).code).toBe(2);
    vi.spyOn(database, 'connect').mockRejectedValue(new UnreachableError('away'));
    expect(await look('--database', url('eve'))).toMatchObject({ code: 30, error: 'away' });
  });

  it('does not match a number that was changed in the manifest', async () => {
    signIn();
    const at = join(temporary(), MANIFEST);
    writeFileSync(at, readFileSync(kept, 'utf8').replace(mark.sum, 'f'.repeat(64)));
    expect(await cli('govern', 'verify', at, '--database', url('eve'))).toMatchObject({ code: 20, verdict: 'does not match' });
  });

  it('does not match once a record was changed behind the back of the program', async () => {
    signIn();
    await s.server.sql('alter table icd_workbench.baselines disable trigger user');
    const put = (data: string) => s.server.sql(`update icd_workbench.baselines set data = $2 where project_id = $1 and record = '9.1'`, [p.id, data]);
    const [{ was }] = await s.server.sql(`select data::text as was from icd_workbench.baselines where project_id = $1 and record = '9.1'`, [p.id]) as { was: string }[];
    const other = was.replace(/("errors" ?: ?)0/, (_, x: string) => `${x}7`);
    expect(other).not.toBe(was);
    await put(other);
    const r = await look('--database', url('eve'));
    expect([r.code, r.verdict, r.findings]).toEqual([20, 'does not match', ['In the database: baselines 9.1 was changed or removed.']]);
    await put(was);
    expect((await look('--database', url('eve'))).code).toBe(0);
  });

  it('does not match once events were changed and all sums worked out again, or the last ones are gone', async () => {
    signIn();
    await s.server.sql('alter table icd_governed.events disable trigger user');
    await s.server.sql('alter table icd_governed.projects disable trigger user');
    await rewrite((data) => data.replaceAll(s.as('rolf'), s.as('rita')));
    // The database agrees with itself. Only what was kept elsewhere shows it.
    expect((await s.rows('eve', 'select icd_governed.verify($1) as x', [p.id])).map((r) => r.x)).toEqual([]);
    const r = await look('--database', url('eve'));
    expect([r.code, r.verdict, r.findings[0]]).toEqual([20, 'does not match', `Event ${mark.number} in the database is not the one that the manifest names.`]);
    expect((await run(['govern', 'verify', kept, '--database', url('eve')])).stdout).toContain('The history does not match.');
    await s.server.sql('delete from icd_governed.events where project_id = $1 and number >= $2', [p.id, mark.number]);
    expect((await look('--database', url('eve'))).findings[0]).toBe(`The database does not hold event ${mark.number}. Its last event is ${mark.number - 1}.`);
  });

  it('names a newer protection as the reason', async () => {
    signIn();
    await s.server.sql('update icd_governed.meta set format = 99');
    const r = await exportTo(temporary(), ...from('eve'));
    expect([r.code, r.audit.missing]).toEqual([0, expect.stringContaining('newer version')]);
    expect((await repository('eve').ask!({ about: 'mark', release: project.baselines[0] })).answer).toEqual(r.audit);
    expect((await look('--database', url('eve'))).code).toBe(30);
  });
});
