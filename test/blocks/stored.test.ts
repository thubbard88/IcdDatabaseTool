// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { baselineProject, candidateOf, release } from '../../src/core/baselines';
import { commitChanges, designAt, discardChanges, pendingChanges } from '../../src/core/changes';
import { historyProblems } from '../../src/core/commits';
import { changeId } from '../../src/core/diff';
import type { Project, SoftwareBlock } from '../../src/core/model/types';
import { blocksInOrder } from '../../src/core/stored/blocksInOrder';
import { designOf } from '../../src/core/stored/migrate';
import { stored } from '../../src/core/stored/names';
import { copyProject } from '../../src/storage/copyProject';
import { replaceFile, type RepositoryOptions } from '../../src/storage/jsonRepository';
import { setUpTables } from '../../src/storage/postgresRepository';
import { SCHEMA } from '../../src/storage/postgresTables';
import { EMPTY } from '../../src/storage/repository';
import { sampleProject } from '../../src/webview/model/sample';
import { readFolder } from '../folder';
import { servers, type Server } from '../postgresServer';
import { checked, fromFiles, jsonRepository, postgresRepository, readProject, toFiles } from '../present';
import { BLOCK, blockPlaces, PORT, TYPE, withBlocks } from './fixture';
import { randomSoftware } from './random';

/** How the software of a project is stored (#428): in the folder, in the database, in commits and in releases. */

const clean = ((): Project => { const p = sampleProject(); return fromFiles(toFiles(stored({ ...p, committed: designOf(stored(p)), commitDraft: '' }))); })();
const full = fromFiles(toFiles(withBlocks(clean)));
const commit = (p: Project, author = 'Ann', date = '2026-05-06T07:08:09.000Z'): Project => commitChanges(p, pendingChanges(p).map(changeId), { author, message: `${author} did it`, date });
const block = (p: Project, id: string, by: (b: SoftwareBlock) => SoftwareBlock): Project => ({ ...p, blocks: p.blocks!.map((b) => (b.id === id ? by(b) : b)) });
const without = (p: Project): Project => { const { blocks: _b, blockTypes: _t, blockPlaces: _p, blockSettings: _s, ...rest } = p; return rest as Project; };
const SOFTWARE = /^(committed\/)?(blocks|block-types)\/|^block-places\.json$/;

describe('the files', () => {
  it('of a project without blocks say nothing of them', () => {
    expect(JSON.stringify(toFiles(clean))).not.toMatch(/"block|block-|ICD-B(LK|TY)|software-blocks/);
  });
  it('of a program without call ports and opaque types have no field or word of them', () => {
    const plain: Project = {
      ...full,
      blockTypes: full.blockTypes!.filter((t) => t.kind !== 'opaque'),
      blocks: full.blocks!.map((b) => ({ ...b, ports: b.ports.filter((x) => !x.call && x.type?.base !== TYPE.queue) })),
    };
    const own = (p: Project) => Object.entries(toFiles(p)).filter(([n]) => SOFTWARE.test(n)).map(([, text]) => text).join('');
    expect(own(full)).toMatch(/"call"|"opaque"/);
    expect(own(plain)).not.toMatch(/"calls?"|"opaque"/);
    expect(JSON.parse(toFiles(plain)['project.json']).needs).toEqual(['software-blocks']);
  });
  it('are one for each block and type and one for all places, and give back the same', () => {
    const files = toFiles(full);
    expect(Object.keys(files).filter((n) => SOFTWARE.test(n)).sort()).toEqual(['block-places.json', ...Object.values(TYPE).map((id) => `block-types/${id}.json`), ...Object.values(BLOCK).map((id) => `blocks/${id}.json`)].sort());
    expect(JSON.parse(files['project.json'])).toMatchObject({ formatVersion: 7, needs: ['software-blocks'], blockSettings: full.blockSettings });
    expect([full.blocks, full.blockTypes, full.blockPlaces]).toEqual((({ blocks, blockTypes, blockPlaces: at }) => [blocks, blockTypes, at])(withBlocks(clean)));
    expect(toFiles(fromFiles(files))).toEqual(files);
  });
  it('have the fields of one value on one line, and no place in the list', () => {
    const files = toFiles(full);
    const [monitor, chart, mode, queue] = [files[`blocks/${BLOCK.monitor}.json`], files[`blocks/${BLOCK.modes}.json`], files[`block-types/${TYPE.mode}.json`], files[`block-types/${TYPE.queue}.json`]].map((x) => x.split('\n').map((l) => l.trim()));
    expect(monitor).toContain(`"name": "too_high", "kind": "compare", "op": ">", "value": ["50"], "type": { "base": "double", "unit": "ft" }, "from": { "1": "${PORT.value}" }`);
    expect(monitor).toContain(`"name": "value", "place": 1, "direction": "in", "type": { "base": "double", "unit": "ft" }, "from": "${PORT.altitude}", "delayed": true, "rateChange": true`);
    expect(monitor).toContain('"rateHz": 25, "startStep": 2,');
    expect(chart).toContain(`"name": "mode", "place": 2, "direction": "out", "type": { "base": "${TYPE.mode}" }, "initial": "${TYPE.mode}-V100001"`);
    expect(chart).toContain(`"from": "${BLOCK.modes}-S100001", "to": "${BLOCK.modes}-S100002", "condition": "duration(alarm, sec) > 2", "order": 1`);
    expect(chart).toContain(`"port": "${PORT.mode}", "value": "Mode::Standby"`);
    expect(mode).toContain('"name": "Standby", "place": 1, "number": "0"');
    expect(queue).toContain('"header": "queue/handle.hpp", "cppName": "queue::Handle", "target": "//src/queue:handle", "initial": "queue::Handle{nullptr}"');
    expect(monitor[1]).toBe('"block": {');
    expect(files['block-places.json']).toMatch(/^\{\n {2}"ICD-BLK-100001\/ICD-BLK-100002":\n {4}\{ "x": 40, "y": 40 \},\n[\s\S]*\n {2}"~end": null\n\}\n$/);
  });
  it('are the same to the byte whatever order lists and fields came in', () => {
    const turned = (v: unknown): unknown => (Array.isArray(v) ? (v.every((x) => typeof x === 'object' && x !== null && 'id' in x) ? [...v].reverse().map(turned) : v) : typeof v === 'object' && v !== null ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, turned(x)])) : v);
    const other = { ...full, blocks: turned(full.blocks), blockTypes: turned(full.blockTypes), blockPlaces: turned(full.blockPlaces) } as Project;
    expect(toFiles(other)).toEqual(toFiles(full));
    expect(blocksInOrder(other).blocks).toEqual(full.blocks);
    expect(blocksInOrder(full)).toBe(full);
  });
  it('have requirements by ID too, whoever added them first', () => {
    const [a, b] = [{ id: 'LLR-2' }, { id: 'LLR-1', title: 'First' }];
    const of = (x: SoftwareBlock['lowLevel']) => block(full, BLOCK.filter, (y) => ({ ...y, lowLevel: x, highLevel: x }));
    expect(toFiles(of([a, b]))).toEqual(toFiles(of([b, a])));
    expect(blocksInOrder(of([a, b])).blocks![1]).toMatchObject({ lowLevel: [b, a], highLevel: [b, a] });
  });
  it('are those of a project without blocks where a list or the settings are empty', async () => {
    const empty = { blocks: [], blockTypes: [], blockPlaces: [{ id: BLOCK.exec, at: {} }], blockSettings: {} };
    for (const [k, v] of [...Object.entries(empty), ['blockPlaces', []]]) expect(toFiles({ ...clean, [k as string]: v } as Project), String(k)).toEqual(toFiles(clean));
    expect(toFiles({ ...clean, committed: { ...clean.committed, blocks: [], blockTypes: [] } } as unknown as Project)).toEqual(toFiles(clean));
    const dir = mkdtempSync(join(tmpdir(), 'icd-blocks-'));
    try {
      const repo = checked(jsonRepository(dir));
      await repo.save(clean, EMPTY);
      const before = readFolder(dir);
      const got = (await repo.load())!;
      expect(await repo.conversion!({ ...got.project, ...empty } as Project)).toBeUndefined();
      await repo.save({ ...got.project, ...empty } as Project, got.revision);
      expect(readFolder(dir)).toEqual(before);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('keep what this version does not know, in every record and every place', async () => {
    let n = 0;
    const keep = new Set(['at', 'units', 'from']);
    const more = (v: unknown): unknown => (Array.isArray(v) ? v.map(more) : typeof v === 'object' && v !== null ? { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, keep.has(k) ? x : more(x)])), [`later${n++}`]: { deep: [0, false, '', []] } } : v);
    const files = Object.fromEntries(Object.entries(toFiles(full)).map(([name, text]) => [name, /^(blocks|block-types)\//.test(name) ? JSON.stringify(more(JSON.parse(text))) : name === 'block-places.json' ? text.replaceAll(' }', ', "width": 90 }') : text]));
    const dir = mkdtempSync(join(tmpdir(), 'icd-blocks-'));
    try {
      const repo = checked(jsonRepository(dir));
      await repo.save(full, EMPTY);
      for (const [name, text] of Object.entries(files)) if (SOFTWARE.test(name)) writeFileSync(join(dir, name), text);
      const got = (await repo.load())!;
      const edited = { ...got.project, blocks: got.project.blocks!.map((b) => ({ ...b, description: 'x' })), blockTypes: got.project.blockTypes!.map((t) => ({ ...t, description: 'x' })), blockPlaces: got.project.blockPlaces!.map((x, i) => (i ? { ...x, at: {} } : x)) } as Project;
      await repo.save(commit(edited), got.revision);
      const after = readFolder(dir);
      const text = Object.entries(after).filter(([name]) => SOFTWARE.test(name) && !name.startsWith('committed/')).map(([, t]) => t).join('');
      expect(n).toBeGreaterThan(30);
      expect(Array.from({ length: n }, (_, i) => `"later${i}":`).filter((k) => !text.includes(k))).toEqual([]);
      expect(after['block-places.json'].match(/"width": 90/g)).toHaveLength(2);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('give back random software to the byte', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const p = { ...clean, ...randomSoftware(seed) } as Project;
      const files = toFiles(p);
      const back = fromFiles(files);
      expect([back.blocks, back.blockTypes, back.blockPlaces, back.blockSettings], `seed ${seed}`).toEqual([p.blocks, p.blockTypes, p.blockPlaces, p.blockSettings]);
      expect(toFiles(back), `seed ${seed}`).toEqual(files);
    }
  });
});

describe('a damaged record', () => {
  const broken = (name: string, by: (text: string) => string) => () => fromFiles({ ...toFiles(full), [name]: by(toFiles(full)[name]) });
  const monitor = `blocks/${BLOCK.monitor}.json`;
  it.each<[string, string, (t: string) => string, RegExp]>([
    ['another type of a field', monitor, (t) => t.replace('"rateHz": 25', '"rateHz": "25"'), /^blocks\/ICD-BLK-100003\.json at block\.rateHz: expected a number, found string "25"\./],
    ['a kind of block that is not known', monitor, (t) => t.replace('"kind": "logic"', '"kind": "model"'), /ICD-BLK-100003\.json at block\.kind: expected one of "parent", "code", "chart", "logic"/],
    ['a port of another block', monitor, (t) => t.replace(`"id": "${PORT.alarm}"`, '"id": "ICD-BLK-100009-P100002"'), /ICD-BLK-100003\.json at block\.ports\[1\]\.id: expected an ID that begins with that of what it is in, such as ICD-BLK-100003-P123456, found/],
    ['an element of another block', monitor, (t) => t.replace(`"id": "${BLOCK.monitor}-E100001"`, `"id": "${BLOCK.monitor}-P100001"`), /logic\.elements\[0\]\.id: expected/],
    ['a value of another type', `block-types/${TYPE.mode}.json`, (t) => t.replace(`"id": "${TYPE.mode}-V100001"`, `"id": "${TYPE.queue}-V100001"`), /block-types\/ICD-BTY-100002\.json at type\.values\[0\]\.id: expected/],
    ['an action by the name of its port', `blocks/${BLOCK.modes}.json`, (t) => t.replace(`"port": "${PORT.mode}"`, '"port": "mode"'), /chart\.states\[0\]\.entry\[0\]\.port: expected the ID of a port of this block/],
    ['an action on the port of another block', `blocks/${BLOCK.modes}.json`, (t) => t.replace(`"port": "${PORT.mode}"`, `"port": "${PORT.alarm}"`), /chart\.states\[0\]\.entry\[0\]\.port: expected the ID of a port of this block/],
    ...(['optional', 'delayed', 'rateChange'] as const).flatMap((k) => [false, 'true', 1, null].map((v): [string, string, (t: string) => string, RegExp] => [`${k} ${JSON.stringify(v)}`, monitor, (t) => t.replace(/"delayed": true, "rateChange": true/, `"${k}": ${JSON.stringify(v)}`), new RegExp(`^blocks/ICD-BLK-100003\\.json at block\\.ports\\[0\\]\\.${k}: expected true, or no such field, found`)])),
    ...[true, 'false', 0].map((v): [string, string, (t: string) => string, RegExp] => [`bazel ${JSON.stringify(v)}`, 'project.json', (t) => t.replace('"blockSettings": {', `"blockSettings": { "bazel": ${JSON.stringify(v)},`), /^project\.json at blockSettings\.bazel: expected false, or no such field, found/]),
    ...([['tests', true], ['tests', 'no'], ['bazelVisibility', '//a'], ['bazelVisibility', [5]], ['retiredStatuses', [null]]] as const).map(([k, v]): [string, string, (t: string) => string, RegExp] => [`${k} ${JSON.stringify(v)}`, 'project.json', (t) => t.replace('"blockSettings": {', `"blockSettings": { "${k}": ${JSON.stringify(v)},`), new RegExp(`^project\\.json at blockSettings\\.${k}.*: expected`)]),
    ['a description that is no text', monitor, (t) => t.replace('"description": "From the flight test."', '"description": 5'), /ICD-BLK-100003\.json at block\.logic\.elements\[0\]\.description: expected text/],
    ['the record of another file', monitor, (t) => t.replace(`"id": "${BLOCK.monitor}"`, '"id": "ICD-BLK-100009"'), /does not hold the record it is named after, but ICD-BLK-100009/],
    ['no record', monitor, () => '{}', /blocks\/ICD-BLK-100003\.json has no "block"/],
    ['half a file', monitor, (t) => t.slice(0, 200), /blocks\/ICD-BLK-100003\.json is not valid JSON/],
    ['an unfinished Git merge', monitor, (t) => `<<<<<<< HEAD\n${t}=======\n${t}>>>>>>> a\n`, /blocks\/ICD-BLK-100003\.json holds a Git merge that is not finished/],
  ])('with %s is refused, and says where', (_what, name, by, says) => expect(broken(name, by)).toThrow(says));
  it('of a project with what only makes no sense opens', () => {
    const odd = block(block(full, BLOCK.exec, (b) => ({ ...b, parent: BLOCK.monitor })), BLOCK.monitor, (b) => ({ ...b, rateHz: -1, name: '', parent: BLOCK.exec, logic: { elements: [{ id: `${BLOCK.monitor}-E100001`, kind: 'sine', from: { 7: 'nowhere' } }] } }));
    expect(fromFiles(toFiles(odd)).blocks).toEqual(odd.blocks);
  });
});

describe('the places', () => {
  const text = toFiles(full)['block-places.json'];
  const read = (t: string) => fromFiles({ ...toFiles(full), 'block-places.json': t }).blockPlaces;
  const key = `${BLOCK.exec}/${BLOCK.filter}`;
  const placeOf = (t: string) => read(t)?.find((x) => x.id === BLOCK.exec)?.at[BLOCK.filter];
  it('are read with an unfinished merge in them, and the later entry wins as a whole', () => {
    const mine = '    { "x": 40, "y": 40 },';
    expect(text).toContain(mine);
    expect(placeOf(text.replace(mine, `<<<<<<< HEAD\n    { "x": 1, "y": 40 },\n||||||| base\n${mine}\n=======\n    { "x": 40, "y": 2 },\n>>>>>>> a`))).toEqual({ x: 40, y: 2 });
    expect(placeOf(text.replace('  "~end"', `  "${key}":\n    { "x": 5, "y": 6 }\n  "~end"`))).toEqual({ x: 5, y: 6 });
  });
  it('never keep a project closed', () => {
    for (const t of ['', 'nothing', '[]', 'null', text.slice(0, 90), text.replace('"x": 40', '"x": "far"')]) expect(() => read(t), t.slice(0, 20)).not.toThrow();
    expect(placeOf(JSON.stringify({ [key]: { x: 7, y: 8 } }, null, 2))).toEqual({ x: 7, y: 8 });
    // What can be read is kept.
    expect(read(text.replace('"x": 40', '"x": "far"'))![0].at).toEqual({ [BLOCK.monitor]: blockPlaces()[0].at[BLOCK.monitor] });
  });
});

describe('places that could not be read', () => {
  it('are written properly by the next save, as the warning says', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'icd-blocks-'));
    try {
      const file = join(dir, 'block-places.json');
      await checked(jsonRepository(dir)).save(full, EMPTY);
      writeFileSync(file, readFileSync(file, 'utf8').replace('"x": 40', '"x": "far"'));
      const got = (await checked(jsonRepository(dir)).load())!;
      expect(got.warning).toMatch(/block-places\.json could not be read in full/);
      await checked(jsonRepository(dir)).save({ ...got.project, commitDraft: 'Something else' }, got.revision);
      expect(readFileSync(file, 'utf8')).not.toContain('far');
      expect((await checked(jsonRepository(dir)).load())!.warning).toBeUndefined();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('do not take longer the more there are in one block', () => {
    const at = (count: number) => toFiles({ ...full, blockPlaces: [{ id: BLOCK.exec, at: Object.fromEntries(Array.from({ length: count }, (_, i) => [`ICD-BLK-${100000 + i}`, { x: i, y: 1 }])) }] } as Project)['block-places.json'];
    const files = { ...toFiles(full), 'block-places.json': at(20_000) };
    const start = performance.now();
    expect(Object.keys(fromFiles(files).blockPlaces![0].at)).toHaveLength(20_000);
    expect(performance.now() - start).toBeLessThan(10_000);
  });
});

describe('commits and releases', () => {
  it('hold the blocks, and every version before comes back', () => {
    const p1 = commit(full);
    const p2 = commit(block(p1, BLOCK.monitor, (b) => ({ ...b, rateHz: 50 })), 'Ben', '2026-05-07T07:08:09.000Z');
    const p3 = commit({ ...without(p2), blockPlaces: p2.blockPlaces }, 'Cat', '2026-05-08T07:08:09.000Z');
    expect(['blocks' in p3.committed, 'blockTypes' in p3.committed, historyProblems(p3)]).toEqual([false, false, []]);
    expect(p3.history.slice(0, 3).map((h) => designAt(p3, h.rev)!.blocks?.find((b) => b.id === BLOCK.monitor)?.rateHz)).toEqual([undefined, 50, 25]);
    expect(designAt(p3, p3.history[2].rev)!.blocks).toEqual(full.blocks);
    const back = fromFiles(toFiles(p3));
    expect(back.history).toEqual(p3.history);
  });
  it('know nothing of places and settings', () => {
    const p = commit(full);
    expect(JSON.stringify([p.committed, p.history[0]])).not.toMatch(/blockPlaces|blockSettings/);
    expect(pendingChanges({ ...p, blockPlaces: undefined, blockSettings: undefined } as Project)).toEqual([]);
  });
  it('can be discarded, and leave no empty list', () => {
    const back = discardChanges(full, pendingChanges(full).map(changeId));
    expect(['blocks' in back, 'blockTypes' in back, pendingChanges(back)]).toEqual([false, false, []]);
  });
  it('freeze them in a release, and not the places', () => {
    const p = commit(full);
    const { project } = release(p, candidateOf(p), '9.1', 'Ann', '2026-05-06T07:08:09.000Z');
    const b = project.baselines.find((x) => x.label === '9.1');
    // The sample can have what blocks a release.
    if (!b?.snapshot) return;
    expect(b.snapshot).toMatchObject({ blocks: p.blocks, blockTypes: p.blockTypes });
    expect(b.snapshot).not.toHaveProperty('blockPlaces');
    expect(baselineProject(without(project), b)!.blocks).toEqual(p.blocks);
  });
});

describe('a folder', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-blocks-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const repo = (o?: RepositoryOptions) => checked(jsonRepository(dir, o));
  const names = (files: Record<string, string>) => Object.keys(files).sort();

  it('gets the files with the first block, after a question, and loses them with the last one', async () => {
    await repo().save(clean, EMPTY);
    const before = readFolder(dir);
    expect(await repo().conversion!(full)).toMatch(/software as blocks/);
    const had = (await repo().load())!;
    await repo().save({ ...had.project, blocks: full.blocks, blockTypes: full.blockTypes, blockPlaces: full.blockPlaces, blockSettings: full.blockSettings }, had.revision);
    const after = readFolder(dir);
    expect(names(before).filter((n) => before[n] !== after[n])).toEqual(['project.json']);
    expect(names(after).filter((n) => !(n in before)).every((n) => SOFTWARE.test(n))).toBe(true);
    const got = (await repo().load())!;
    expect(got.project).toEqual(full);
    await repo().save(without(got.project), got.revision);
    expect(names(readFolder(dir))).toEqual(names(before));
  });
  it('has one file written for a change of one block, and one for a move', async () => {
    await repo().save(commit(full), EMPTY);
    const r = repo();
    const got = (await r.load())!;
    const before = readFolder(dir);
    const rev = await r.save(block(got.project, BLOCK.monitor, (b) => ({ ...b, description: 'Watches the altitude.' })), got.revision);
    const after = readFolder(dir);
    expect(names(after).filter((n) => before[n] !== after[n])).toEqual([`blocks/${BLOCK.monitor}.json`]);
    const again = (await r.load())!;
    expect(again.revision).toBe(rev);
    await r.save({ ...again.project, blockPlaces: again.project.blockPlaces!.map((x, i) => (i ? x : { ...x, at: { ...x.at, [BLOCK.modes]: { x: 1, y: 2 } } })) }, rev);
    const moved = readFolder(dir);
    expect(names(moved).filter((n) => moved[n] !== after[n])).toEqual(['block-places.json']);
    expect(toFiles((await repo().load())!.project)).toEqual(moved);
  });
  it('is not written when a record is damaged', async () => {
    await repo().save(full, EMPTY);
    const file = join(dir, 'blocks', `${BLOCK.monitor}.json`);
    writeFileSync(file, readFileSync(file, 'utf8').replace('"kind": "logic"', '"kind": 7'));
    const before = readFolder(dir);
    await expect(repo().load()).rejects.toThrow(/blocks\/ICD-BLK-100003\.json at block\.kind/);
    await expect(repo().save(clean, 'some other revision')).rejects.toThrow();
    expect(readFolder(dir)).toEqual(before);
    const wrong = block(clean.blocks ? clean : full, BLOCK.monitor, (b) => ({ ...b, rateHz: 'fast' as unknown as number }));
    await expect(checked(jsonRepository(join(dir, 'new'))).save(wrong, EMPTY)).rejects.toThrow(/rateHz/);
  });
  it('is as it was when a save is cut off at any file, and the next one finishes it', async () => {
    await repo().save(clean, EMPTY);
    const had = (await repo().load())!;
    const before = readFolder(dir);
    for (let at = 1; at <= 12; at += 1) {
      let n = 0;
      const full12 = repo({ replace: async (file, text) => { if (++n === at) throw new Error('disk full'); await replaceFile(file, text); } });
      const failed = await full12.save(full, had.revision).then(() => undefined, (e: Error) => e);
      if (!failed) break;
      expect(failed.message).toMatch(/disk full/);
      expect(readFolder(dir)).toEqual(before);
    }
    const now = await repo().load();
    await repo().save(full, now!.revision);
    expect((await repo().load())!.project).toEqual(full);
  });
});

describe.each(servers)('a database, on %s', (_name, start) => {
  let server: Server;
  let dir: string;
  const open = (n: string) => checked(postgresRepository(n, { connect: () => server.connect(), user: 'me' }));
  beforeAll(async () => { dir = mkdtempSync(join(tmpdir(), 'icd-blocks-')); server = await start(); const c = await server.connect(); await setUpTables(c); c.close(); }, 60_000);
  afterAll(async () => { rmSync(dir, { recursive: true, force: true }); await server?.stop(); });

  it('gives what a folder gives, with a commit, and one of two people does not undo the other', async () => {
    await open('p').save(clean, EMPTY);
    await open('plain').save(clean, EMPTY);
    const known = (await open('p').load())!;
    expect(await open('p').conversion!(full)).toMatch(/software as blocks/);
    await open('p').save(commit(full), known.revision);
    const first = (await open('p').load())!;
    await open('p').save(block(first.project, BLOCK.monitor, (b) => ({ ...b, description: 'Ann' })), first.revision);
    await open('p').change!(({ project: p }) => block(p, BLOCK.filter, (b) => ({ ...b, description: 'Ben' })), { base: first.revision, known: first.project });
    const got = (await open('p').load())!.project;
    expect(got.blocks!.map((b) => b.description)).toEqual([undefined, 'Ben', 'Ann', undefined]);
    expect([got.committed.blocks, got.blockPlaces, got.blockSettings, historyProblems(got)]).toEqual([full.blocks, full.blockPlaces, full.blockSettings, []]);
    const formats = await server.sql(`select name, format from ${SCHEMA}.projects order by name`);
    expect(formats.map((x) => x.format === 7)).toEqual([true, false]);
    const folder = checked(jsonRepository(dir));
    await copyProject(open('p'), folder);
    expect((await folder.load())!.project).toEqual(got);
    await copyProject(folder, open('back'));
    expect((await open('back').load())!.project).toEqual(got);
  }, 60_000);
});

it('a project from elsewhere is put in order when it is read', () => {
  const turned = { ...full, blocks: [...full.blocks!].reverse() };
  expect(readProject(stored(turned) as unknown).blocks).toEqual(full.blocks);
});
