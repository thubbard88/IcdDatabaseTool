// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checked } from '../src/storage/checked';
import { copyProject } from '../src/storage/copyProject';
import { JsonRepository, replaceFile } from '../src/storage/jsonRepository';
import { stored } from '../src/storage/names';
import { connect } from '../src/storage/postgresDriver';
import { PostgresRepository, setUpTables } from '../src/storage/postgresRepository';
import { EMPTY } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { hasReal, real, type Server } from './postgresServer';

/** The steps of docs/operations.md, with the commands taken from the page. */

const page = readFileSync(join(__dirname, '../docs/operations.md'), 'utf8').replaceAll('\r\n', '\n');
const [backUpFolder, backUpDatabase, restoreFolder, restoreBeside, restoreDatabase, ...more] = [...page.matchAll(/```sh\n([^]*?)```/g)].map((m) => m[1].trim().split('\n'));
const sample = stored(sampleProject());
const labelled = (baselineLabel: string): Project => ({ ...sample, baselineLabel });

it('every command on the page is run here', () => {
  expect(more).toEqual([]);
  expect([backUpFolder, backUpDatabase, restoreFolder, restoreBeside, restoreDatabase].map((x) => x.length)).toEqual([2, 1, 1, 2, 1]);
});

describe('a folder', () => {
  let dir: string;
  let at: string;
  const git = (line: string) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...[...line.replace(/^git /, '').matchAll(/(?:[^\s"]|"[^"]*")+/g)].map(([x]) => x.replaceAll('"', ''))], { cwd: at, stdio: 'pipe' });
  const repo = () => checked(new JsonRepository(at));
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'icd-operations-'));
    at = join(dir, 'icd');
    mkdirSync(at);
    cpSync(join(__dirname, 'fixtures/released/0.0.18'), at, { recursive: true });
    writeFileSync(join(at, '.gitignore'), '.icd-*\n');
    git('git init --quiet');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10 }));
  /** Git for Windows is mostly set to give out files with Windows line ends. */
  const backUp = (lineEnds: boolean) => { git(`git config core.autocrlf ${lineEnds}`); backUpFolder.forEach(git); };
  /** A first save, which is also the upgrade, that stops for good after some files. */
  const interrupted = async () => {
    let n = 0;
    const r = checked(new JsonRepository(at, { replace: async (file, text) => { if (++n > 3) throw new Error('gone'); await replaceFile(file, text); } }));
    const { project, revision } = (await r.load())!;
    await expect(r.save({ ...project, baselineLabel: 'upgraded' }, revision)).rejects.toThrow('gone');
    expect(existsSync(join(at, '.icd-journal.json'))).toBe(true);
  };

  it.each([['as they were', false], ['as on Windows', true]])('is as before the upgrade once it is restored, with line ends %s, and can be upgraded again', async (_how, lineEnds) => {
    backUp(lineEnds);
    const before = (await repo().load())!;
    await repo().save({ ...before.project, baselineLabel: 'upgraded' }, before.revision);
    writeFileSync(join(at, 'signals.json'), 'damaged');
    await expect(repo().load()).rejects.toThrow('signals.json is not valid JSON');
    restoreFolder.forEach(git);
    const again = (await repo().load())!;
    expect(again.project).toEqual(before.project);
    expect(readFileSync(join(at, 'signals.json'), 'utf8').includes('\r\n')).toBe(lineEnds);
    await repo().save({ ...again.project, baselineLabel: 'upgraded' }, again.revision);
    expect((await repo().load())!.project.baselineLabel).toBe('upgraded');
  });

  it('is restored after an interrupted save, whose record has to be moved away', async () => {
    backUp(false);
    const before = (await repo().load())!;
    // As the record of a save that got no further than being written.
    await interrupted();
    copyFileSync(join(at, '.icd-journal.json'), join(dir, 'record'));
    const { direction: _direction, ...record } = JSON.parse(readFileSync(join(dir, 'record'), 'utf8')) as Record<string, unknown>;
    restoreFolder.forEach(git);
    writeFileSync(join(at, '.icd-journal.json'), JSON.stringify({ ...record, direction: 'forward' }));
    expect((await repo().load())!.project.baselineLabel).toBe('upgraded');

    restoreFolder.forEach(git);
    writeFileSync(join(at, '.icd-journal.json'), JSON.stringify({ ...record, direction: 'forward' }));
    renameSync(join(at, '.icd-journal.json'), join(dir, 'moved'));
    expect(await repo().load()).toEqual(before);
  });
});

/** The tools of PostgreSQL have to be as new as the server, so they are used from its own container. */
const container = process.env.ICD_TEST_PG_CONTAINER;
describe.skipIf(!hasReal || (!container && !process.env.CI))('a database', () => {
  let server: Server;
  let name: string;
  const repo = (project: string, database = name) => checked(new PostgresRepository(project, { user: 'me', connect: () => connect({ ...server.at(project), database }, server.password, { encryption: 'auto' }) }));
  /** A command of the page, for the database of this test. */
  const tool = (line: string, user?: [string, string]) => execFileSync('docker', ['exec', '-e', `PGPASSWORD=${user?.[1] ?? server.password}`, container!, 'sh', '-c',
    line.replaceAll('icd_restored', `${name}_restored`).replaceAll('icd.dump', `/tmp/${name}.dump`).replace(/ icd$/, ` ${name}`).replaceAll('db.example.com', 'localhost').replaceAll('--username=postgres', `--username=${user?.[0] ?? server.at('').user}`)], { stdio: 'pipe', encoding: 'utf8' });
  const refused = (line: string, user?: [string, string]) => { try { tool(line, user); } catch (e) { return String((e as { stderr: string }).stderr); } throw new Error(`${line} worked`); };

  beforeAll(async () => {
    server = await real();
    name = server.at('').database;
    const c = await server.connect();
    await setUpTables(c);
    c.close();
  }, 60_000);
  afterAll(async () => { await server?.sql(`drop database if exists ${name}_restored with (force)`); await server?.stop(); });

  it('is backed up while in use, and one project is brought back beside the others', async () => {
    const rev = await repo('A').save(labelled('A before'), EMPTY);
    await repo('B').save(labelled('B before'), EMPTY);
    backUpDatabase.forEach((x) => tool(x));
    await repo('A').save(labelled('A spoiled'), rev);

    restoreBeside.forEach((x) => tool(x));
    expect((await repo('A', `${name}_restored`).load())!.project).toEqual(labelled('A before'));
    await copyProject(repo('A', `${name}_restored`), repo('A restored'));
    expect((await repo('A restored').load())!.project).toEqual(labelled('A before'));
    expect((await repo('A').load())!.project.baselineLabel).toBe('A spoiled');
    await expect(copyProject(repo('A', `${name}_restored`), repo('A'))).rejects.toThrow('There is a project already');
  }, 60_000);

  it('cannot be backed up with the rights of someone who edits', async () => {
    const who = `dump_${Date.now()}`;
    await server.sql(`create role ${who} login password 'pw'; grant usage on schema icd_workbench to ${who}; grant select, insert, update, delete on all tables in schema icd_workbench to ${who}`);
    try { expect(refused(backUpDatabase[0], [who, 'pw'])).toMatch(/permission denied/); } finally { await server.sql(`drop owned by ${who}; drop role ${who}`); }
  }, 60_000);
});

describe.skipIf(!hasReal || (!container && !process.env.CI))('a whole database', () => {
  it('is replaced by the backup, but not while someone is connected', async () => {
    // Its own, as the connection that a test server keeps would stand in the way.
    const server = await real();
    const admin = await connect({ ...server.at(''), database: 'postgres' }, server.password, { encryption: 'auto' });
    const name = `${server.at('').database}_whole`;
    const run = (line: string) => execFileSync('docker', ['exec', '-e', `PGPASSWORD=${server.password}`, container!, 'sh', '-c', line.replaceAll('icd.dump', `/tmp/${name}.dump`).replace(/ icd$/, ` ${name}`).replaceAll('db.example.com', 'localhost')], { stdio: 'pipe', encoding: 'utf8' });
    const open = () => connect({ ...server.at(''), database: name }, server.password, { encryption: 'auto' });
    const repo = () => checked(new PostgresRepository('A', { user: 'me', connect: open }));
    try {
      await admin.query(`create database ${name} encoding 'UTF8' template template0`);
      const c = await open();
      await setUpTables(c);
      const rev = await repo().save(labelled('before'), EMPTY);
      backUpDatabase.forEach(run);
      await repo().save(labelled('spoiled'), rev);
      expect(() => restoreDatabase.forEach(run)).toThrow(/being accessed by other users/);
      expect((await repo().load())!.project.baselineLabel).toBe('spoiled');
      c.close();
      // The server needs a moment to notice.
      for (let i = 0; i < 50 && (await admin.query('select 1 from pg_stat_activity where datname = $1', [name])).rows.length; i++) await new Promise((r) => setTimeout(r, 100));
      restoreDatabase.forEach(run);
      expect((await repo().load())!.project).toEqual(labelled('before'));
    } finally {
      await admin.query(`drop database if exists ${name} with (force)`);
      admin.close();
      await server.stop();
    }
  }, 60_000);
});
