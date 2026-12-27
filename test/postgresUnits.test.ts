// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Project } from '../src/core/model/types';
import { NEW_VARIABLES, setUpTables } from '../src/storage/postgresRepository';
import { SCHEMA, STEPS } from '../src/storage/postgresTables';
import { EMPTY } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import { servers, type Server } from './postgresServer';
import { checked, postgresRepository } from './present';

/** Units of flight software variables in a database: the project gets a format of its own, and the tables stay. */
const ROOT = resolve(__dirname, '..');
const RELEASED = '401a9139'; // 0.0.27
const history = (() => { try { execFileSync('git', ['cat-file', '-e', `${RELEASED}^{commit}`], { cwd: ROOT, stdio: 'ignore' }); return true; } catch { return false; } })();

describe.each(servers)('a unit in a database, on %s', (_name, start) => {
  let server: Server;
  const base = sampleProject();
  const open = (name: string) => checked(postgresRepository(name, { connect: () => server.connect(), user: 'me' }));
  const withUnit = (p: Project): Project => ({ ...p, mappings: p.mappings.map((m, i) => (i ? m : { ...m, unit: 'm/s' })) });
  const formatOf = async (name: string) => (await server.sql(`select format from ${SCHEMA}.projects where name = $1`, [name]))[0].format;
  const tables = async () => [await server.sql(`select format from ${SCHEMA}.meta`), await server.sql('select table_name, column_name, data_type from information_schema.columns where table_schema = $1 order by 1, 2', [SCHEMA])];

  beforeAll(async () => { server = await start(); const c = await server.connect(); await setUpTables(c); c.close(); }, 60_000);
  afterAll(async () => { await server?.stop(); });

  it('asks before the first one, stores the project as format 5 and changes no table', async () => {
    const before = await tables();
    await open('p').save(base, EMPTY);
    await open('other').save(base, EMPTY);
    const got = (await open('p').load())!;
    expect(await open('p').conversion!({ ...got.project, nextRelease: 'X' })).toBeUndefined();
    const next = withUnit(got.project);
    expect(await open('p').conversion!(next)).toBe(NEW_VARIABLES);
    // To ask writes nothing.
    expect([await formatOf('p'), (await open('p').load())!.revision]).toEqual([4, got.revision]);
    const revision = await open('p').save(next, got.revision);
    expect([await formatOf('p'), await formatOf('other')]).toEqual([5, 4]);
    const back = (await open('p').load())!;
    expect(back.project.mappings).toEqual(next.mappings);
    expect(await open('p').conversion!(back.project)).toBeUndefined();
    expect(await tables()).toEqual(before);
    // Taken out again, it does not go back: commits and releases may hold one.
    await open('p').save(got.project, revision);
    expect(await formatOf('p')).toBe(5);
    // A project that is not there yet is nobody's to shut out of.
    expect(await open('new').conversion!(next)).toBeUndefined();
  });

  it('finds one that only a release or the committed design holds', async () => {
    const unit = withUnit(base);
    await open('committed').save({ ...base, committed: { ...base.committed!, mappings: unit.mappings } }, EMPTY);
    expect(await formatOf('committed')).toBe(5);
    await open('plain').save(base, EMPTY);
    expect(await formatOf('plain')).toBe(4);
  });

  it.skipIf(!history)('version 0.0.27 refuses that project and leaves it, and opens the others', async () => {
    const work = mkdtempSync(join(tmpdir(), 'icd-old-db-'));
    try {
      const dir = join(work, 'v');
      mkdirSync(dir);
      writeFileSync(join(work, 'v.tar'), execFileSync('git', ['archive', RELEASED, 'src', 'package.json'], { cwd: ROOT, maxBuffer: 1e9 }));
      execFileSync('tar', ['-xf', join(work, 'v.tar'), '-C', dir]);
      const { build } = await import('esbuild');
      await build({ entryPoints: [join(dir, 'src/storage/postgresRepository.ts')], outfile: join(work, 'old.cjs'), bundle: true, platform: 'node', format: 'cjs', nodePaths: [join(ROOT, 'node_modules')], logLevel: 'error', logOverride: { 'import-is-undefined': 'silent' } });
      const { PostgresRepository } = createRequire(__filename)(join(work, 'old.cjs')) as { PostgresRepository: new (name: string, o: object) => { load(): Promise<{ project: object; revision: string }>; save(p: object, base: string): Promise<string> } };
      const old = (name: string) => new PostgresRepository(name, { connect: () => server.connect(), user: 'old' });
      // The tables of that version. Those of today shut it out of the whole database anyway.
      await server.sql(`drop schema ${SCHEMA} cascade`);
      const c = await server.connect();
      for (const step of STEPS.slice(0, 3)) await c.query(step);
      c.close();
      await open('other').save(base, EMPTY);
      await open('shut').save(base, EMPTY);
      const seen = await old('shut').load();
      const got = (await open('shut').load())!;
      const revision = await open('shut').save(withUnit(got.project), got.revision);
      await expect(old('shut').load()).rejects.toThrow(/format 5.*newer version/);
      // It had the project open before.
      await expect(old('shut').save(seen.project, seen.revision)).rejects.toThrow(/format 5.*newer version/);
      const still = (await open('shut').load())!;
      expect([still.revision, still.project.mappings[0].unit]).toEqual([revision, 'm/s']);
      expect((await old('other').load()).project).toBeTruthy();
    } finally { rmSync(work, { recursive: true, force: true }); }
  }, 60_000);
});
