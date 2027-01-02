// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectWith } from '../src/core/editRecords';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { mergeProjects } from '../src/core/commits';
import { changeId } from '../src/core/diff';
import type { Project } from '../src/core/model/types';
import { alongPolicy, policyIn, presetPolicy } from '../src/core/releasePolicy';
import { checksum } from '../src/core/sha256';
import { designOf } from '../src/core/stored/migrate';
import { stored } from '../src/core/stored/names';
import { kept } from '../src/core/stored/records';
import { together } from '../src/core/together';
import { prepareSave } from '../src/extension/prepareSave';
import type { ToWebview } from '../src/storage/messages';
import { SessionHost } from '../src/extension/session';
import { copyProject } from '../src/storage/copyProject';
import { JOURNAL, replaceFile } from '../src/storage/jsonRepository';
import { KNOWN_NEEDS, needsOf, readNeeds } from '../src/storage/newerForms';
import { setUpTables } from '../src/storage/postgresRepository';
import { SCHEMA } from '../src/storage/postgresTables';
import { EMPTY } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import { withBlocks } from './blocks/fixture';
import { readFolder, writeFolder } from './folder';
import { sharedProject } from './instances/hardwareFixture';
import { servers, type Server } from './postgresServer';
import { fuel } from './supplierFixture';
import { checked, fromFiles, jsonRepository, postgresRepository, toFiles } from './present';

/** Issue #403: format 7, in which a project says by name what it needs, and the release policy, the first of the names. */

const ROOT = resolve(__dirname, '..');
const POLICY = 'release-policy.json';
const base = ((): Project => { const p = sampleProject(); return fromFiles(toFiles(stored({ ...p, committed: designOf(stored(p)), commitDraft: '' }))); })();
const policy = (preset: 'development' | 'integration' | 'controlled' = 'integration', number = 1) => presetPolicy(preset, number);
const withPolicy = (p: Project, releasePolicy: unknown = policy()): Project => alongPolicy({ ...p, releasePolicy });
const both = withPolicy(base);
/** What this version cannot read, each for another reason. */
const unreadable: [string, unknown][] = [
  ['a higher form', { ...policy(), form: 2 }], ['an unknown key', { ...policy(), later: { a: [1, null] } }],
  ['an unknown level', { ...policy(), rules: { ...policy().rules, open: 'ask' } }], ['no object', 'strict'], ['null', null],
];

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-needs-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
const repo = () => checked(jsonRepository(dir));
const save = async (p: Project) => { const had = await repo().load(); return repo().save(p, had?.revision ?? EMPTY); };
const load = async () => (await repo().load())!.project;
const head = () => { const { formatVersion, needs } = JSON.parse(readFolder(dir)['project.json']) as { formatVersion: number; needs?: string[] }; return [formatVersion, needs]; };
const alter = (name: string, by: (v: any) => void) => { const v = JSON.parse(readFileSync(join(dir, name), 'utf8')); by(v); writeFileSync(join(dir, name), JSON.stringify(v, null, 2) + '\n'); };

describe('the table of names', () => {
  /** One project for each name that holds it. A new name needs one here. */
  const unit = fuel(1);
  const design = unit.design();
  design.interfaces[0].revisions[0].supplierSheets = [];
  const taken = projectWith(unit.p, design);
  const HOLDS: Record<string, Project> = { 'release-policy': both, 'shared-hardware': sharedProject().p, 'supplier-source': taken, sources: { ...base, sourceNeeds: [{ id: 'ICD-SRC-0611-0009', signalId: 'ICD-SIG-0611', receiver: sampleProject().devices[0].uid!, nominal: 1, minimum: 1 }] }, 'software-blocks': withBlocks(base) };
  it('has a project here for every name, and finds nothing in one without', () => {
    expect(Object.keys(HOLDS).sort()).toEqual([...KNOWN_NEEDS].sort());
    expect(needsOf(stored(base))).toEqual([]);
    for (const [name, p] of Object.entries(HOLDS)) expect(needsOf(kept(p))).toEqual([name]);
  });
  it('never makes the list shorter, and gives back the very same one when nothing is new', () => {
    const had = ['release-policy'];
    expect(needsOf(stored(base), had)).toBe(had);
    expect(needsOf(stored(both), had)).toBe(had);
  });
  it('refuses a list that is none, and one that is missing where it has to be', () => {
    for (const x of [undefined, null, 'release-policy', [1], [''], {}]) expect(() => readNeeds(x, 7, 'here'), String(x)).toThrow(/here/);
    expect(readNeeds(undefined, 6, 'here')).toEqual([]);
    expect(readNeeds(['release-policy', 'release-policy'], 7, 'here')).toEqual(['release-policy']);
  });
});

describe('the record', () => {
  it('is in no checksum, no commit, and no pending change', () => {
    expect(checksum(designOf(stored(both)))).toBe(checksum(designOf(stored(base))));
    expect(pendingChanges(both)).toEqual([]);
    const edited = { ...both, signals: both.signals.map((s, i) => (i ? s : { ...s, description: 'other' })) };
    const done = commitChanges(edited, pendingChanges(edited).map(changeId), { message: 'M', author: 'Ann', date: '2026-05-06T07:08:09.000Z' });
    expect(JSON.stringify([done.history[0], done.committed])).not.toMatch(/releasePolicy/);
    expect(done.releasePolicy).toEqual(policy());
  });
  it('takes the rule on missing approvals along, and leaves it where the policy cannot be read', () => {
    expect(both.missingApprovals).toBe('block');
    expect(alongPolicy({ ...both, releasePolicy: policy('development') }).missingApprovals).toBe('warn');
    expect(alongPolicy(both)).toBe(both);
    for (const [, x] of unreadable) expect(alongPolicy({ releasePolicy: x, missingApprovals: 'block' as const }).missingApprovals).toBe('block');
  });
  it('is marked as one record, with who changed it', () => {
    const got = prepareSave(base, both, 'Ann', '2026-05-06T07:08:09.000Z') as { project: Project };
    expect(Object.keys(got.project.lastChanged ?? {}).filter((k) => k.startsWith('releasePolicy'))).toEqual(['releasePolicy']);
  });
});

describe('a folder', () => {
  it('without one stays as it was, byte for byte, and is not asked', async () => {
    await save(base);
    const before = readFolder(dir);
    expect([head(), POLICY in before]).toEqual([[5, undefined], false]);
    expect(JSON.stringify(before)).not.toMatch(/releasePolicy|"needs"/);
    expect(await repo().conversion!({ ...base, nextRelease: '9' })).toBeUndefined();
    await save({ ...base, nextRelease: '9' });
    expect(Object.keys(readFolder(dir)).filter((f) => readFolder(dir)[f] !== before[f])).toEqual(['project.json']);
    await save(base);
    expect(readFolder(dir)).toEqual(before);
  });

  it('asks before the first one, writes two files, asks once, and never goes back', async () => {
    await save(base);
    const before = readFolder(dir);
    const asked = await repo().conversion!(both);
    expect(asked).toMatch(/a release policy.*format 5.*format 7[^]*everybody on the project has to update/);
    expect(readFolder(dir)).toEqual(before);
    await save(both);
    const after = readFolder(dir);
    expect(head()).toEqual([7, ['release-policy']]);
    expect(Object.keys(after).filter((f) => after[f] !== before[f] && f !== 'people.json').sort()).toEqual(['project.json', POLICY]);
    expect(JSON.parse(after[POLICY])).toEqual(policy());
    expect(JSON.parse(after['project.json']).missingApprovals).toBe('block');
    const back = await load();
    expect(back.releasePolicy).toEqual(policy());
    expect(await repo().conversion!({ ...back, releasePolicy: policy('controlled', 2) })).toBeUndefined();
    const { releasePolicy: _out, ...without } = back;
    await save(without as Project);
    expect([head(), existsSync(join(dir, POLICY))]).toEqual([[7, ['release-policy']], false]);
    expect((await load()).releasePolicy).toBeUndefined();
  });

  it('keeps who changed the policy, in the same place whichever way it is saved', async () => {
    await save(base);
    const got = (await repo().load())!;
    const by = (who: string, p: Project, was: Project) => (prepareSave(was, p, who, '2026-05-06T07:08:09.000Z') as { project: Project }).project;
    await save(by('Ann', withPolicy(got.project), got.project));
    expect((await load()).lastChanged?.releasePolicy?.by).toBe('Ann');
    const r = repo();
    const known = (await r.load())!;
    await r.change!(({ project: p }) => by('Bob', withPolicy(p, policy('controlled', 2)), p), { base: known.revision, known: known.project });
    const files = readFolder(dir);
    expect((await load()).lastChanged?.releasePolicy?.by).toBe('Bob');
    // A folder written from nothing by a full save has the same text.
    expect(toFiles(await load())['people.json']).toBe(files['people.json']);
  });

  it.each(unreadable)('with %s opens, is edited, and keeps the file to the letter', async (_what, value) => {
    await save(both);
    const text = JSON.stringify(value, null, 1).replace(/\n/g, '\r\n');
    writeFileSync(join(dir, POLICY), text);
    const got = await load();
    expect(policyIn(got)!.error).toBeTruthy();
    await save({ ...got, nextRelease: '9' });
    const again = await load();
    expect([again.nextRelease, readFileSync(join(dir, POLICY), 'utf8')]).toEqual(['9', text]);
    expect(policyIn(again)!.error).toBe(policyIn(got)!.error);
  });

  it('refuses an unknown name before it writes, locks or finishes anything', async () => {
    await save(both);
    const st = (await repo().load())!;
    const journal = JSON.stringify({ direction: 'forward', files: { 'signals.json': { before: readFolder(dir)['signals.json'], after: '[]' } } });
    alter('project.json', (v) => { v.needs = ['release-policy', 'not-known-yet']; });
    for (const left of [false, true]) {
      if (left) writeFileSync(join(dir, JOURNAL), journal);
      const before = readFolder(dir);
      const text = /This project holds not-known-yet, made by a newer version of ICD Workbench/;
      await expect(repo().load()).rejects.toThrow(text);
      await expect(repo().save({ ...st.project, nextRelease: '9' }, st.revision)).rejects.toThrow(text);
      await expect(jsonRepository(dir).change!(({ project: p }) => p, { base: st.revision, known: st.project })).rejects.toThrow(text);
      expect(readFolder(dir)).toEqual(before);
      expect(existsSync(join(dir, '.icd-lock'))).toBe(false);
    }
  });

  it('refuses an unknown name that only the journal of an interrupted save brings', async () => {
    await save(base);
    const was = readFolder(dir)['project.json'];
    writeFileSync(join(dir, JOURNAL), JSON.stringify({ format: 7, direction: 'forward', files: { 'project.json': { before: was, after: was.replace('"formatVersion": 5,', '"formatVersion": 7, "needs": ["later"],') } } }));
    const before = readFolder(dir);
    await expect(repo().load()).rejects.toThrow(/holds later/);
    expect(readFolder(dir)).toEqual(before);
  });

  it('is whole after a save that was cut off at any file', async () => {
    await save(base);
    const start = readFolder(dir);
    await save(both);
    const end = readFolder(dir);
    for (const stop of ['project.json', POLICY]) {
      rmSync(dir, { recursive: true, force: true }); mkdirSync(dir); writeFolder(dir, start);
      const got = (await repo().load())!;
      let journal = '';
      const seen: Record<string, string>[] = [];
      await checked(jsonRepository(dir, { replace: async (file: string, text: string) => {
        journal ||= readFileSync(join(dir, JOURNAL), 'utf8');
        if (file.endsWith(stop)) seen.push(Object.fromEntries(Object.entries(readFolder(dir)).filter(([n]) => !n.startsWith('.icd-'))));
        await replaceFile(file, text);
      } })).save({ ...both, lastChanged: got.project.lastChanged }, got.revision);
      expect(seen.length, stop).toBe(1);
      rmSync(dir, { recursive: true, force: true }); mkdirSync(dir); writeFolder(dir, seen[0]);
      writeFileSync(join(dir, JOURNAL), journal);
      expect((await repo().load())!.project.releasePolicy).toEqual(policy());
      const now = readFolder(dir);
      expect([now['project.json'], now[POLICY]]).toEqual([end['project.json'], end[POLICY]]);
    }
  });

  it('reads a policy that Git put beside an older project.json, and the next save writes the format', async () => {
    await save(both);
    const file = readFolder(dir)[POLICY];
    rmSync(dir, { recursive: true, force: true }); mkdirSync(dir);
    await save(base);
    writeFileSync(join(dir, POLICY), file);
    const got = await load();
    expect([head()[0], got.releasePolicy, got.missingApprovals]).toEqual([5, policy(), 'block']);
    expect(await repo().conversion!(got)).toMatch(/a release policy/);
    await save({ ...got, nextRelease: '9' });
    expect(head()).toEqual([7, ['release-policy']]);
  });

  it('tells who watches it that a policy came, was changed by hand, and went', async () => {
    await save(base);
    const got: unknown[] = [];
    const errors: unknown[] = [];
    // The editor's own watcher, which says only that something happened.
    let happened = () => {};
    const mine = checked(jsonRepository(dir, { settleMs: 1, watchFolder: (_folder, on) => { happened = on; return { dispose: () => {} }; } }));
    await mine.load();
    const watch = mine.watch!((x) => { got.push(x.project.releasePolicy ?? 'none'); }, (e) => errors.push(e));
    try {
      const told = async (what: unknown) => { happened(); await vi.waitFor(() => expect(got.at(-1)).toEqual(what), { timeout: 10_000, interval: 20 }); };
      await save(both);
      await told(policy());
      writeFileSync(join(dir, POLICY), JSON.stringify(policy('controlled', 2)));
      await told(policy('controlled', 2));
      rmSync(join(dir, POLICY));
      await told('none');
      expect(errors).toEqual([]);
    } finally { watch.dispose(); }
  }, 60_000);

  it('is not opened with a merge of two policies left unfinished, and says how to settle it', async () => {
    await save(both);
    const text = readFileSync(join(dir, POLICY), 'utf8');
    writeFileSync(join(dir, POLICY), `<<<<<<< HEAD\n${text}=======\n${text}>>>>>>> other\n`);
    const before = readFolder(dir);
    await expect(repo().load()).rejects.toThrow(/release-policy\.json/);
    expect(readFolder(dir)).toEqual(before);
  });
});

describe('the window', () => {
  it('asks before the save that brings the policy, writes nothing on no, and is told what is stored', async () => {
    await save(base);
    const posts: ToWebview[] = [];
    const asked: string[] = [];
    let answer: string | undefined;
    const h = new SessionHost(() => repo(), { post: (m) => posts.push(m), ask: async (_title, text) => { asked.push(text); return answer; }, error: () => {}, show: () => {}, reopen: () => {} }, { known: 'me', need: async () => 'me' });
    await h.start({ kind: 'folder', path: dir });
    const { session, revision, project } = posts.find((m) => m.type === 'project') as Extract<ToWebview, { type: 'project' }>;
    // The page changed the policy alone: the rule on missing approvals still says what it said.
    const edited = { ...project!, releasePolicy: policy() };
    const before = readFolder(dir);
    await h.receive({ type: 'save', session, version: 1, base: revision, project: edited });
    expect([asked.length, asked[0], readFolder(dir)]).toEqual([1, expect.stringMatching(/a release policy.*format 7/), before]);
    expect(posts.at(-1)).toMatchObject({ type: 'saveFailed' });
    answer = 'Convert and save';
    await h.receive({ type: 'save', session, version: 2, base: revision, project: edited });
    const saved = posts.find((m) => m.type === 'saved') as Extract<ToWebview, { type: 'saved' }>;
    expect([saved.stored?.missingApprovals, (await load()).missingApprovals, head()[0]]).toEqual(['block', 'block', 7]);
  });
});

describe('two people', () => {
  const edit = (p: Project, words = 'mine'): Project => ({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, description: words })) });
  it('who change different things both get through, one of them the policy', () => {
    for (const [mine, theirs] of [[edit(base), both], [both, edit(base)]]) {
      const got = together(base, mine, theirs) as { project?: Project };
      expect([got.project?.releasePolicy, got.project?.missingApprovals, got.project?.signals[0].description]).toEqual([policy(), 'block', 'mine']);
    }
  });
  it('who both change the policy are asked for one of the two, once and as a whole', () => {
    const [a, b] = [withPolicy(both, policy('development', 2)), withPolicy(both, { ...policy('controlled', 2), files: [] })];
    const { conflicts } = mergeProjects(stored(both) as never, stored(a) as never, stored(b) as never);
    expect(conflicts).toHaveLength(1);
    expect((together(both, a, b) as { project?: Project }).project).toBeUndefined();
  });
  it('who both bring the same policy are asked nothing', () => {
    expect((together(base, both, withPolicy(edit(base))) as { project?: Project }).project?.releasePolicy).toEqual(policy());
  });
  it('are both kept in a folder when one brings the policy while the other edits', async () => {
    await save(base);
    const mine = repo();
    const known = (await mine.load())!;
    const brings = (await repo().load())!;
    // One edits in the folder of the other, and then the other way round.
    await repo().save(edit(brings.project), brings.revision);
    await mine.change!(({ project: p }) => withPolicy(p), { base: known.revision, known: known.project });
    const now = await load();
    expect([now.releasePolicy, now.missingApprovals, now.signals[0].description, head()]).toEqual([policy(), 'block', 'mine', [7, ['release-policy']]]);
    await repo().change!(({ project: p }) => edit(p, 'again'), { base: known.revision, known: known.project });
    expect([(await load()).releasePolicy, (await load()).signals[0].description, head()]).toEqual([policy(), 'again', [7, ['release-policy']]]);
  });
});

describe.each(servers)('a database, on %s', (_name, start) => {
  let server: Server;
  const open = (n: string) => checked(postgresRepository(n, { connect: () => server.connect(), user: 'me' }));
  const formatOf = async (n: string) => (await server.sql(`select format from ${SCHEMA}.projects where name = $1`, [n]))[0].format;
  const partOf = async (n: string, part: string) => (await server.sql(`select x.value::text as value from ${SCHEMA}.project_parts x join ${SCHEMA}.projects p on p.id = x.project_id where p.name = $1 and x.name = $2`, [n, part]))[0]?.value as string | undefined;
  const setPart = (n: string, part: string, value: string) => server.sql(`update ${SCHEMA}.project_parts set value = $3 where name = $2 and project_id = (select id from ${SCHEMA}.projects where name = $1)`, [n, part, value]);
  beforeAll(async () => { server = await start(); const c = await server.connect(); await setUpTables(c); c.close(); }, 60_000);
  afterAll(async () => { await server?.stop(); });

  it('asks before the first one, puts only this project in format 7, and never goes back', async () => {
    await open('p').save(base, EMPTY);
    await open('other').save(base, EMPTY);
    const plain = await formatOf('p');
    const got = (await open('p').load())!;
    expect(await open('p').conversion!({ ...got.project, nextRelease: 'X' })).toBeUndefined();
    expect(await open('p').conversion!(withPolicy(got.project))).toMatch(/release policy/);
    const revision = await open('p').save(withPolicy(got.project), got.revision);
    expect([await formatOf('p'), await formatOf('other'), JSON.parse((await partOf('p', 'needs'))!), await partOf('other', 'needs')]).toEqual([7, plain, ['release-policy'], undefined]);
    const back = (await open('p').load())!;
    expect([back.project.releasePolicy, back.project.missingApprovals, 'needs' in back.project]).toEqual([policy(), 'block', false]);
    expect(await open('p').conversion!(back.project)).toBeUndefined();
    await open('p').save(got.project, revision);
    expect([await formatOf('p'), JSON.parse((await partOf('p', 'needs'))!), await partOf('p', 'releasePolicy')]).toEqual([7, ['release-policy'], undefined]);
  });

  it('brings one by a change, beside the edit of somebody else', async () => {
    await open('c').save(base, EMPTY);
    const mine = open('c');
    const known = (await mine.load())!;
    await open('c').save({ ...known.project, nextRelease: '77' }, known.revision);
    await mine.change!(({ project: p }) => withPolicy(p), { base: known.revision, known: known.project });
    const now = (await open('c').load())!.project;
    expect([now.nextRelease, now.releasePolicy, await formatOf('c'), JSON.parse((await partOf('c', 'needs'))!)]).toEqual(['77', policy(), 7, ['release-policy']]);
  });

  it('keeps one that cannot be read, to the letter', async () => {
    await open('u').save(both, EMPTY);
    const text = '{"form":2,  "later":[1,null]}';
    await setPart('u', 'releasePolicy', text);
    const got = (await open('u').load())!;
    expect(policyIn(got.project)!.error).toBeTruthy();
    await open('u').save({ ...got.project, nextRelease: '9' }, got.revision);
    expect([(await open('u').load())!.project.nextRelease, await partOf('u', 'releasePolicy')]).toEqual(['9', text]);
  });

  it('refuses an unknown name, and writes nothing', async () => {
    await open('n').save(both, EMPTY);
    const got = (await open('n').load())!;
    const mine = open('n');
    await mine.load();
    await setPart('n', 'needs', '["release-policy","not-known-yet"]');
    await expect(open('n').load()).rejects.toThrow(/This project holds not-known-yet, made by a newer version/);
    await expect(open('n').save({ ...got.project, nextRelease: '9' }, got.revision)).rejects.toThrow(/holds not-known-yet/);
    await expect(mine.change!(({ project: p }) => ({ ...p, nextRelease: '9' }), { base: got.revision, known: got.project })).rejects.toThrow(/holds not-known-yet/);
    expect(JSON.parse((await partOf('n', 'needs'))!)).toEqual(['release-policy', 'not-known-yet']);
    expect(await partOf('n', 'nextRelease')).not.toContain('"9"');
  });

  it('is copied to a folder and back with its policy', async () => {
    await open('from').save(both, EMPTY);
    await copyProject(open('from'), repo());
    expect([head(), (await load()).releasePolicy]).toEqual([[7, ['release-policy']], policy()]);
    await copyProject(repo(), open('to'));
    expect([await formatOf('to'), (await open('to').load())!.project.releasePolicy]).toEqual([7, policy()]);
  });
});

/** 0.0.30, and what the main branch was before format 7. */
const OLDER = [['version 0.0.30', 'f98ceec9'], ['the version before format 7', '6ea9fb71']].filter(([, at]) => { try { execFileSync('git', ['cat-file', '-e', `${at}^{commit}`], { cwd: ROOT, stdio: 'ignore' }); return true; } catch { return false; } });
describe.skipIf(!OLDER.length).each(OLDER)('%s', (_what, at) => {
  let work: string;
  let old: { json: any; pg: any };
  beforeAll(async () => {
    work = mkdtempSync(join(tmpdir(), 'icd-older-'));
    mkdirSync(join(work, 'v'));
    writeFileSync(join(work, 'v.tar'), execFileSync('git', ['archive', at, 'src', 'package.json'], { cwd: ROOT, maxBuffer: 1e9 }));
    execFileSync('tar', ['-xf', join(work, 'v.tar'), '-C', join(work, 'v')]);
    const { build } = await import('esbuild');
    const from = async (file: string) => {
      const out = join(work, `${file}.cjs`);
      await build({ entryPoints: [join(work, 'v/src/storage', `${file}.ts`)], outfile: out, bundle: true, platform: 'node', format: 'cjs', nodePaths: [join(ROOT, 'node_modules')], logLevel: 'error', logOverride: { 'import-is-undefined': 'silent' } });
      return createRequire(__filename)(out) as any;
    };
    old = { json: (await from('jsonRepository')).JsonRepository, pg: (await from('postgresRepository')).PostgresRepository };
  }, 60_000);
  afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 5 }));

  it('opens a folder without a policy, refuses one with it, and leaves it and its journal alone', async () => {
    await save(base);
    const seen = await new old.json(dir).load();
    expect(seen.project).toBeTruthy();
    await save(both);
    for (const left of [false, true]) {
      if (left) writeFileSync(join(dir, JOURNAL), JSON.stringify({ format: 7, direction: 'forward', files: { [POLICY]: { before: readFolder(dir)[POLICY], after: '{}' } } }));
      const files = readFolder(dir);
      await expect(new old.json(dir).load()).rejects.toThrow(/format 7.*newer version/);
      await expect(new old.json(dir).save(seen.project, seen.revision)).rejects.toThrow(/format 7.*newer version/);
      expect(readFolder(dir)).toEqual(files);
    }
  });

  it('refuses a folder with hardware that several LRUs share, and leaves it alone', async () => {
    await save(sharedProject().p);
    const files = readFolder(dir);
    expect(head()).toEqual([7, ['shared-hardware']]);
    await expect(new old.json(dir).load()).rejects.toThrow(/format 7.*newer version/);
    expect(readFolder(dir)).toEqual(files);
  });

  it('refuses a project in a database with one, and opens the others', async () => {
    const server = await servers[0][1]();
    try {
      const c = await server.connect(); await setUpTables(c); c.close();
      const open = (n: string) => checked(postgresRepository(n, { connect: () => server.connect(), user: 'me' }));
      await open('with').save(both, EMPTY);
      await open('without').save(base, EMPTY);
      const from = (n: string) => new old.pg(n, { connect: () => server.connect(), user: 'old' });
      await expect(from('with').load()).rejects.toThrow(/format 7.*newer version/);
      expect((await from('without').load()).project).toBeTruthy();
    } finally { await server.stop(); }
  }, 60_000);
});
