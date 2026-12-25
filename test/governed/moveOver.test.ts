// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../src/cli/run';
import type { Project } from '../../src/model/types';
import { moveOverScript, type MoveOver } from '../../src/storage/postgresMoveOver';
import { setUpTables, type Connection } from '../../src/storage/postgresRepository';
import { SCHEMA, TABLES } from '../../src/storage/postgresTables';
import { EMPTY } from '../../src/storage/repository';
import { approve } from '../../src/webview/lib/approvals';
import { candidateOf } from '../../src/webview/lib/baselines';
import { hasReal, real, type Server } from '../postgresServer';
import { checked, postgresRepository } from '../present';
import { releasable } from '../releaseFixture';
import { setting, type Setting } from './setting';

/** Moving a project over, with the script that the command line tool writes. */

const folder = mkdtempSync(join(tmpdir(), 'govern-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const args = (more: string[] = []) => ['govern', '--project', 'air', '--manager', 'mia', '--approval', 'Systems', '--approval', 'Safety, second', '--reason', 'it flies', ...more];

describe('the command govern', () => {
  it('writes the script and says what to do with it, and connects to nothing', async () => {
    const out = join(folder, 'a.sql');
    const r = await run([...args(), '--out', out]);
    expect([r.code, r.stderr]).toEqual([0, '']);
    const script = readFileSync(out, 'utf8');
    expect(script).toBe(moveOverScript({ project: 'air', manager: 'mia', required: ['Systems', 'Safety, second'], selfApproval: false, reason: 'it flies' }));
    expect(script.trim().endsWith('commit;')).toBe(true);
    expect(r.stdout).toContain('Read the file. Nothing has been changed yet.');
    expect(r.stdout).toContain('Nobody can approve changes they wrote themselves.');
    expect(r.stdout + script).not.toMatch(/tamper/i);
    expect(JSON.parse((await run([...args(['--check', '--self-approval', '--json']), '--out', join(folder, 'b.sql')])).stdout)).toMatchObject({ command: 'govern', project: 'air', manager: 'mia', approvals: ['Systems', 'Safety, second'], selfApproval: true, check: true, files: [{ state: 'written' }] });
    expect(readFileSync(join(folder, 'b.sql'), 'utf8').trim().endsWith('rollback;')).toBe(true);
  });

  it.each<[string, string[], string]>([
    ['a name for the project', ['govern', '--manager', 'm', '--approval', 'A', '--reason', 'r', '--out', 'x'], '--project'], ['a manager', ['govern', '--project', 'p', '--approval', 'A', '--reason', 'r', '--out', 'x'], '--manager'],
    ['a file', args(), '--out'], ['a reason', ['govern', '--project', 'p', '--manager', 'm', '--approval', 'A', '--out', 'x'], '--reason'],
    ['an approval', ['govern', '--project', 'p', '--manager', 'm', '--reason', 'r', '--out', join(folder, 'x')], 'at least one approval'],
    ['approvals by different names', [...args(['--approval', 'SYSTEMS']), '--out', join(folder, 'x')], 'same name'],
    ['names on one line', ['govern', '--project', 'p\ndrop', '--manager', 'm', '--approval', 'A', '--reason', 'r', '--out', join(folder, 'x')], 'cannot be seen'],
  ])('asks for %s', async (_what, argv, says) => {
    const r = await run(argv);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(says);
  });
});

describe.skipIf(!hasReal)('the script that governs a project', () => {
  /** For the names of the accounts only, and for a database that has the protection. */
  let s: Setting;
  let bare: Server | undefined;
  let c: Connection;
  const asked = (more: Partial<MoveOver> = {}): MoveOver => ({ project: 'air', manager: s.as('manager'), required: ['Systems', 'Safety'], selfApproval: false, reason: `it's "ours" \\ $$`, ...more });
  const runIt = async (on: Connection, m: MoveOver) => { try { await on.query(s.own(moveOverScript(m))); return 'done'; } catch (e) { await on.query('rollback'); return (e as Error).message; } };
  /** One statement after the other, as psql sends them. */
  const byStatement = async (on: Connection, m: MoveOver) => {
    let one = '';
    for (const [part] of s.own(moveOverScript(m)).matchAll(/\$(icd_\w+)\$[^]*?\$\1\$|'(?:[^']|'')*'|--.*|[^]/g)) {
      one += part;
      if (part === ';') { await on.query(one); one = ''; }
    }
    return one.trim();
  };
  const store = (on: Server, name: string, p: Project) => checked(postgresRepository(name, { connect: () => on.connect(), user: on.at('').user })).save(p, EMPTY);
  const given = () => approve(releasable(), candidateOf(releasable()), releasable().approvals[0], 'Rita', '2026-01-02T03:04:05.000Z').project;
  const content = async (on: Server) => {
    const all: unknown[] = [await on.sql(`select to_regnamespace('icd_governed') is null as x`), await on.sql(`select name, format from ${SCHEMA}.projects order by name`), await on.sql(`select tablename, tableowner from pg_tables where schemaname = '${SCHEMA}' order by 1`)];
    for (const t of ['project_parts', ...Object.values(TABLES).map((x) => x.table), 'integration_records']) all.push(await on.sql(`select x::text from ${SCHEMA}.${t} x order by 1`));
    return JSON.stringify(all);
  };

  beforeAll(async () => { s = await setting(); }, 60_000);
  afterAll(() => s?.stop());
  afterEach(async () => { if (bare) { c.close(); await bare.stop(); bare = undefined; } });
  const empty = async () => { bare = await real(); c = await bare.connect(); await setUpTables(c); return bare; };

  it('puts the protection into a database that has none, and governs this project alone', async () => {
    const bare = await empty();
    await store(bare, 'air', given());
    await store(bare, 'other', releasable());
    const records = () => bare.sql(`select 'h' as t, record, data::text from ${SCHEMA}.history union all select 'b', record, data::text from ${SCHEMA}.baselines union all select 'a', record, data::text from ${SCHEMA}.approval_records order by 1, 2, 3`);
    const [before, was] = [await content(bare), await records()];
    // Tried first, which leaves nothing behind.
    expect(await runIt(c, asked({ check: true }))).toBe('done');
    expect(await content(bare)).toBe(before);
    expect(await byStatement(c, asked())).toBe('');
    expect(await records()).toEqual(was);
    expect(await bare.sql(`select name, format >= 1000 as governed from ${SCHEMA}.projects order by name`)).toEqual([{ name: 'air', governed: true }, { name: 'other', governed: false }]);
    const [e] = await bare.sql(`select data from icd_governed.events where action = 'governed'`);
    expect(e.data).toMatchObject({ reason: `it's "ours" \\ $$`, manager: s.as('manager'), required: ['Systems', 'Safety'], selfApproval: false });
    expect(await runIt(c, asked())).toContain('is governed already. Nothing was changed.');
    // The next one finds the protection there.
    expect(await runIt(c, asked({ project: 'other' }))).toBe('done');
  }, 60_000);

  it.each<[string, Partial<MoveOver> | (() => Partial<MoveOver>), string]>([
    ['no such project', { project: `a'; drop schema icd_workbench cascade; --` }, 'There is no project'],
    ['no such account', { manager: 'nobody_here' }, 'There is no account "nobody_here" that can sign in'],
    ['a manager above the rules', () => ({ manager: s.server.at('').user }), 'cannot be the project manager'],
    ['approvals that are none', { required: ['A', ' a'] }, 'Name at least one approval'],
  ])('changes nothing with %s', async (_what, more, says) => {
    const bare = await empty();
    await store(bare, 'air', releasable());
    const before = await content(bare);
    expect(await runIt(c, asked(typeof more === 'function' ? more() : more))).toContain(says);
    expect(await content(bare)).toBe(before);
  }, 60_000);

  it('changes nothing when a record cannot be read, or in a database without the tables', async () => {
    const bare = await empty();
    await store(bare, 'air', releasable());
    await bare.sql(`insert into ${SCHEMA}.history (project_id, record, position, data) select id, 'odd', 99, '{"rev":"r0","message":"x","format":1e400}' from ${SCHEMA}.projects`);
    const before = await content(bare);
    expect(await runIt(c, asked())).toContain('could not read the row "odd" of the table history');
    expect(await content(bare)).toBe(before);
    await bare.sql(`drop schema ${SCHEMA} cascade`);
    expect(await runIt(c, asked())).toContain('has no tables for ICD Workbench');
  }, 60_000);

  it('stops at a protection that somebody changed', async () => {
    const { name } = await s.project(releasable());
    const admin = await s.server.connect();
    try {
      await admin.query('alter table icd_governed.rights drop constraint rights_what_check');
      expect(await runIt(admin, asked({ project: name }))).toContain('is not as it was set up');
      await admin.query('select icd_governed.protect()');
      expect(await runIt(admin, asked({ project: name }))).toBe('done');
    } finally { admin.close(); }
  });

  it('shows the project manager the earlier approvals as not verified, and none of them counts', async () => {
    const { name } = await s.project(given());
    const admin = await s.server.connect();
    try { expect(await runIt(admin, asked({ project: name, required: [releasable().approvals[0]] }))).toBe('done'); } finally { admin.close(); }
    const open = checked(postgresRepository(name, { connect: async () => ({ query: (q, v) => s.at.manager.query(q, v), close: () => {}, lost: false }), user: s.as('manager') }));
    const { governed, project } = (await open.load())!;
    expect(project.approvalRecords).toEqual([]);
    expect(governed).toMatchObject({ account: s.as('manager'), rights: [{ right: 'manage', role: '' }], commits: 0, releases: 0, approvals: [{ name: 'Rita', verified: false, counts: false }] });
  });
});
