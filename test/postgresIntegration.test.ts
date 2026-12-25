// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionHost } from '../src/extension/session';
import type { Project } from '../src/model/types';
import type { ToWebview } from '../src/storage/messages';
import { copyProject } from '../src/storage/copyProject';
import { NEW_TABLE, setUpTables, tablesReady, type Connection } from '../src/storage/postgresRepository';
import { SCHEMA, STEPS } from '../src/storage/postgresTables';
import { ConflictError, EMPTY } from '../src/storage/repository';
import { integrationChecksum } from '../src/webview/lib/bindings/data';
import { addBinding, addTarget, changeBinding } from '../src/webview/lib/bindings/edit';
import { pendingChanges } from '../src/webview/lib/changes';
import { mergeProjects } from '../src/webview/lib/commits';
import { conflictId } from '../src/webview/lib/diff';
import { sampleProject } from '../src/webview/model/sample';
import { lru, made, seeded, withIntegration } from './integrationFixture';
import { hasReal, real, servers, type Server } from './postgresServer';
import { checked, jsonRepository, postgresRepository } from './present';

/** Targets, signal bindings and configurations in a database: step 5 of docs/design/signal-bindings.md. */
describe.each(servers)('integration data in a database, on %s', (_name, start) => {
  let server: Server;
  let c: Connection;
  let made_ = 0;
  const base = sampleProject();
  const full = withIntegration(base);
  const open = (name: string, wrap: (c: Connection) => Connection = (x) => x) => checked(postgresRepository(name, { connect: async () => wrap(await server.connect()), user: 'me', pollMs: 10 }));
  const fresh = () => `p${++made_}`;
  const records = (name: string) => server.sql(`select r.kind, r.id, r.data::text as data, r.xmin::text as written from ${SCHEMA}.integration_records r join ${SCHEMA}.projects p on p.id = r.project_id where p.name = $1 order by r.kind, r.id`, [name]);
  const format = async () => (await server.sql(`select format from ${SCHEMA}.meta`))[0].format;
  const binding = (p: Project, path: string) => p.signalBindings!.find((b) => b.path === path)!;
  const renamed = (p: Project, path: string, to: string) => made(changeBinding(p, binding(p, path).id, { path: to })).project;
  const failure = (work: Promise<unknown>): Promise<any> => work.then(() => expect.fail('It was not refused.'), (e) => e);
  /** The tables as version 0.0.27 makes them. */
  const form3 = async () => {
    await c.query(`drop schema if exists ${SCHEMA} cascade`);
    for (const step of STEPS.slice(0, 3)) await c.query(step);
  };

  beforeAll(async () => { server = await start(); c = await server.connect(); await setUpTables(c); }, 60_000);
  afterAll(async () => { c?.close(); await server?.stop(); });

  it('comes back as it went in, a row for each record, and writes only what changed', async () => {
    const name = fresh();
    const first = await open(name).save(full, EMPTY);
    const back = (await open(name).load())!;
    expect(back.revision).toBe(first);
    expect(integrationChecksum(back.project)).toBe(integrationChecksum(full));
    expect(back.unknown).toBeUndefined();
    const was = await records(name);
    expect(was.map((r) => r.kind)).toEqual(['configuration', 'format', 'signalBinding', 'signalBinding', 'signalBinding', 'signalBinding', 'target', 'target', 'target']);
    expect(await server.sql(`select name from ${SCHEMA}.project_parts where name in ('targets', 'signalBindings', 'configurations', 'integrationNewer')`)).toEqual([]);
    // Saved again, no row is touched and the revision stays.
    expect(await open(name).save(back.project, first)).toBe(first);
    await open(name).save(renamed(back.project, 'CAS_IN', 'CAS_NEW'), first);
    const now = await records(name);
    expect(now.filter((r, i) => r.written !== was[i].written).map((r) => r.id)).toEqual([binding(full, 'CAS_IN').id]);
    // All removed: the project reads as one that never had any.
    const { project, revision } = (await open(name).load())!;
    const { targets: _t, signalBindings: _b, configurations: _c, ...bare } = project;
    const after = await open(name).save(bare, revision);
    expect((await records(name)).map((r) => r.kind)).toEqual(['format']);
    expect((await open(name).load())!).toMatchObject({ revision: after });
    expect((await open(name).load())!.project.signalBindings).toBeUndefined();
  });

  it('lets two people change different bindings, and names the one that both changed', async () => {
    const name = fresh();
    const first = await open(name).save(full, EMPTY);
    const start_ = (await open(name).load())!.project;
    await open(name).save(renamed(start_, 'CAS_IN', 'THEIRS'), first);
    const mine = renamed(start_, 'ADAHRS_L_CAS', 'MINE');
    const e = await failure(open(name).save(mine, first));
    expect(e).toBeInstanceOf(ConflictError);
    const merged = mergeProjects(start_, mine, e.stored.project);
    expect(merged.conflicts).toEqual([]);
    await open(name).save(merged.merged, e.stored.revision);
    const both = (await open(name).load())!.project;
    expect(both.signalBindings!.map((b) => b.path)).toEqual(expect.arrayContaining(['MINE', 'THEIRS']));

    const second = (await open(name).load())!;
    await open(name).save(renamed(second.project, 'MINE', 'ONE'), second.revision);
    const other = renamed(second.project, 'MINE', 'TWO');
    const clash = await failure(open(name).save(other, second.revision));
    expect(mergeProjects(second.project, other, clash.stored.project).conflicts.map(conflictId)).toEqual([`signalBindings/${binding(full, 'ADAHRS_L_CAS').id}/path`]);
  });

  it('notices a binding that was changed with SQL', async () => {
    const name = fresh();
    const r = open(name);
    await r.save(full, EMPTY);
    const seen: (string | undefined)[] = [];
    const watch = r.watch!((s) => seen.push(s.project.signalBindings?.map((b) => b.path).join()), () => {});
    try {
      await new Promise((done) => setTimeout(done, 100));
      await server.sql(`update ${SCHEMA}.integration_records set data = replace(data::text, 'CAS_IN', 'BY_HAND')::json where id = $1`, [binding(full, 'CAS_IN').id]);
      await vi.waitFor(() => expect(seen.join()).toContain('BY_HAND'), 5000);
    } finally { watch.dispose(); }
  });

  it('keeps it out of commits, baselines and checksums', async () => {
    const name = fresh();
    await open(name).save(full, EMPTY);
    const back = (await open(name).load())!.project;
    expect(pendingChanges(back)).toEqual(pendingChanges(base));
    const kept = await server.sql(`select data::text as data from ${SCHEMA}.history union all select data::text from ${SCHEMA}.baselines union all select value::text from ${SCHEMA}.project_parts`);
    expect(kept.map((r) => r.data).join()).not.toMatch(/ADAHRS_L_CAS|ICD-TGT-|ICD-BND-/);
  });

  it('copies from a folder to a database and back to the same files', async () => {
    const dirs = [0, 1].map(() => mkdtempSync(join(tmpdir(), 'icd-copy-')));
    try {
      const folder = (i: number) => checked(jsonRepository(dirs[i]));
      const name = fresh();
      await folder(0).save(full, EMPTY);
      await copyProject(folder(0), open(name));
      await copyProject(open(name), folder(1));
      const { readFolder } = await import('./folder');
      expect(readFolder(dirs[1])).toEqual(readFolder(dirs[0]));
    } finally { dirs.forEach((d) => rmSync(d, { recursive: true, force: true })); }
  });

  it('leaves rows of a newer format as they are, opens the design, and refuses to write them from nothing', async () => {
    const name = fresh();
    const marked = { ...full, lastChanged: { [`signalBindings/${binding(full, 'CAS_IN').id}`]: { by: 'Ann', at: '2026-01-15T09:30:00.000Z' } } };
    await open(name).save(marked, EMPTY);
    await server.sql(`update ${SCHEMA}.integration_records set data = '{"format":2}' where kind = 'format'`);
    await server.sql(`insert into ${SCHEMA}.integration_records select id, 'somethingNew', 'x', '{}' from ${SCHEMA}.projects where name = $1`, [name]);
    const before = await records(name);
    const { project, revision } = (await open(name).load())!;
    expect(project.integrationNewer).toBe(2);
    expect(project.signalBindings).toBeUndefined();
    const next = await open(name).save({ ...project, baselineLabel: 'edited' }, revision);
    expect((await open(name).load())!.revision).toBe(next);
    expect(await records(name)).toEqual(before);
    expect(await server.sql(`select record from ${SCHEMA}.last_changed where record like 'signalBindings/%'`)).toHaveLength(1);
    await expect(open(fresh()).save(project, EMPTY)).rejects.toThrow(/newer version.*cannot be written again/);
    await expect(copyProject(open(name), open(fresh()))).rejects.toThrow(/Nothing was copied/);
  });

  it('refuses two records with one ID, and text that a database cannot hold', async () => {
    const twice = { ...full, signalBindings: [...full.signalBindings!, full.signalBindings![0]] };
    await expect(postgresRepository(fresh(), { connect: () => server.connect(), user: 'me' }).save(twice, EMPTY)).rejects.toThrow(/Two signal bindings have the ID/);
    await expect(open(fresh()).save(renamed(full, 'CAS_IN', 'a\u0000b'), EMPTY)).rejects.toThrow(/signalBinding ICD-BND-\d+ holds a character/);
  });

  it('opens and saves tables of form 3 as they are, until there is such data to store', async () => {
    await form3();
    const r = open('old');
    const first = await r.save(base, EMPTY);
    expect((await open('old').load())!.revision).toBe(first);
    expect(await r.conversion!(base)).toBeUndefined();
    const second = await r.save({ ...base, baselineLabel: 'edited' }, first);
    expect(await format()).toBe(3);
    expect(await tablesReady(c)).toBe(false);
    await c.query(`grant select, insert, update, delete on ${SCHEMA}.messages to public`);
    expect(await r.conversion!(full)).toBe(NEW_TABLE);
    expect(await format()).toBe(3);
    // Overtaken, or broken off, the save leaves the tables as they are.
    expect(await failure(open('old').save(full, first))).toBeInstanceOf(ConflictError);
    const broken = open('old', (x) => ({ close: x.close, get lost() { return x.lost; }, query: async (sql, values) => { if (sql.startsWith(`insert into ${SCHEMA}.integration_records`)) throw new Error('disk full'); return x.query(sql, values); } }));
    await expect(broken.save({ ...full, baselineLabel: 'edited' }, second)).rejects.toThrow('disk full');
    expect(await format()).toBe(3);
    await r.save({ ...full, baselineLabel: 'edited' }, second);
    expect(await format()).toBe(4);
    expect(await r.conversion!(full)).toBeUndefined();
    expect(await server.sql(`select has_table_privilege('public', '${SCHEMA}.integration_records', 'delete') as deletes`)).toEqual([{ deletes: true }]);
    expect(integrationChecksum((await open('old').load())!.project)).toBe(integrationChecksum(full));
  });

  it('asks before the save that changes the tables, and writes nothing without a yes', async () => {
    await form3();
    await open('old').save(base, EMPTY);
    let answer: string | undefined;
    const asked: string[] = [];
    const posts: ToWebview[] = [];
    const host = new SessionHost(() => open('old'), { post: (m) => posts.push(m), ask: async (_m, detail) => { asked.push(detail); return answer; }, error: () => {}, show: () => {}, reopen: () => {} }, { known: 'Zoe', need: async () => 'Zoe' });
    try {
      await host.start(server.at('old'));
      const shown = posts.find((m): m is Extract<ToWebview, { type: 'project' }> => m.type === 'project')!;
      const save = () => host.receive({ type: 'save', session: shown.session, version: 1, base: shown.revision, project: { ...shown.project!, targets: full.targets } });
      await save();
      expect(asked).toEqual([expect.stringContaining(NEW_TABLE)]);
      expect(posts.at(-1)).toMatchObject({ type: 'saveFailed', message: expect.stringContaining('Nothing was written') });
      expect(await format()).toBe(3);
      answer = 'Convert and save';
      await save();
      expect(posts.some((m) => m.type === 'saved')).toBe(true);
      expect(await format()).toBe(4);
    } finally { await host.start(undefined); }
  });

  it('tells an account that may not make the table whom to ask, and writes nothing', async () => {
    await form3();
    const first = await open('old').save(base, EMPTY);
    await c.query(`drop role if exists icd_editor_${made_}; create role icd_editor_${made_}`);
    const role = `icd_editor_${made_}`;
    await c.query(`grant usage on schema ${SCHEMA} to ${role}; grant select, insert, update, delete on all tables in schema ${SCHEMA} to ${role}; revoke insert, update, delete on ${SCHEMA}.meta from ${role}`);
    // As that account on a connection of its own. The embedded engine has one session, which gets its role back at the end.
    const editor = open('old', (x) => ({ close: x.close, get lost() { return x.lost; }, query: async (sql, values) => { if (sql.startsWith('begin')) await x.query(`set role ${role}`); try { return await x.query(sql, values); } finally { if (sql === 'commit' || sql === 'rollback') await x.query('reset role'); } } }));
    await expect(editor.save(full, first)).rejects.toThrow(/may not make it.*Update the tables/);
    await c.query('reset role');
    expect(await format()).toBe(3);
    expect((await open('old').load())!.revision).toBe(first);
  });
});

/** Two transactions at one time, which the embedded engine cannot show. */
describe.skipIf(!hasReal)('a database of form 3 that two people save to at the same moment', () => {
  const ROUNDS = 10;
  let server: Server;
  let c: Connection;
  const base = sampleProject();
  const open = (name: string) => checked(postgresRepository(name, { connect: () => server.connect(), user: 'me' }));
  /** A target of one's own, and a first binding in it. */
  const bound = (p: Project, key: string, start: number) => {
    const n = seeded(start);
    const target = made(addTarget(p, { key, name: key, kind: 'software', names: 'target' }, n));
    return made(addBinding(target.project, { target: target.id, device: lru(p, 0), signalId: p.signals[0].id, path: `${key}_CAS` }, n)).project;
  };
  const form3 = async () => {
    await c.query(`drop schema if exists ${SCHEMA} cascade`);
    for (const step of STEPS.slice(0, 3)) await c.query(step);
  };
  const upgradedOnce = async () => {
    expect(await server.sql(`select format from ${SCHEMA}.meta`)).toEqual([{ format: 4 }]);
    expect(await server.sql(`select count(*)::int as tables from pg_tables where schemaname = '${SCHEMA}' and tablename = 'integration_records'`)).toEqual([{ tables: 1 }]);
  };
  /** Saves both at once, each on the version it loaded. Whoever is turned away combines and saves again, as the workbench does. Gives how many were. */
  const race = async (saves: { name: string; change: (p: Project) => Project }[]) => {
    const ready = await Promise.all(saves.map(async ({ name, change }) => {
      const r = open(name);
      const stored = (await r.load())!;
      return { r, stored, mine: change(stored.project) };
    }));
    const results = await Promise.allSettled(ready.map((x) => x.r.save(x.mine, x.stored.revision)));
    let turned = 0;
    for (const [i, result] of results.entries()) {
      if (result.status === 'fulfilled') continue;
      expect(result.reason).toBeInstanceOf(ConflictError);
      turned += 1;
      const { stored: theirs } = result.reason as ConflictError<Project>;
      const merged = mergeProjects(ready[i].stored.project, ready[i].mine, theirs!.project);
      expect(merged.conflicts).toEqual([]);
      await ready[i].r.save(merged.merged, theirs!.revision);
    }
    return turned;
  };
  const paths = async (name: string) => (await open(name).load())!.project.signalBindings?.map((b) => b.path).sort();

  beforeAll(async () => { server = await real(); c = await server.connect(); }, 60_000);
  afterAll(async () => { c?.close(); await server?.stop(); });

  it('keeps both first bindings, and makes the table once', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      await form3();
      await open('p').save(base, EMPTY);
      const turned = await race([{ name: 'p', change: (p) => bound(p, 'ann', 100) }, { name: 'p', change: (p) => bound(p, 'ben', 5000) }]);
      expect(turned, `round ${round}`).toBeLessThanOrEqual(1);
      expect(await paths('p'), `round ${round}`).toEqual(['ann_CAS', 'ben_CAS']);
      await upgradedOnce();
    }
  }, 120_000);

  it('loses neither an ordinary edit nor the save that makes the table beside it, in one project and in two', async () => {
    for (let round = 0; round < ROUNDS * 2; round++) {
      await form3();
      const other = round % 2 ? 'q' : 'p';
      await open('p').save(base, EMPTY);
      if (other === 'q') await open('q').save(base, EMPTY);
      const saves = [{ name: 'p', change: (p: Project) => bound(p, 'ann', 100) }, { name: other, change: (p: Project) => ({ ...p, baselineLabel: 'edited' }) }];
      // Each of the two is asked first in turn.
      const turned = await race(round % 4 < 2 ? saves : [...saves].reverse());
      expect(turned, `round ${round}`).toBeLessThanOrEqual(other === 'q' ? 0 : 1);
      expect(await paths('p'), `round ${round}`).toEqual(['ann_CAS']);
      expect((await open(other).load())!.project.baselineLabel, `round ${round}`).toBe('edited');
      await upgradedOnce();
    }
  }, 240_000);
});
