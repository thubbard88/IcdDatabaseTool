// @vitest-environment node
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checked } from '../src/storage/checked';
import { copyProject } from '../src/storage/copyProject';
import { FORMAT } from '../src/storage/jsonFiles';
import { JsonRepository, replaceFile, type RepositoryOptions } from '../src/storage/jsonRepository';
import { named, stored } from '../src/storage/names';
import { PostgresRepository, setUpTables } from '../src/storage/postgresRepository';
import { exportProblem } from '../src/webview/lib/baselines';
import { pendingChanges } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { historyProblems } from '../src/webview/lib/commits';
import type { Project } from '../src/webview/model/types';
import { embedded, type Server } from './postgresServer';

/**
 * Folders as versions that were handed out wrote them, made with the code of then by scripts/oldVersions.mjs. From 0.0.15
 * on they hold two commits and the release T1 of that version, and an edit that is not committed.
 */
const RELEASED = join(__dirname, 'fixtures/released');
const VERSIONS = readdirSync(RELEASED).sort();

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-released-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const content = () => Object.fromEntries(readdirSync(dir).sort().map((n) => [n, readFileSync(join(dir, n), 'utf8')]));
const repo = (options: RepositoryOptions = {}) => checked(new JsonRepository(dir, options));
const restore = (v: string) => { rmSync(dir, { recursive: true, force: true }); cpSync(join(RELEASED, v), dir, { recursive: true }); };
/** An edit as the screens make it. */
const edit = (p: Project): Project => stored({ ...named(p), signals: named(p).signals.map((s, i) => (i === 2 ? { ...s, description: 'After the upgrade.' } : s)) });
/** What a person would miss if it were lost. */
const kept = (p: Project) => {
  const v = named(p);
  return {
    methods: v.samplingMethods?.map((m) => [m.id, m.label, m.delay, m.error]),
    signals: v.signals.map((s) => [s.id, s.name]), roles: v.roles, devices: v.devices.map((d) => d.id), buses: v.buses.map((b) => b.name),
    commits: v.history.map((c) => [c.rev, c.message, c.author, c.date]), baselines: v.baselines.map((b) => [b.label, b.state, b.checksum, b.actor]),
    findings: runChecks(v).findings.map((f) => [f.item, f.level, f.text]), problems: historyProblems(v),
  };
};

it('there is a folder of every version that wrote something else than the one before', () => expect(VERSIONS).toEqual(['0.0.10', '0.0.12', '0.0.15', '0.0.16', '0.0.18', '0.0.20', '0.0.22']));

describe.each(VERSIONS)('a folder of version %s', (version) => {
  const commits = ['0.0.10', '0.0.12'].includes(version) ? 0 : 2;

  it('opens with its commits, its release and the edit that was not committed, and is not written', async () => {
    restore(version);
    const before = content();
    const { project, warning } = (await repo().load())!;
    expect(content()).toEqual(before);
    expect(warning).toBeUndefined();
    const v = named(project);
    expect(v.signals[1].description).toBe(commits ? 'Not committed.' : 'Edited in the old version.');
    expect(v.history.filter((c) => c.author === 'Test Engineer').map((c) => c.message)).toEqual(commits ? ['Second commit', 'First commit'] : []);
    expect(v.samplingMethods?.some((m) => m.id === 'own') ?? false).toBe(version === '0.0.12');
    expect(historyProblems(v)).toEqual([]);
    if (commits) {
      expect(v.baselines[0]).toMatchObject({ label: 'T1', state: 'Released' });
      expect(exportProblem(v.baselines[0])).toBeUndefined();
      expect(pendingChanges(v)).toHaveLength(1);
    }
  });

  it('is upgraded by the first save, which adds the edit and nothing else', async () => {
    restore(version);
    const r = repo();
    const { project, revision } = (await r.load())!;
    await r.save(edit(project), revision);
    expect(JSON.parse(content()['project.json']).formatVersion).toBe(FORMAT);
    const back = (await repo().load())!.project;
    expect(kept(back)).toEqual(kept(project));
    expect(back).toEqual(edit(project));
    if (commits) expect(exportProblem(named(back).baselines[0])).toBeUndefined();
  });

  it('is the old one or the new one when the upgrade stops at any write, and the next try finishes it', async () => {
    restore(version);
    const { project, revision } = (await repo().load())!;
    const target = edit(project);
    let writes = 0;
    const counted = repo({ replace: async (file, text) => { writes += 1; await replaceFile(file, text); } });
    await counted.save(target, revision);
    const done = content();
    const all = writes;
    expect(all).toBeGreaterThan(0);
    for (const dead of [false, true]) {
      for (let at = 1; at <= all; at += dead ? 1 : 3) {
        restore(version);
        const before = content();
        let n = 0;
        // The disk is full for one write, or the program is gone from there on.
        const broken = repo({ replace: async (file, text) => { n += 1; if (dead ? n >= at : n === at) throw new Error('stopped'); await replaceFile(file, text); } });
        await expect(broken.save(target, revision)).rejects.toThrow('stopped');
        if (!dead) expect(content()).toEqual(before);
        const again = (await repo().load())!;
        expect([JSON.stringify(project), JSON.stringify(target)]).toContain(JSON.stringify(again.project));
        expect(readdirSync(dir).filter((x) => x.startsWith('.icd'))).toEqual([]);
        await repo().save(target, again.revision);
        expect(content()).toEqual(done);
      }
    }
  }, 60_000);
});

describe('in a database', () => {
  let server: Server;
  beforeAll(async () => { server = await embedded(); const c = await server.connect(); await setUpTables(c); c.close(); }, 60_000);
  afterAll(() => server?.stop());
  it.each(VERSIONS)('a folder of version %s arrives whole, and comes back whole', async (version) => {
    restore(version);
    const project = (await repo().load())!.project;
    const db = checked(new PostgresRepository(version, { connect: () => server.connect(), user: 'me' }));
    await copyProject(repo(), db);
    const out = checked(new JsonRepository(join(dir, 'out')));
    await copyProject(db, out);
    expect(kept((await out.load())!.project)).toEqual(kept(project));
  });
});
