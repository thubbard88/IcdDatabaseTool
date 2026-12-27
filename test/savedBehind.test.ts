// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { approve } from '../src/core/approvals';
import { candidateOf, release } from '../src/core/baselines';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import type { Project } from '../src/core/model/types';
import { named, stored } from '../src/core/stored/names';
import { setUpTables } from '../src/storage/postgresRepository';
import { SCHEMA } from '../src/storage/postgresTables';
import { ConflictError, EMPTY, type ProjectRepository } from '../src/storage/repository';
import { checked, jsonRepository } from './present';
import { embedded, postgresStorage, type Server } from './postgresServer';
import { releasable } from './releaseFixture';
import { jsonStorage, type AsyncStorage } from './storages';

/**
 * What storage owes several people, beyond repositoryContract.ts, for a folder and for PostgreSQL: fields that this version
 * does not know stay after each kind of save, and what somebody changed beside the program between a reading and a save is
 * noticed. Issue #388.
 */

const NOW = '2026-05-06T07:08:09Z';
const start = stored(releasable());
const describeSignal = (p: Project, description: string, i = 1): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description } : s)) });
const commit = (p: Project) => commitChanges(p, pendingChanges(p).map(changeId), { author: 'Ann', message: 'why', date: NOW });
const done = <T extends { project: Project; error?: string }>(x: T) => { expect(x.error).toBeUndefined(); return x.project; };

/** Each kind of save, one on top of the other. The first signal, the first LRU and the first bus are those with something unknown in them. */
const SAVES: [string, (p: Project) => Project][] = [
  ['an edit of another record', (p) => describeSignal(p, 'another')],
  ['an edit of the records that hold them', (p) => ({ ...describeSignal(p, 'the first', 0), devices: p.devices.map((d, i) => (i ? d : { ...d, title: 'New title' })), buses: p.buses.map((b, i) => (i ? b : { ...b, loadLimitPct: 60 })) })],
  ['a new record', (p) => ({ ...p, signals: [...p.signals, { id: 'ICD-SIG-777771', name: '[New]', type: 'float' }] })],
  ['a record removed', (p) => ({ ...p, signals: p.signals.filter((s) => s.id !== 'ICD-SIG-777771') })],
  ['a commit', commit],
  ['an approval', (p) => done(approve(p, candidateOf(p), p.approvals[0], 'Rita', NOW))],
  ['a release', (p) => done(release(p, candidateOf(p), '9.1', 'Ann', NOW))],
];

interface Backend {
  at: AsyncStorage;
  /** Puts a field that nobody knows beside the project, and into the first signal, LRU and bus. */
  addUnknown(): Promise<void>;
  /** How many of those are held. */
  unknown(): Promise<number>;
}
const count = (x: unknown) => JSON.stringify(x).split('from a later version').length - 1;
const PLACES = 4;

function folder(): Backend {
  const at = jsonStorage();
  const change = (name: string, how: (v: any) => void) => { const file = join(at.path, name); const v = JSON.parse(readFileSync(file, 'utf8')); how(v); writeFileSync(file, `${JSON.stringify(v, null, 2)}\n`); };
  return {
    at,
    addUnknown: async () => {
      change('project.json', (v) => { v.later = 'from a later version'; });
      change('signals.json', (v) => { v[0].later = 'from a later version'; });
      change('buses.json', (v) => { v[0].later = 'from a later version'; });
      change(`devices/${start.devices[0].id}.json`, (v) => { v.device.later = 'from a later version'; });
    },
    unknown: async () => count(Object.entries(at.held() as Record<string, string>).filter(([n]) => !n.startsWith('committed/') && !n.startsWith('baselines/') && !n.startsWith('history/'))),
  };
}

let server: Server;
function postgres(): Backend {
  const at = postgresStorage(server);
  const mine = `project_id = (select id from ${SCHEMA}.projects where name = $1)`;
  const add = (table: string) => server.sql(`update ${SCHEMA}.${table} set data = (data::jsonb || '{"later":"from a later version"}')::json where ${mine} and position = (select min(position) from ${SCHEMA}.${table} where ${mine})`, [at.path]);
  return {
    at,
    addUnknown: async () => { await at.addUnknown('from a later version'); for (const t of ['signals', 'devices', 'buses']) await add(t); },
    // Without the committed design and the releases, which hold copies of the records.
    unknown: async () => { const { history: _h, baselines: _b, project_parts, ...all } = await at.held() as Record<string, { name?: string }[]>; return count([all, project_parts.filter((x) => x.name !== 'committed')]); },
  };
}

beforeAll(async () => {
  server = await embedded();
  const c = await server.connect();
  await setUpTables(c);
  c.close();
}, 60_000);
afterAll(() => server?.stop());

describe.each([['a folder', folder], ['PostgreSQL, the embedded engine', postgres]] as const)('%s', (_name, make) => {
  let b: Backend;
  beforeEach(async () => { b = make(); await checked(b.at.open()).save(start, EMPTY); await b.addUnknown(); });
  afterEach(() => b.at.dispose());
  const open = (): ProjectRepository => checked(b.at.open());

  it.each([['the program that read it first', false], ['a program that opens it for each save', true]] as const)('keeps unknown fields after each kind of save, by %s', async (_who, each) => {
    expect(await b.unknown()).toBe(PLACES);
    let r = open();
    let { project, revision } = (await r.load())!;
    for (const [kind, change] of SAVES) {
      if (each) { r = open(); ({ project, revision } = (await r.load())!); }
      // As the workbench holds it, with names, and back to the form it is stored in.
      const next = stored(change(named(project)));
      revision = await r.save(next, revision);
      project = next;
      expect(await b.unknown(), kind).toBe(PLACES);
    }
    expect((await open().load())!.project.baselines[0].label).toBe('9.1');
  }, 30_000);

  it('keeps unknown fields that somebody else put there, after a save that was refused and made again on theirs', async () => {
    const r = open();
    const before = (await r.load())!;
    await open().save(describeSignal(before.project, 'theirs'), before.revision);
    const refused = await r.save(describeSignal(before.project, 'mine', 2), before.revision).then(() => expect.fail('It was not refused.'), (e) => e as ConflictError);
    expect(refused).toBeInstanceOf(ConflictError);
    expect(await b.unknown()).toBe(PLACES);
    const theirs = refused.stored!;
    await r.save(describeSignal(theirs.project, 'mine', 2), theirs.revision);
    expect(await b.unknown()).toBe(PLACES);
    // And what is stored already, saved once more.
    const after = (await r.load())!;
    expect(await r.save(after.project, after.revision)).toBe(after.revision);
    expect(await b.unknown()).toBe(PLACES);
  });
});

/** Another text of the same length. */
const [WAS, IS] = ['"unit": "kt"', '"unit": "KT"'];
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@a', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@a' } });

describe.each([['read one by one', {}], ['read in threads, as a large folder is', { many: 1 }]] as const)('a file in a folder that somebody changed between reading and saving, the files %s,', (_how, options) => {
  let at: AsyncStorage;
  beforeEach(async () => { at = jsonStorage(); await checked(at.open()).save(start, EMPTY); });
  afterEach(() => { vi.restoreAllMocks(); at.dispose(); });
  const signals = () => join(at.path, 'signals.json');
  const byHand = () => writeFileSync(signals(), readFileSync(signals(), 'utf8').replace(WAS, IS));

  /** Reads, lets somebody else be at the files, and saves. */
  async function refused(meanwhile: () => void) {
    const r = jsonRepository(at.path, options);
    // As if the files had been still for a while: only then is what was read of them taken on the word of their size and times.
    const now = Date.now.bind(Date);
    vi.spyOn(Date, 'now').mockImplementation(() => now() + 60_000);
    const { project, revision } = (await r.load())!;
    vi.restoreAllMocks();
    const [size, { atime, mtime }] = [statSync(signals()).size, statSync(signals())];
    meanwhile();
    utimesSync(signals(), atime, mtime);
    expect([statSync(signals()).size, statSync(signals()).mtime]).toEqual([size, mtime]);
    const held = at.held();
    const e = await r.save(describeSignal(project, 'mine'), revision).then(() => expect.fail('It was not refused.'), (x) => x as ConflictError);
    expect(e).toBeInstanceOf(ConflictError);
    expect((e.stored!.project as Project).signals[0].unit).toBe('KT');
    expect(at.held()).toEqual(held);
  }

  it('by hand, is noticed also when its size and time are the same', () => refused(byHand));

  it('by Git, is noticed also when its size and time are the same', async () => {
    const commitAll = () => { git(at.path, 'add', '-A'); git(at.path, 'commit', '-qm', 'x'); };
    git(at.path, 'init', '-q', '-b', 'main');
    commitAll();
    git(at.path, 'checkout', '-qb', 'other');
    byHand();
    commitAll();
    git(at.path, 'checkout', '-q', 'main');
    await refused(() => git(at.path, 'checkout', '-q', 'other'));
  });
});

describe('a row in PostgreSQL that somebody changed between reading and saving', () => {
  it('is noticed also when it is as long as before, and no save said that it changed', async () => {
    const at = postgresStorage(server);
    try {
      await checked(at.open()).save(start, EMPTY);
      const r = checked(at.open());
      const { project, revision } = (await r.load())!;
      await server.sql(`update ${SCHEMA}.signals set data = replace(data::text, '"unit":"kt"', '"unit":"KT"')::json where project_id = (select id from ${SCHEMA}.projects where name = $1)`, [at.path]);
      const held = await at.held();
      const e = await r.save(describeSignal(project, 'mine'), revision).then(() => expect.fail('It was not refused.'), (x) => x as ConflictError);
      expect(e).toBeInstanceOf(ConflictError);
      expect((e.stored!.project as Project).signals[0].unit).toBe('KT');
      expect(await at.held()).toEqual(held);
    } finally {
      await at.dispose();
    }
  });
});
