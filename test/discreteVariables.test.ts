// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prepareSave } from '../src/extension/prepareSave';
import { checksum } from '../src/core/sha256';
import { keyOf } from '../src/core/diff';
import { copyProject } from '../src/storage/copyProject';
import { JOURNAL, replaceFile } from '../src/storage/jsonRepository';
import { designOf } from '../src/core/stored/migrate';
import { stored } from '../src/core/stored/names';
import { NEW_DISCRETES, setUpTables } from '../src/storage/postgresRepository';
import { SCHEMA } from '../src/storage/postgresTables';
import { EMPTY } from '../src/storage/repository';
import { instanceShapeProblems } from '../src/core/stored/validate';
import { addTarget, setSymbolList } from '../src/core/bindings/edit';
import { approvalStates, approve } from '../src/core/approvals';
import { candidateOf, exportProblem } from '../src/core/baselines';
import { commitChanges, discardChanges, pendingChanges } from '../src/core/changes';
import { designBefore, historyProblems } from '../src/core/commits';
import { withDiscreteName } from '../src/core/discreteVariables';
import { applyChanges, changeId, diff, merge, revertChanges } from '../src/core/diff';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { releasable } from './releaseFixture';
import { readFolder, writeFolder } from './folder';
import { withBlocks } from './blocks/fixture';
import { made } from './integrationFixture';
import { servers, type Server } from './postgresServer';
import { checked, fromFiles, jsonRepository, postgresRepository, toFiles } from './present';

/** Issue #338: the flight software variable of a discrete, as it is stored, committed, released and merged. */

const ROOT = resolve(__dirname, '..');
const RELEASED = 'f98ceec9'; // 0.0.30
const there = (() => { try { execFileSync('git', ['cat-file', '-e', `${RELEASED}^{commit}`], { cwd: ROOT, stdio: 'ignore' }); return true; } catch { return false; } })();
const [HEALTHY, CONTROL] = ['ICD-DSC-0001', 'ICD-DSC-0002'];
const [FCCA, FCCB] = ['ICD-DEV-0004', 'ICD-DEV-0005'];
const base = ((): Project => { const p = sampleProject(); return fromFiles(toFiles(stored({ ...p, committed: designOf(stored(p)), commitDraft: '' }))); })();
const name = (p: Project, variable: string, device = FCCA, discrete = HEALTHY) => withDiscreteName(p, device, discrete, { variable });
const both = withDiscreteName(name(name(base, 'dout.healthy'), 'din.healthy', FCCB), FCCB, HEALTHY, { simulation: 'Sim/Healthy' });
const ofDiscretes = (p: { mappings: Project['mappings'] }) => p.mappings.filter((m) => m.discreteId !== undefined);
const commit = (p: Project, message = 'Names') => commitChanges(p, pendingChanges(p).map(changeId), { message, author: 'Ann', date: '2026-05-06T07:08:09.000Z' });

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-discrete-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
const repo = () => checked(jsonRepository(dir));
const save = async (p: Project) => { const had = await repo().load(); return repo().save(p, had?.revision ?? EMPTY); };
const load = async () => (await repo().load())!.project;
const format = () => (JSON.parse(readFolder(dir)['project.json']) as { formatVersion: number }).formatVersion;

describe('the record', () => {
  it('names the discrete and says the names, and nothing else', () => {
    expect(ofDiscretes(both)).toEqual([{ device: FCCA, discreteId: HEALTHY, variable: 'dout.healthy' }, { device: FCCB, discreteId: HEALTHY, variable: 'din.healthy', simulation: 'Sim/Healthy' }]);
    expect(keyOf('mappings', ofDiscretes(both)[0])).toBe(`${FCCA}|${HEALTHY}`);
    expect(ofDiscretes(name(both, ''))).toHaveLength(1);
  });

  it('is refused with a field that has no meaning for a discrete, and says which', () => {
    const own = { device: FCCA, discreteId: HEALTHY, variable: 'x' };
    const said = (more: object) => instanceShapeProblems('mappings', [{ ...own, ...more }]).map((x) => `${x.path}: ${x.expected}`);
    expect(said({})).toEqual([]);
    for (const k of ['signalId', 'subscriptionId', 'frameId', 'port']) expect(said({ [k]: 'P1' })).toEqual([`[0].${k}: nothing, because "discreteId" says what the variable is for`]);
    for (const k of ['type', 'unit', 'requirement']) expect(said({ [k]: '' })).toEqual([`[0].${k}: nothing, because the variable of a discrete has none`]);
    expect(said({ discreteId: 'a|b' })).toHaveLength(1);
    expect(instanceShapeProblems('mappings', [{ device: FCCA, variable: 'x', type: '', requirement: '' }]).map((x) => x.path)).toEqual(['[0].signalId']);
  });
});

describe('a folder', () => {
  it('without one stays in format 5, byte for byte what it was, and nothing is asked', async () => {
    await save(base);
    const before = readFolder(dir);
    expect(format()).toBe(5);
    const project = await load();
    const edited = { ...project, nextRelease: '9.9' };
    expect(await repo().conversion!(edited)).toBeUndefined();
    await save(edited);
    const after = readFolder(dir);
    expect(Object.keys(after).filter((f) => after[f] !== before[f])).toEqual(['project.json']);
    await save(project);
    expect(readFolder(dir)).toEqual(before);
  });

  it('asks before the first one, goes to format 6, gives it back, and never goes back', async () => {
    await save(base);
    const before = readFolder(dir);
    const asked = await repo().conversion!(both);
    expect(asked).toContain('brings it to format 6');
    expect(asked).toContain('everybody on the project has to update');
    expect(readFolder(dir)).toEqual(before);
    // Undo of the only one before the save: nothing is asked, and nothing is another format.
    const undone = withDiscreteName(withDiscreteName(name(both, ''), FCCB, HEALTHY, { variable: '' }), FCCB, HEALTHY, { simulation: '' });
    expect(undone.mappings).toEqual(base.mappings);
    expect(await repo().conversion!(undone)).toBeUndefined();
    await save(undone);
    expect(readFolder(dir)).toEqual(before);
    await save(both);
    expect(format()).toBe(6);
    const after = readFolder(dir);
    expect(Object.keys(after).filter((f) => after[f] !== before[f] && f !== 'people.json').sort()).toEqual(['project.json', `software/${FCCA}.json`, `software/${FCCB}.json`]);
    const rows = (JSON.parse(after[`software/${FCCA}.json`]) as { mappings: { mapping: object }[] }).mappings.map((x) => x.mapping);
    expect(rows.filter((m) => 'discreteId' in m)).toEqual([{ device: FCCA, discreteId: HEALTHY, variable: 'dout.healthy' }]);
    const back = await load();
    expect(back.mappings).toEqual(both.mappings);
    expect(await repo().conversion!(back)).toBeUndefined();
    await save(base);
    expect(format()).toBe(6);
  });

  it('is in format 6 also where only a commit or a release has one', async () => {
    const done = commit(both);
    const taken = commit({ ...done, mappings: base.mappings }, 'Out again');
    expect(ofDiscretes(taken)).toEqual([]);
    expect(JSON.parse(toFiles(taken)['project.json']).formatVersion).toBe(6);
    expect(JSON.parse(toFiles(base)['project.json']).formatVersion).toBe(5);
  });
});

describe('the ICD', () => {
  it('has a change of one on Changes, and takes it back', () => {
    const list = pendingChanges(both);
    expect(list.map((c) => c.path)).toEqual([['mappings', `${FCCA}|${HEALTHY}`], ['mappings', `${FCCB}|${HEALTHY}`]].map((x) => expect.arrayContaining(x)));
    const [before, after] = [designOf(base), designOf(both)];
    expect(applyChanges(before, diff(before, after))).toEqual(after);
    expect(revertChanges(after, diff(before, after))).toEqual(before);
    expect(stored(discardChanges(both, list.map(changeId))).mappings).toEqual(base.mappings);
  });

  it('commits one, keeps what was committed before', async () => {
    const first = commit({ ...base, signals: base.signals.map((s, i) => (i ? s : { ...s, description: 'Other' })) }, 'First');
    await save(first);
    const files = readFolder(dir);
    const second = commit(name(await load(), 'dout.healthy'));
    expect(checksum(second.committed)).not.toBe(checksum(first.committed));
    expect(historyProblems(second)).toEqual(historyProblems(first));
    expect(designBefore(second, 0)).toEqual(first.committed);
    await save(second);
    const now = readFolder(dir);
    for (const f of Object.keys(files).filter((x) => /^(history|baselines)\//.test(x))) expect([f, now[f]]).toEqual([f, files[f]]);
    const back = await load();
    expect(ofDiscretes(back.committed!)).toHaveLength(1);
    for (const b of back.baselines) expect([b.label, exportProblem(b)]).toEqual([b.label, exportProblem(first.baselines.find((x) => x.label === b.label)!)]);
  });

  it('cancels approvals with a name that waits, and with one that is committed', () => {
    const p = releasable();
    const role = p.approvals[0];
    const r = approve(p, candidateOf(p), role, 'R. Viewer', '2026-05-06T07:08:09.000Z');
    expect(r.error).toBeUndefined();
    const current = (q: Project) => !!approvalStates(q).find((x) => x.role === role)!.current;
    const waits = withDiscreteName(r.project, 'FCC-A', HEALTHY, { variable: 'dout.healthy' });
    expect([current(r.project), current(waits), current(commit(waits)), pendingChanges(waits).length]).toEqual([true, false, false, 1]);
  });

  it('merges the names that two people gave to two discretes, and shows both where they named one', () => {
    const [mine, theirs] = [name(base, 'a'), name(base, 'b', FCCA, CONTROL)];
    const m = merge(designOf(base), designOf(mine), designOf(theirs));
    expect(m.conflicts).toEqual([]);
    expect(ofDiscretes(m.merged as Project).map((x) => x.variable).sort()).toEqual(['a', 'b']);
    expect(merge(designOf(base), designOf(mine), designOf(name(base, 'c'))).conflicts).toHaveLength(1);
  });

  it('reads both lines that a Git merge leaves for one discrete, and keeps them', async () => {
    await save(both);
    const files = readFolder(dir);
    const file = `software/${FCCA}.json`;
    const line = files[file].split('\n').find((l) => l.includes(HEALTHY))!;
    const twin = line.replace('dout.healthy', 'dout.other').replace(/,$/, '');
    writeFolder(dir, { ...files, [file]: files[file].replace(line, `${twin},\n${line}`) });
    const back = await load();
    expect(ofDiscretes(back).map((m) => m.variable).sort()).toEqual(['din.healthy', 'dout.healthy', 'dout.other']);
  });

  it('is saved with who changed it', () => {
    const r = prepareSave(base, both, 'Ann', '2026-05-06T07:08:09Z');
    if ('refused' in r) throw new Error(r.refused);
    expect(r.project.lastChanged![`mappings/${FCCA}|${HEALTHY}`] ?? Object.keys(r.project.lastChanged!).find((k) => k.includes(HEALTHY))).toBeTruthy();
  });
});

describe.each(servers)('a database, on %s', (_name, start) => {
  let server: Server;
  const open = (n: string) => checked(postgresRepository(n, { connect: () => server.connect(), user: 'me' }));
  const formatOf = async (n: string) => (await server.sql(`select format from ${SCHEMA}.projects where name = $1`, [n]))[0].format;
  beforeAll(async () => { server = await start(); const c = await server.connect(); await setUpTables(c); c.close(); }, 60_000);
  afterAll(async () => { await server?.stop(); });

  it('asks before the first one, puts only this project in format 6, and gives it back', async () => {
    await open('p').save(base, EMPTY);
    await open('other').save(base, EMPTY);
    const got = (await open('p').load())!;
    const plain = await formatOf('p');
    const next = name(got.project, 'dout.healthy');
    expect(await open('p').conversion!({ ...got.project, nextRelease: 'X' })).toBeUndefined();
    expect(await open('p').conversion!(next)).toContain(NEW_DISCRETES);
    expect((await open('p').load())!.revision).toBe(got.revision);
    const revision = await open('p').save(next, got.revision);
    expect([await formatOf('p'), await formatOf('other')]).toEqual([6, plain]);
    const back = (await open('p').load())!;
    expect(back.project.mappings).toEqual(next.mappings);
    expect(await open('p').conversion!(back.project)).toBeUndefined();
    await open('p').save(got.project, revision);
    expect(await formatOf('p')).toBe(6);
  });

  it('gives a project to a folder and takes it from one, to the letter', async () => {
    const done = commit(both);
    await open('copy').save(done, EMPTY);
    const got = (await open('copy').load())!.project;
    await save(got);
    const back = await load();
    expect([back.mappings, checksum(back.committed), back.history]).toEqual([done.mappings, checksum(done.committed), done.history]);
    // The same with the command Copy Project, which reads the copy back.
    await copyProject(repo(), open('copied'));
    const copied = (await open('copied').load())!.project;
    expect([copied.mappings, checksum(copied.committed), await formatOf('copied')]).toEqual([done.mappings, checksum(done.committed), 6]);
  });
});

describe.skipIf(!there)('version 0.0.30', () => {
  let work: string;
  let old: { json: any; pg: any };
  beforeAll(async () => {
    work = mkdtempSync(join(tmpdir(), 'icd-030-'));
    mkdirSync(join(work, 'v'));
    writeFileSync(join(work, 'v.tar'), execFileSync('git', ['archive', RELEASED, 'src', 'package.json'], { cwd: ROOT, maxBuffer: 1e9 }));
    execFileSync('tar', ['-xf', join(work, 'v.tar'), '-C', join(work, 'v')]);
    const { build } = await import('esbuild');
    const load = async (file: string) => {
      const out = join(work, `${file}.cjs`);
      await build({ entryPoints: [join(work, 'v/src/storage', `${file}.ts`)], outfile: out, bundle: true, platform: 'node', format: 'cjs', nodePaths: [join(ROOT, 'node_modules')], logLevel: 'error', logOverride: { 'import-is-undefined': 'silent' } });
      return createRequire(__filename)(out) as any;
    };
    old = { json: (await load('jsonRepository')).JsonRepository, pg: (await load('postgresRepository')).PostgresRepository };
  }, 60_000);
  afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 5 }));

  it('opens and saves a folder without one, and refuses one with it and leaves it alone', async () => {
    await save(base);
    const seen = await new old.json(dir).load();
    expect(seen.project).toBeTruthy();
    await save(both);
    const files = readFolder(dir);
    await expect(new old.json(dir).load()).rejects.toThrow(/format 6.*newer version/);
    await expect(new old.json(dir).save(seen.project, seen.revision)).rejects.toThrow(/format 6.*newer version/);
    expect(readFolder(dir)).toEqual(files);
  });

  it('refuses a folder with blocks of software, also one that it had open before, and leaves it alone', async () => {
    await save(base);
    const seen = await new old.json(dir).load();
    await save(withBlocks(base));
    const files = readFolder(dir);
    await expect(new old.json(dir).load()).rejects.toThrow(/format 7.*newer version/);
    await expect(new old.json(dir).save(seen.project, seen.revision)).rejects.toThrow(/format 7.*newer version/);
    expect(readFolder(dir)).toEqual(files);
  });

  it('refuses every journal with number 6, for either reason, and this version finishes them', async () => {
    const withTarget = addTarget(base, { key: 'sil', name: 'SIL', kind: 'software', names: 'lru' });
    const listed = (p: Project) => made(setSymbolList(p, { id: withTarget.id!, file: 'b.csv', read: '2026-01-02', symbols: [{ name: 'a' }] })).project;
    const start = withTarget.project!;
    const cases: [string, Project, Project, number][] = [
      ['the design', start, { ...start, nextRelease: '9' }, 5],
      ['integration data', base, start, 5],
      ['a list of names', start, listed(start), 6],
      ['the first variable of a discrete', start, name(start, 'x'), 6],
      ['such a variable and integration data', base, name(start, 'x'), 6],
      ['both', start, listed(name(start, 'x')), 6],
      ['integration data in a folder of format 6', name(base, 'x'), name(start, 'x'), 6],
    ];
    for (const [what, was, next, number] of cases) {
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir);
      await save(was);
      const got = (await repo().load())!;
      const before = readFolder(dir);
      let journal = '';
      await checked(jsonRepository(dir, { replace: async (file: string, text: string) => { journal ||= readFileSync(join(dir, JOURNAL), 'utf8'); await replaceFile(file, text); } })).save({ ...next, lastChanged: got.project.lastChanged }, got.revision);
      const after = readFolder(dir);
      expect([what, JSON.parse(journal).format]).toEqual([what, number]);
      // As a save that the program did not live to finish.
      writeFolder(dir, before);
      writeFileSync(join(dir, JOURNAL), journal);
      if (number === 6) {
        await expect(new old.json(dir).load(), what).rejects.toThrow(/newer version/);
        expect(readFileSync(join(dir, JOURNAL), 'utf8')).toBe(journal);
      }
      expect((await repo().load())!.warning).toBeUndefined();
      expect([what, readFolder(dir)]).toEqual([what, after]);
    }
  }, 60_000);

  it('refuses a project in a database with one, and opens the others', async () => {
    const [, start] = servers[0];
    const server = await start();
    try {
      const c = await server.connect(); await setUpTables(c); c.close();
      const open = (n: string) => checked(postgresRepository(n, { connect: () => server.connect(), user: 'me' }));
      await open('with').save(both, EMPTY);
      await open('without').save(base, EMPTY);
      await open('blocks').save(withBlocks(base), EMPTY);
      const from = (n: string) => new old.pg(n, { connect: () => server.connect(), user: 'old' });
      await expect(from('with').load()).rejects.toThrow(/format 6.*newer version/);
      await expect(from('blocks').load()).rejects.toThrow(/format 7.*newer version/);
      expect((await from('without').load()).project).toBeTruthy();
    } finally { await server.stop(); }
  }, 60_000);
});
