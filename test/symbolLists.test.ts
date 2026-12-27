// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli/run';
import { JOURNAL, replaceFile } from '../src/storage/jsonRepository';
import { setUpTables, type Connection } from '../src/storage/postgresRepository';
import { SCHEMA } from '../src/storage/postgresTables';
import { ConflictError, EMPTY } from '../src/storage/repository';
import { cellReader } from '../src/webview/lib/bindings/cells';
import { columnOfTarget } from '../src/webview/lib/bindings/columns';
import { integrationChecksum } from '../src/webview/lib/bindings/data';
import { addConfiguration, addTarget, changeTarget, removeSymbolList, removeTarget, setSymbolList, takeBack } from '../src/webview/lib/bindings/edit';
import { findIn, endpointRows, listStanding } from '../src/webview/lib/bindings/endpointPage';
import { connectionPlan } from '../src/webview/lib/bindings/plan/build';
import { resolve } from '../src/webview/lib/bindings/resolve';
import { pathRows } from '../src/webview/lib/bindings/rows';
import { closest, judge, listed, readSymbols } from '../src/webview/lib/bindings/symbols';
import { withWords } from '../src/webview/lib/changes';
import { designSum, mergeProjects } from '../src/webview/lib/commits';
import { conflictId } from '../src/webview/lib/diff';
import { sampleProject } from '../src/webview/model/sample';
import type { ListedSymbol, Project, SymbolList } from '../src/webview/model/types';
import { folderOf, scratch } from './cliFolder';
import { readFolder, writeFolder } from './folder';
import { made, seeded } from './integrationFixture';
import { servers, type Server } from './postgresServer';
import { checked, jsonRepository, postgresRepository, toFiles } from './present';

/* The names that the software of an endpoint really has (issue 339). */

const READ = '2026-12-26T10:00:00.000Z';
const listOf = (id: string, symbols: ListedSymbol[], file = 'build_42.csv'): SymbolList => ({ id, file, read: READ, symbols });
const withList = (p: Project, id: string, symbols: ListedSymbol[]) => made(setSymbolList(p, listOf(id, symbols))).project;

describe('reading a file', () => {
  it('takes headings in any order and case, and any of three separators', () => {
    for (const text of ['Name,TYPE,Access\na,float32,r\n', '\uFEFFACCESS;name;type\r\nro;a;float32\r\n', 'type\tname\taccess\nfloat32\ta\tread-only\n']) {
      expect(readSymbols(text)).toEqual({ symbols: [{ name: 'a', type: 'float32', access: 'read' }], problems: [] });
    }
    expect(readSymbols('name\na\n')).toEqual({ symbols: [{ name: 'a' }], problems: [] });
  });

  it('knows the usual words for access, and reports the others', () => {
    const words: [string, string][] = [['read', 'read'], ['R', 'read'], ['Read Only', 'read'], ['write', 'write'], ['w', 'write'], ['rw', 'both'], ['read/write', 'both'], ['both', 'both']];
    const got = readSymbols(`name,access\n${words.map(([w], i) => `n${i},${w}`).join('\n')}\nx,maybe\n`);
    expect(got.symbols.map((x) => x.access)).toEqual([...words.map(([, a]) => a), undefined]);
    expect(got.problems).toEqual([{ row: 10, why: 'x: the access "maybe" is not known. It counts as not stated. Use read, write or both.' }]);
  });

  it('reports a name that is there twice or missing, and refuses a file without names', () => {
    const got = readSymbols('name,type\na,int8\n\na,int16\n,int8\n');
    expect(got.symbols).toEqual([{ name: 'a', type: 'int8' }]);
    expect(got.problems.map((x) => x.row)).toEqual([4, 5]);
    expect(readSymbols('symbol,type\na,b\n').refused).toMatch(/column "name"/);
    expect(readSymbols('name,type\n').refused).toMatch(/no name/);
    expect(readSymbols('name\n"a\n').refused).toMatch(/never closed/);
  });

  it('takes odd files without harm', () => {
    // A word that every object has, a formula as a spreadsheet writes it, quotes and a separator inside them.
    const got = readSymbols('"name";"type";"access"\r\n"a;""b"" ";float32;constructor\r\n\'=x;int8;w\r\n__proto__;;\r\n"c\u0007";;\r\n"caf\uFFFD";;\r\n"d\ne";;');
    expect(got.symbols).toEqual([{ name: 'a;"b"', type: 'float32' }, { name: '=x', type: 'int8', access: 'write' }, { name: '__proto__' }]);
    expect(got.problems.map((x) => x.row)).toEqual([2, 5, 6, 7]);
    expect(readSymbols('n\0a\0m\0e\0').refused).toMatch(/UTF-8/);
    expect(readSymbols('\u007fELF\u0002\u0001').refused).toMatch(/column "name"/);
    expect(readSymbols('').refused).toBeDefined();
  });
});

describe('one variable against a list', () => {
  const list = listOf('ICD-TGT-0001', [{ name: 'a.b', type: 'REAL32', access: 'read' }, { name: 'bus.ias' }, { name: 'bus[1].tas' }]);

  it('looks for the exact text, and then without the indices', () => {
    expect(listed(list, 'bus[1].tas')?.name).toBe('bus[1].tas');
    expect(listed(list, 'bus[3].ias')?.name).toBe('bus.ias');
    expect(listed(list, 'bus[2].tas')).toBeUndefined();
    expect(listed(list, 'A.B')).toBeUndefined();
  });

  it('says what is wrong', () => {
    const codes = (name: string, type?: string, written = false) => judge(list, [name], type, written).map((x) => x.code);
    expect(codes('a.b', 'float')).toEqual([]);
    expect(codes('a.b', 'float32_t', true)).toEqual(['name-read-only']);
    expect(codes('a.b', 'uint8')).toEqual(['name-type-differs']);
    expect(codes('a.c')).toEqual(['name-not-listed']);
    expect(codes('bus.ias', 'uint8', true)).toEqual([]);
    expect(judge(list, ['gone', 'a.b'], undefined, false)).toEqual([]);
  });

  it('says nothing where the list cannot tell', () => {
    const own = listOf('t', [{ name: 'adc', type: 'AdcBus' }, { name: 'eng.rpm', type: 'float32[4]', access: 'read' }, { name: 'eng.n', type: 'int16' }, { name: 'a[1].b' }, { name: 'speed', type: 'Knots_T' }, { name: 'flat', type: 'float32' }]);
    const codes = (name: string, type?: string, written = false) => judge(own, [name], type, written).map((x) => x.code);
    // A structure that is not taken apart, and one that is named as a whole.
    expect(codes('adc.ias', 'float32', true)).toEqual([]);
    expect(codes('adc.bus[2].ias')).toEqual([]);
    expect(codes('eng')).toEqual([]);
    // Its members are there, or it can have none.
    expect(codes('eng.egt')).toEqual(['name-not-listed']);
    expect(codes('flat.x')).toEqual(['name-not-listed']);
    // One of two indices, the type of an element, and a type that only the software knows.
    expect(codes('a[1].b[2]')).toEqual([]);
    expect(codes('a[2].b[2]')).toEqual(['name-not-listed']);
    expect(codes('eng.rpm[2]', 'float32')).toEqual([]);
    expect(codes('eng.rpm[2]', 'float64', true)).toEqual(['name-read-only', 'name-type-differs']);
    expect(codes('speed', 'float32')).toEqual([]);
    expect(listed(own, `x${'[1]'.repeat(40)}`)).toBeUndefined();
    // A name that differs in case only is another one, and the closest.
    expect(codes('ENG.N')).toEqual(['name-not-listed']);
    expect(closest(own, 'ENG.N')[0]).toBe('eng.n');
  });

  it('gives the three nearest names', () => {
    const many = listOf('t', ['adc.ias', 'adc.tas', 'adc.cas', 'adc.altitude', 'eng.rpm'].map((name) => ({ name })));
    expect(closest(many, 'adc.iaz')).toEqual(['adc.ias', 'adc.tas', 'adc.cas']);
    expect(closest(many, 'ENG.RPM ')).toEqual(['eng.rpm']);
    expect(closest(many, 'zzzzzzzzzzzz')).toEqual([]);
  });
});

/** A HIL and a recorder with names on their paths, run by a configuration. */
function start() {
  const hil = made(addTarget(sampleProject(), { key: 'hil', name: 'Bench HIL', kind: 'software', names: 'lru' }, seeded()));
  const fti = made(addTarget(hil.project, { key: 'fti', name: 'Recorder', kind: 'observer', names: 'target' }, seeded(100)));
  let p = fti.project;
  const name = (target: string, device: string, signal: string, path: string, type?: string) => {
    const column = columnOfTarget(p, target)!;
    // A name of a recorder is one channel, so it goes on one path.
    for (const row of pathRows(p, device).filter((r) => r.signal.name === signal).slice(0, target === fti.id ? 1 : undefined)) {
      const here = () => pathRows(p, device).find((r) => r.key === row.key)!;
      const w = column.write(p, here(), 'path', path); if (w.refused !== undefined) throw new Error(`${device} ${signal}: ${w.refused}`); p = w.project;
      if (type) p = column.write(p, here(), 'type', type).project!;
    }
  };
  name(hil.id, 'ADC-1', '[Mach]', 'adc.mach', 'float32');
  name(hil.id, 'ADC-1', '[Calibrated Airspeed]', 'adc.cas[0]', 'float32');
  name(hil.id, 'FCC-A', '[Mach]', 'fcc.mach_in', 'float32');
  name(fti.id, 'ADC-1', '[Mach]', 'REC_MACH');
  const c = made(addConfiguration(p, { name: 'All HIL', default: hil.id, lrus: {}, observers: [fti.id] }, seeded(500)));
  const symbols: ListedSymbol[] = [{ name: 'adc.mach', type: 'uint8' }, { name: 'fcc.mach_in', access: 'read' }, { name: 'fcc.mach_inn' }];
  return { p: c.project, hil: hil.id, fti: fti.id, all: c.id, symbols };
}

describe('in the resolver, the cells and the plan', () => {
  const { p, hil, fti, all, symbols } = start();
  const q = withList(withList(p, hil, symbols), fti, [{ name: 'other' }]);
  const found = resolve(q, q, all).diagnostics.filter((d) => d.name !== undefined);

  it('warns, and never says that the connections are not ready for it', () => {
    // One for each path that has the name.
    expect(found.map((d) => `${d.target === hil ? 'HIL' : 'rec'} ${d.level} ${d.code} ${d.name}`).sort()).toEqual([
      'HIL warning name-not-listed adc.cas[0]', 'HIL warning name-not-listed adc.cas[0]', 'HIL warning name-read-only fcc.mach_in',
      'HIL warning name-type-differs adc.mach', 'HIL warning name-type-differs adc.mach', 'rec warning name-not-listed REC_MACH',
    ]);
    expect(found.find((d) => d.name === 'REC_MACH')!.observer).toBe(true);
    expect(resolve(q, q, all).ready).toBe(resolve(p, p, all).ready);
    expect(resolve(p, p, all).diagnostics.some((d) => d.name !== undefined)).toBe(false);
  });

  it('marks the cell, with and without a configuration, and for a recorder', () => {
    for (const config of [all, undefined]) {
      const column = columnOfTarget(q, hil)!;
      const of = cellReader(q, [column], config);
      const cells = q.devices.flatMap((d) => pathRows(q, d.id)).map((r) => of(r, column)).filter((x) => x.path);
      const note = Object.fromEntries(cells.map((x) => [x.path, x.note]));
      expect(note['adc.cas[0]']).toBe('not in the list of names');
      expect(cells.find((x) => x.path === 'fcc.mach_in')!.say).toBeDefined();
    }
    const column = columnOfTarget(q, fti)!;
    const of = cellReader(q, [column]);
    expect(q.devices.flatMap((d) => pathRows(q, d.id)).map((r) => of(r, column)).find((x) => x.path === 'REC_MACH')!.note).toBe('not in the list of names');
  });

  it('counts for the preview and for Status', () => {
    const column = columnOfTarget(q, hil)!;
    expect(listStanding(p, column, listOf(hil, symbols))).toEqual({ variables: 3, found: 2, missing: 1, readOnly: 1, type: 1 });
    expect(findIn(q, column, endpointRows(q, column), cellReader(q, [column]), undefined).counts.list).toBe(3);
  });

  it('says in the plan what was checked, and "not checked" without a list', () => {
    expect(connectionPlan(p, all).plan).toMatchObject({ symbols: 'not checked' });
    expect(connectionPlan(p, all).plan).not.toHaveProperty('symbolLists');
    // A reader of the same formatVersion finds the old field as it was, and the new one beside it.
    const { symbolLists: said, symbols: old, formatVersion } = connectionPlan(withList(p, hil, symbols), all).plan;
    expect([old, formatVersion]).toEqual(['not checked', connectionPlan(p, all).plan.formatVersion]);
    expect(said).toEqual([
      { target: hil, checked: true, list: { file: 'build_42.csv', read: READ, names: 3 }, wrong: expect.arrayContaining([expect.objectContaining({ code: 'name-read-only', name: 'fcc.mach_in' })]) },
      { target: fti, checked: false },
    ]);
    expect(integrationChecksum(q)).not.toBe(integrationChecksum(p));
  });

  it('shows the same on the command line', async () => {
    const folder = folderOf(q);
    const out = join(scratch(), 'plan.json');
    const args = ['connections', folder, '--configuration', all, '--out', out];
    const text = await run(args);
    expect(JSON.stringify(text)).toContain('checked against build_42.csv, read on 2026-12-26, 3 names. 5 findings.');
    const data = await run([...args, '--json']);
    expect(JSON.stringify(data)).toContain('name-read-only');
    expect(JSON.parse(readFileSync(out, 'utf8')).symbolLists).toHaveLength(2);
    rmSync(folder, { recursive: true, force: true });
  });

  it('keeps the list of a retired endpoint and leaves it with the deleted one, and changes no design', () => {
    expect(designSum(q)).toBe(designSum(p));
    // Taking an endpoint back takes its list along, both ways.
    const saved = withList(made(addTarget(p, { key: 'x', name: 'X', kind: 'software', names: 'lru' }, seeded(700))).project, hil, symbols);
    const x = saved.targets!.find((t) => t.key === 'x')!.id;
    const both = withList(saved, x, symbols);
    const deleted = made(removeTarget(both, x)).project;
    expect(takeBack(deleted, both, 'symbolLists', x).refused).toMatch(/endpoint was removed/);
    expect(made(takeBack(deleted, both, 'targets', x)).project.symbolLists).toEqual(both.symbolLists);
    expect(made(takeBack(both, p, 'targets', x)).project.symbolLists!.map((l) => l.id)).toEqual([hil]);
    expect(made(takeBack(both, saved, 'symbolLists', x)).project.symbolLists!.map((l) => l.id)).toEqual([hil]);
    const retired = made(changeTarget(q, hil, { retired: true })).project;
    expect(retired.symbolLists).toHaveLength(2);
    const fresh = made(addTarget(p, { key: 'sil', name: 'SIL', kind: 'software', names: 'lru' }, seeded(900)));
    const listedOnce = withList(fresh.project, fresh.id, symbols);
    expect(made(removeTarget(listedOnce, fresh.id)).project.symbolLists).toBeUndefined();
    expect(removeSymbolList(p, hil).refused).toMatch(/not there/);
    expect(setSymbolList({ ...p, integrationNewer: 9 }, listOf(hil, symbols)).refused).toMatch(/newer version/);
    expect(setSymbolList(p, listOf(hil, symbols, 'C:\\builds\\x.csv')).project!.symbolLists![0].file).toBe('x.csv');
  });
});

describe('two people at the same time', () => {
  const { p, hil, fti, symbols } = start();
  const one = made(setSymbolList(p, listOf(hil, symbols, 'one.csv'))).project;
  const two = made(setSymbolList(p, listOf(hil, [{ name: 'adc.mach' }, { name: 'only.two' }], 'two.csv'))).project;
  const files = (x: Project) => x.symbolLists?.map((l) => l.file);

  it('asks which list of one endpoint is kept, and never mixes the names of two', () => {
    for (const before of [p, made(setSymbolList(p, listOf(hil, [{ name: 'adc.mach' }, { name: 'old' }], 'old.csv'))).project]) {
      const { conflicts } = mergeProjects(before, one, two);
      expect(conflicts.map(conflictId)).toEqual([`symbolLists/${hil}`]);
      for (const [side, want] of [['local', one], ['disk', two]] as const) expect(mergeProjects(before, one, two, { [`symbolLists/${hil}`]: side }).merged.symbolLists).toEqual(want.symbolLists);
      const [said] = withWords(before, conflicts[0], [one, two]).said;
      expect(said).toMatchObject({ path: ['List of names', 'Bench HIL'], local: '3 names from one.csv, read on 2026-12-26', disk: '2 names from two.csv, read on 2026-12-26' });
    }
  });

  it('keeps the lists of two endpoints, and says when an endpoint was deleted beside its list', () => {
    const other = withList(p, fti, symbols);
    const got = mergeProjects(p, one, other);
    expect(got.conflicts).toEqual([]);
    expect(got.merged.symbolLists).toHaveLength(2);
    const fresh = made(addTarget(p, { key: 'sil', name: 'SIL', kind: 'software', names: 'lru' }, seeded(900)));
    const gone = mergeProjects(fresh.project, withList(fresh.project, fresh.id, symbols), made(removeTarget(fresh.project, fresh.id)).project);
    expect(files(gone.merged)).toBeUndefined();
    expect(gone.notes.join()).toContain('The list of names of SIL is not kept');
  });

  it('replaces 50 000 names beside the edit of someone else quickly', () => {
    const many = (at: number) => Array.from({ length: 50_000 }, (_, i) => ({ name: `adc.group${i % 40}.signal_${i + at}`, type: 'float32' }));
    const text = `name,type\n${many(0).map((x) => `${x.name},${x.type}`).join('\n')}`;
    const began = performance.now();
    const before = withList(p, hil, readSymbols(text).symbols);
    const mine = withList(before, hil, many(20_000));
    const got = mergeProjects(before, mine, { ...before, nextRelease: '9' });
    expect(got.conflicts).toEqual([]);
    expect(got.merged.symbolLists).toEqual(mine.symbolLists);
    expect(closest(mine.symbolLists![0], 'adc.group1.signal_4I')).toHaveLength(3);
    expect(performance.now() - began).toBeLessThan(5000);
  });
});

describe('in a folder', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-symbols-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const repo = () => jsonRepository(dir);
  const save = async (x: Project) => { const had = await repo().load(); return repo().save(x, had?.revision ?? EMPTY); };
  const marker = () => readFolder(dir)['integration/integration.json'];
  const { p, hil, symbols } = start();

  it('is saved and reopened, one name on a line, and only then gets format 3', async () => {
    await save(p);
    expect(JSON.parse(marker()).format).toBeLessThan(3);
    const before = toFiles((await repo().load())!.project);
    const q = withList(withList(p, hil, symbols), 'ICD-TGT-0001', [{ name: 'x', access: 'both' }]);
    await save(q);
    expect(JSON.parse(marker())).toEqual({ format: 3 });
    expect(readFolder(dir)[`integration/symbols/${hil}.json`].split('\n')[1]).toBe('{ "name": "adc.mach", "type": "uint8" },');
    const got = (await repo().load())!;
    expect(got.warning).toBeUndefined();
    expect(got.project.symbolLists).toEqual(q.symbolLists);
    // Without a list again, every other file is as it was, to the byte. The number does not go back.
    await save(removeSymbolList(removeSymbolList(got.project, hil).project!, 'ICD-TGT-0001').project!);
    const after = toFiles((await repo().load())!.project);
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    for (const name of Object.keys(before)) if (name !== 'integration/integration.json') expect(after[name]).toBe(before[name]);
    expect(JSON.parse(marker())).toEqual({ format: 3 });
  });

  it('leaves a project without a list as it was, and one of a newer format alone', async () => {
    const plain = sampleProject();
    expect(Object.keys(toFiles(plain)).some((n) => n.startsWith('integration/'))).toBe(false);
    await save(withList(p, hil, symbols));
    writeFileSync(join(dir, 'integration/integration.json'), '{ "format": 4 }\n');
    const got = (await repo().load())!;
    expect(got.project.integrationNewer).toBe(4);
    expect(got.project.symbolLists).toBeUndefined();
    await repo().save({ ...got.project, nextRelease: '9' }, got.revision);
    expect(readFolder(dir)[`integration/symbols/${hil}.json`]).toContain('adc.mach');
  });

  it('marks the journal of a save with a list, so that 0.0.30 refuses the folder and does not leave the save half done', async () => {
    await save(p);
    const before = toFiles((await repo().load())!.project);
    const got = (await repo().load())!;
    const q = withList(got.project, hil, symbols);
    let journal = '';
    const stopping = jsonRepository(dir, { replace: async (file: string, text: string) => { journal ||= readFileSync(join(dir, JOURNAL), 'utf8'); await replaceFile(file, text); } });
    await stopping.save(q, got.revision);
    expect(JSON.parse(journal).format).toBe(6);
    // As a save that the program did not live to finish.
    writeFolder(dir, before);
    rmSync(join(dir, 'integration/symbols'), { recursive: true });
    writeFileSync(join(dir, JOURNAL), journal);
    const done = (await repo().load())!;
    expect(done.warning).toBeUndefined();
    expect(done.project.symbolLists).toEqual(q.symbolLists);
  });

  it('says which list has no endpoint, after a Git merge', async () => {
    await save(withList(p, hil, symbols));
    const stray = 'integration/symbols/ICD-TGT-999999.json';
    writeFileSync(join(dir, stray), readFolder(dir)[`integration/symbols/${hil}.json`].replace(hil, 'ICD-TGT-999999'));
    const got = (await repo().load())!;
    expect(got.warning).toContain(`${stray} is the list of names of an endpoint that is not in the project`);
  });

  it('reads, saves and checks 10 000 names quickly', async () => {
    const many: ListedSymbol[] = Array.from({ length: 10_000 }, (_, i) => ({ name: `adc.group${i % 40}.signal_${i}`, type: 'float32', access: 'read' }));
    const text = `name,type,access\n${many.map((x) => `${x.name},${x.type},r`).join('\n')}\n`;
    const times: Record<string, number> = {};
    const time = async <T,>(what: string, work: () => T | Promise<T>) => { const at = performance.now(); const out = await work(); times[what] = Math.round(performance.now() - at); return out; };
    const got = await time('parse', () => readSymbols(text));
    expect(got.symbols).toEqual(many);
    const q = await time('take', () => withList(p, hil, got.symbols));
    await time('preview', () => listStanding(p, columnOfTarget(p, hil)!, listOf(hil, got.symbols)));
    await time('save', () => save(q));
    const back = await time('open', () => repo().load());
    expect(back!.project.symbolLists![0].symbols).toHaveLength(10_000);
    await time('check', () => resolve(q, q, q.configurations!.at(-1)!.id));
    expect(await time('closest', () => closest(q.symbolLists![0], 'adc.group1.signal_4I'))).toHaveLength(3);
    process.stdout.write(`10 000 names, ms ${JSON.stringify(times)}\n`);
    for (const ms of Object.values(times)) expect(ms).toBeLessThan(5000);
  });
});

describe.each(servers)('in a database, on %s', (_name, start_) => {
  let server: Server;
  let c: Connection;
  beforeAll(async () => { server = await start_(); c = await server.connect(); await setUpTables(c); }, 60_000);
  afterAll(async () => { c?.close(); await server?.stop(); });

  it('is a row of its own, raises the format while it is there, and comes back', async () => {
    const { p, hil, symbols } = start();
    const open = () => checked(postgresRepository('lists', { connect: () => server.connect(), user: 'me', pollMs: 10 }));
    const rows = async () => (await server.sql(`select kind, id, data::text as data from ${SCHEMA}.integration_records order by kind, id`)).map((r) => ({ ...r }));
    const format = async () => JSON.parse((await rows()).find((r) => r.kind === 'format')!.data as string).format;
    const first = await open().save(p, EMPTY);
    const had = await format();
    expect(had).toBeLessThan(3);
    const without = await rows();
    const q = withList(p, hil, symbols);
    const second = await open().save(q, first);
    expect(await format()).toBe(3);
    expect((await rows()).filter((r) => r.kind === 'symbolList').map((r) => r.id)).toEqual([hil]);
    const back = (await open().load())!;
    expect(back.project.symbolLists).toEqual(q.symbolLists);
    expect(back.revision).toBe(second);
    // Two people at once: one takes the last list out, the other puts one in. Only one of them is written, whole.
    const [out, more] = [removeSymbolList(back.project, hil).project!, withList(back.project, 'ICD-TGT-0001', symbols)];
    const did = await Promise.allSettled([open().save(out, second), open().save(more, second)]);
    expect(did.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((did.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);
    const lists = (await rows()).filter((r) => r.kind === 'symbolList').length;
    expect([await format() === 3, lists]).toEqual(did[0].status === 'fulfilled' ? [false, 0] : [true, 2]);
    const now = (await open().load())!;
    const third = await open().save(q, now.revision);
    expect(third).toBe(second);
    // So that the project can still be made governed.
    await open().save(removeSymbolList(back.project, hil).project!, second);
    expect(await rows()).toEqual(without);
  });
});
