// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KeptEdits } from '../src/extension/keptEdits';
import { prepareSave } from '../src/extension/prepareSave';
import { checksum, keyOf } from '../src/model/keys';
import { designOf } from '../src/storage/migrate';
import { named, stored } from '../src/storage/names';
import { NEW_VARIABLES, setUpTables } from '../src/storage/postgresRepository';
import { SCHEMA } from '../src/storage/postgresTables';
import { EMPTY } from '../src/storage/repository';
import { keptDesign } from '../src/storage/records';
import { approvalStates } from '../src/webview/lib/approvals';
import { exportProblem } from '../src/webview/lib/baselines';
import { commitChanges, discardChanges, pendingChanges, pendingItems, withWords } from '../src/webview/lib/changes';
import { labelOf, linesOf } from '../src/webview/lib/changeLines';
import { designBefore, historyProblems, mergeProjects } from '../src/webview/lib/commits';
import { changedRecords, markChanges } from '../src/webview/lib/people';
import { applyChanges, changeId, conflictId, diff, merge, pairsOf, revertChanges } from '../src/webview/lib/diff';
import { catalogueOf } from '../src/webview/lib/bindings/names';
import { bindingsInUse } from '../src/webview/lib/bindings/follow';
import { nameSources } from '../src/webview/lib/instances/subscriptions';
import { applyCsv, mappingsToCsv } from '../src/webview/lib/softwareCsv';
import { fillMappings } from '../src/webview/lib/suggestMappings';
import { sampleProject } from '../src/webview/model/sample';
import type { Project, SignalBinding, SoftwareMapping } from '../src/webview/model/types';
import { readFolder, writeFolder } from './folder';
import { withIntegration } from './integrationFixture';
import { servers, type Server } from './postgresServer';
import { planCsv } from './sheetFixture';
import { checked, fromFiles, jsonRepository, postgresRepository, toFiles } from './present';

/** The physical path in the stored records: step 2 of docs/design/signal-bindings.md. */

const FCC = 'ICD-DEV-0004', CAS = 'ICD-SIG-0611', SUB = 'ICD-SUB-0142-0004';
const CAN = { subscriptionId: SUB, frameId: 'ICD-PHY-0301-F1', port: 'P1' };
const LABEL = { subscriptionId: SUB, frameId: 'ICD-PHY-0302-F1', port: 'P2' };
const base = ((): Project => { const p = sampleProject(); return fromFiles(toFiles(stored({ ...p, committed: designOf(stored(p)), commitDraft: '' }))); })();
const isCas = (m: SoftwareMapping) => m.device === FCC && m.signalId === CAS;
const cas = (p: Project) => p.mappings.filter(isCas);
const withCas = (p: Project, ...of: Partial<SoftwareMapping>[]): Project => {
  const [first] = cas(base);
  const at = p.mappings.findIndex(isCas);
  const rest = p.mappings.filter((m) => !isCas(m));
  return { ...p, mappings: [...rest.slice(0, at), ...of.map((x) => ({ ...first, ...x })), ...rest.slice(at)] };
};
const given = (p: Project, more: Partial<SoftwareMapping> = {}) => withCas(p, { ...CAN, ...more });
const both = withCas(base, CAN, { ...LABEL, variable: 'adc_in.cas_a429' });
const keys = (p: Project) => p.mappings.map((m) => keyOf('mappings', m));

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-path-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
const repo = () => checked(jsonRepository(dir));
const save = async (p: Project) => { const had = await repo().load(); return repo().save(p, had?.revision ?? EMPTY); };
const load = async () => (await repo().load())!.project;
const NOW = '2026-05-06T07:08:09Z';
const marked = (before: Project, after: Project, by: string) => { const r = prepareSave(before, after, by, NOW); if ('refused' in r) throw new Error(r.refused); return r.project; };
const commit = (p: Project, message: string, date = '2026-05-06T07:08:09.000Z') => commitChanges(p, pendingChanges(p).map(changeId), { message, author: 'Ann', date });

describe('the key of a variable', () => {
  it('is the one from before without a path, and has the path where there is one', () => {
    const m = cas(base)[0];
    expect(keyOf('mappings', m)).toBe(`${FCC}|${CAS}`);
    expect(keyOf('mappings', { ...m, subscriptionId: SUB })).toBe(`${FCC}|${CAS}|${SUB}`);
    expect(keyOf('mappings', { ...m, unassigned: true })).toBe(`${FCC}|${CAS}`);
    expect(keyOf('mappings', { ...m, ...CAN })).toBe(`${FCC}|${CAS}|${SUB}|ICD-PHY-0301-F1|P1`);
    expect(keyOf('mappings', { ...m, frameId: 'ICD-PHY-0301-F1' })).toBe(`${FCC}|${CAS}||ICD-PHY-0301-F1`);
    expect(new Set(keys(both)).size).toBe(both.mappings.length);
  });

  it('makes one change of a path given, taken away or marked as none, and two of one path for another', () => {
    const one = diff(designOf(base), designOf(given(base)));
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ path: ['mappings', `${FCC}|${CAS}|${SUB}|ICD-PHY-0301-F1|P1`], before: cas(base)[0], after: cas(given(base))[0] });
    expect(applyChanges(designOf(base), one)).toEqual(designOf(given(base)));
    expect(revertChanges(designOf(given(base)), one)).toEqual(designOf(base));
    expect(diff(designOf(given(base)), designOf(withCas(base, { unassigned: true })))).toHaveLength(1);
    expect(diff(designOf(base), designOf(withCas(base, { unassigned: true })))).toEqual([{ path: ['mappings', `${FCC}|${CAS}`, 'unassigned'], after: true }]);
    expect(diff(designOf(given(base)), designOf(withCas(base, LABEL))).map((c) => [c.before === undefined, c.after === undefined])).toEqual([[false, true], [true, false]]);
  });

  it('takes the record that says the same where several could be the one that got the path', () => {
    const [m] = cas(base);
    const [x, y] = [{ ...m, ...LABEL, variable: 'other' }, { ...m, ...CAN }];
    expect([...pairsOf([m], [x, y])]).toEqual([[keyOf('mappings', m), keyOf('mappings', y)]]);
    // The other is new.
    expect(diff({ mappings: [m] }, { mappings: [x, y] }).filter((c) => c.before === undefined)).toHaveLength(1);
  });
});

describe('Changes', () => {
  const said = (p: Project) => pendingItems(p).map((i) => [i.name, i.kind, ...i.rows.flatMap((r) => linesOf(r).map((l) => [l.label, l.before, l.after]))]);
  it('says a path as "Path: CAN-A 0x18F", and what else was changed beside it', () => {
    expect(said(given(base))).toEqual([[expect.stringMatching(/ in FCC-A, from ADC-1, on CAN-A 0x18F$/), 'modified', ['Path', undefined, 'CAN-A 0x18F']]]);
    expect(said(given(base, { variable: 'new_name' }))[0].slice(2)).toEqual([['Path', undefined, 'CAN-A 0x18F'], ['Software variable', 'adc_in.cas_kt', 'new_name']]);
    expect(said(withCas(base, { unassigned: true }))[0].slice(1)).toEqual(['modified', ['Path', undefined, 'Not assigned']]);
    expect(labelOf(pendingItems(given(base))[0].rows[0])).toBe('path');
  });
  it('tells two variables of two paths apart, and takes back one alone', () => {
    const names = pendingItems(both).map((i) => i.name);
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
    const second = pendingItems(both).find((i) => i.kind === 'added')!;
    expect(cas(stored(discardChanges(both, second.rows.flatMap((r) => r.ids))))).toEqual(cas(given(base)));
    const first = pendingItems(both).find((i) => i.kind === 'modified')!;
    expect(cas(stored(discardChanges(both, first.rows.flatMap((r) => r.ids)))).map((m) => m.frameId)).toEqual([LABEL.frameId, undefined]);
  });
});

describe('history', () => {
  it('goes back through a path given, a second path and an edit after it, to the checksum of each commit', () => {
    const a = commit(given(base), 'Give a path');
    const b = commit(withCas(a, CAN, { ...LABEL, variable: 'second' }), 'Second path', '2026-05-07T07:08:09.000Z');
    const c = commit({ ...b, mappings: b.mappings.map((m) => (m.frameId === CAN.frameId ? { ...m, requirement: 'SRS-1' } : m)) }, 'Edit', '2026-05-08T07:08:09.000Z');
    expect(historyProblems(c)).toEqual([]);
    expect(designBefore(c, 0)!.mappings).toEqual(b.mappings);
    expect(designBefore(c, 1)!.mappings).toEqual(a.mappings);
    expect(checksum(keptDesign(designBefore(c, 2)!))).toBe(checksum(keptDesign(base.committed!)));
  });
  it('is explained after two people committed beside each other: one a path, the other a field of the same variable', () => {
    const start = commit({ ...base, nextRelease: 'S', signals: base.signals.map((s, i) => (i ? s : { ...s, description: 'x' })) }, 'Start');
    const mine = commit(given(start), 'Path');
    const theirs = commit({ ...start, mappings: start.mappings.map((m) => (isCas(m) ? { ...m, requirement: 'SRS-9' } : m)) }, 'Requirement', '2026-05-07T07:08:09.000Z');
    for (const [x, y] of [[mine, theirs], [theirs, mine]]) {
      const { merged, conflicts } = mergeProjects(start, x, y);
      expect(conflicts).toEqual([]);
      expect(cas(merged)).toEqual([{ ...cas(start)[0], ...CAN, requirement: 'SRS-9' }]);
      expect(cas(merged.committed as never)).toEqual(cas(merged));
      expect(historyProblems(merged)).toEqual([]);
    }
  });
});

describe('two Git branches', () => {
  it('that gave a variable its path and changed a field of it are explained, and each commit is worked out', () => {
    const start = commit({ ...base, signals: base.signals.map((s, i) => (i ? s : { ...s, description: 'x' })) }, 'Start');
    const mine = commit(given(start), 'Path');
    const theirs = commit({ ...start, mappings: start.mappings.map((m) => (isCas(m) ? { ...m, requirement: 'SRS-9' } : m)) }, 'Requirement', '2026-05-07T07:08:09.000Z');
    const both_ = given(start, { requirement: 'SRS-9' });
    for (const [x, y] of [[theirs, mine], [mine, theirs]]) {
      const merged: Project = { ...both_, committed: { ...start.committed!, mappings: both_.mappings }, history: [x.history[0], y.history[0], ...start.history] };
      expect(historyProblems(merged)).toEqual([]);
      for (const i of [0, 1]) expect(cas(designBefore(merged, i) as never)).toEqual(cas(start));
    }
  });
});

describe('edits of two people', () => {
  const m = (x: Project) => ({ mappings: x.mappings });
  const run = (a: Project, b: Project, choose = {}) => merge(m(base), m(a), m(b), choose);
  const id = `mappings/${FCC}|${CAS}`;
  it('gives the path and the other edit to one record, whoever did which', () => {
    const edited = withCas(base, { variable: 'theirs' });
    for (const [a, b] of [[given(base), edited], [edited, given(base)]]) expect(run(a, b)).toEqual({ merged: m(given(base, { variable: 'theirs' })), conflicts: [] });
    expect(run(given(base, { type: 'int16' }), given(base, { variable: 'x' }))).toEqual({ merged: m(given(base, { type: 'int16', variable: 'x' })), conflicts: [] });
  });
  it.each<[string, Project, Project]>([
    ['two paths', given(base), withCas(base, LABEL)],
    ['a path, and none', given(base), withCas(base, { unassigned: true })],
    ['a path, and removed', given(base), withCas(base)],
  ])('asks once for %s, and gives the whole of either', (_what, a, b) => {
    for (const [x, y] of [[a, b], [b, a]]) {
      const { conflicts } = run(x, y);
      expect(conflicts.map(conflictId)).toEqual([id]);
      expect(cas(run(x, y, { [id]: 'local' }).merged as never)).toEqual(cas(x));
      expect(cas(run(x, y, { [id]: 'disk' }).merged as never)).toEqual(cas(y));
    }
  });
  it('asks once about all of it where the path is taken by a record of the other, and loses none', () => {
    const beside = withCas(base, {}, { ...CAN, variable: 'theirs' });
    const { conflicts } = run(given(base), beside);
    expect(conflicts).toHaveLength(1);
    const pick = (side: string) => cas(run(given(base), beside, { [conflictId(conflicts[0])]: side }).merged as never);
    expect(pick('local')).toEqual(cas(given(base)));
    expect(pick('disk')).toEqual(cas(beside));
  });
  it('says the question in words', () => {
    const { conflicts } = mergeProjects(base, given(base), withCas(base, LABEL));
    const { said } = withWords(base, conflicts[0], [given(base)]);
    expect(said.map((x) => [x.path.at(-1), x.local, x.disk])).toEqual([['path', 'CAN-A 0x18F', expect.stringMatching(/^A429-TX3 /)]]);
  });
  it('never makes a path of a signal binding out of half of each', () => {
    const b = { id: 'ICD-BND-000001', target: 'ICD-TGT-000009', device: FCC, signalId: CAS, path: 'n' };
    const at = (x: object) => ({ signalBindings: [{ ...b, ...x }] });
    const { conflicts } = merge(at({}), at(CAN), at(LABEL));
    expect(conflicts).toHaveLength(1);
    const choose = (side: 'local' | 'disk') => merge(at({}), at({ ...CAN, note: 'mine' }), at({ ...LABEL, type: 'T' }), { [conflictId(conflicts[0])]: side }).merged;
    expect(choose('local')).toEqual(at({ ...CAN, note: 'mine', type: 'T' }));
    expect(choose('disk')).toEqual(at({ ...LABEL, note: 'mine', type: 'T' }));
  });
});

describe('any edits', () => {
  /** The same numbers each time. */
  const random = (seed: number) => { let n = seed; return (below: number) => { n = (n * 1103515245 + 12345) % 2147483648; return Math.floor((n / 2147483648) * below); }; };
  const some = (next: (n: number) => number, was: SoftwareMapping[], tag: string): SoftwareMapping[] => {
    const paths: Partial<SoftwareMapping>[] = [{}, { subscriptionId: SUB }, CAN, LABEL, { unassigned: true }, { frameId: 'ICD-PHY-0301-F1' }];
    const out = new Map<string, SoftwareMapping>();
    for (const x of was) {
      const how = next(6);
      if (how === 0) continue;
      const { device, signalId, variable, type, requirement } = x;
      const y = how === 1 ? { device, signalId, variable, type, requirement, ...paths[next(6)] } : how === 2 ? { ...x, variable: `${variable}${tag}` } : how === 3 ? { ...x, type: tag } : x;
      const k = keyOf('mappings', y)!;
      out.set(out.has(k) ? keyOf('mappings', x)! : k, out.has(k) ? x : y);
    }
    if (next(2)) { const y = { device: FCC, signalId: ['S1', 'S2'][next(2)], variable: `new${tag}`, type: '', requirement: '', ...paths[next(6)] }; const k = keyOf('mappings', y)!; if (!out.has(k)) out.set(k, y); }
    return [...out.values()].filter((x, i, all) => all.findIndex((y) => keyOf('mappings', y) === keyOf('mappings', x)) === i);
  };
  const sorted = (xs: SoftwareMapping[]) => [...xs].sort((a, b) => (keyOf('mappings', a)! < keyOf('mappings', b)! ? -1 : 1));
  it('go there and back, and no name of either of two people is lost without a question', () => {
    for (let seed = 1; seed <= 3000; seed++) {
      const next = random(seed);
      const start = some(next, some(next, [], 'x').concat(some(next, [], 'y')).filter((x, i, all) => all.findIndex((y) => keyOf('mappings', y) === keyOf('mappings', x)) === i), 'z');
      const [a, b] = [some(next, start, 'A'), some(next, start, 'B')];
      const changes = diff({ mappings: start }, { mappings: a });
      expect(sorted(applyChanges({ mappings: start }, changes).mappings), `${seed}`).toEqual(sorted(a));
      expect(sorted(revertChanges({ mappings: a }, changes).mappings), `${seed}`).toEqual(sorted(start));
      expect(sorted(merge({ mappings: start }, { mappings: a }, { mappings: start }).merged.mappings), `${seed}`).toEqual(sorted(a));
      const { conflicts } = merge({ mappings: start }, { mappings: a }, { mappings: b });
      const pick = (side: 'local' | 'disk') => merge({ mappings: start }, { mappings: a }, { mappings: b }, Object.fromEntries(conflicts.map((c) => [conflictId(c), side]))).merged.mappings;
      const [mine, theirs] = [pick('local'), pick('disk')];
      for (const all of [mine, theirs]) expect(new Set(keys({ mappings: all } as Project)).size, `${seed}`).toBe(all.length);
      const names = (xs: SoftwareMapping[]) => xs.map((x) => x.variable);
      const old = new Set(names(start));
      for (const [own, got] of [[a, mine], [b, theirs]] as const) for (const n of names(own)) if (!old.has(n)) expect(names(got), `${seed} ${n}`).toContain(n);
      // What neither touched stays.
      const has = (xs: SoftwareMapping[], x: SoftwareMapping) => xs.some((y) => keyOf('mappings', y) === keyOf('mappings', x) && y.variable === x.variable);
      for (const x of start) if (has(a, x) && has(b, x)) for (const got of [mine, theirs]) expect(has(got, x), `${seed} ${x.variable}`).toBe(true);
    }
  });
});

describe('who changed it', () => {
  it('stands with the record after it got its path, and says of nothing that it was removed', async () => {
    await save(marked(base, { ...base, mappings: base.mappings.map((x) => ({ ...x, type: `${x.type}_t` })) }, 'Ann'));
    const before = await load();
    const next = marked(before, { ...before, mappings: before.mappings.map((x) => (isCas(x) ? { ...x, ...CAN } : x)) }, 'Bob');
    expect(changedRecords(before, next)).toEqual([['mappings', `${FCC}|${CAS}|${SUB}|ICD-PHY-0301-F1|P1`]]);
    await save(next);
    const back = await load();
    expect(back.lastChanged![`mappings/${FCC}|${CAS}|${SUB}|ICD-PHY-0301-F1|P1`].by).toBe('Bob');
    expect(Object.keys(back.lastChanged!).filter((k) => k.startsWith('mappings/')).sort()).toEqual(keys(back).map((k) => `mappings/${k}`).sort());
    expect(Object.keys(readFolder(dir)).filter((n) => n.startsWith('removed/') && JSON.stringify(readFolder(dir)[n]).includes(CAS))).toEqual([]);
    // Two paths have a mark each.
    const two = markChanges(back, withCas(back, CAN, { ...LABEL, variable: 'v' }), 'Cat', NOW);
    expect(Object.keys(two.lastChanged!).filter((k) => k.includes(CAS))).toHaveLength(2);
  });
  it('notes that one of two paths was removed, and keeps the other', async () => {
    await save(both);
    const before = await load();
    await save(marked(before, withCas(before, CAN), 'Ann'));
    const back = await load();
    expect(cas(back)).toEqual([expect.objectContaining(CAN)]);
    expect(back.lastChanged![`mappings/${FCC}|${CAS}|${SUB}|ICD-PHY-0302-F1|P2`]).toMatchObject({ by: 'Ann' });
  });
});

describe('a folder', () => {
  it('keeps every field to the letter, in the design, as committed and in a commit, and the order', async () => {
    const p = commit({ ...both, mappings: [...both.mappings.map((x, i) => (i === both.mappings.length - 1 ? { ...x, unassigned: true as const } : x)), { ...base.mappings[1], signalId: 'ICD-SIG-0650', device: 'ICD-DEV-0005', frameId: 'ICD-PHY-0308-A1' }] }, 'All');
    await save(p);
    const back = await load();
    expect(back.mappings).toEqual(p.mappings);
    expect(back.committed!.mappings).toEqual(p.committed!.mappings);
    expect(back.history[0].changes).toEqual(p.history[0].changes);
    expect(await repo().save(back, (await repo().load())!.revision)).toBe((await repo().load())!.revision);
  });
  it('changes one line when a variable gets its path, and its place stays', () => {
    const before = toFiles(base);
    writeFolder(dir, before);
    const name = `software/${FCC}.json`;
    return save(given(base)).then(() => {
      const [a, b] = [before, readFolder(dir)].map((f) => f[name].split('\n'));
      expect(b.filter((l) => !a.includes(l))).toHaveLength(1);
      expect(a.find((l) => l.includes(CAS))).toMatch(/"place": 1, /);
      expect(b.find((l) => l.includes('frameId'))).toMatch(/"place": 1, .*"subscriptionId": "ICD-SUB-0142-0004", "frameId": "ICD-PHY-0301-F1", "port": "P1", "variable"/);
    });
  });
  it('keeps the place of a variable that gets its path, whatever places its neighbours have', async () => {
    const files = toFiles(base);
    const name = `software/${FCC}.json`;
    writeFolder(dir, { ...files, [name]: files[name].replace('"place": 2', '"place": 2.75') });
    const p = await load();
    await save({ ...p, mappings: p.mappings.map((m, i) => (i === 1 ? { ...m, ...CAN } : m)) });
    expect(readFolder(dir)[name]).toContain('"place": 2.75, "mapping": { "device": "ICD-DEV-0004", "signalId": "ICD-SIG-0612", "subscriptionId"');
  });
  it.each<[string, Partial<Record<keyof SoftwareMapping, unknown>>, RegExp]>([
    ['a port without a frame', { subscriptionId: SUB, port: 'P1' }, /\.port: expected nothing, because a port says a path only together with "frameId"/],
    ['a port at a sent value', { frameId: 'ICD-PHY-0301-F1', port: 'P1' }, /\.port: expected nothing, because a value without "subscriptionId" is one that the LRU sends/],
    ['a received value without its port', { subscriptionId: SUB, frameId: 'ICD-PHY-0301-F1' }, /\.port: expected the port at which the LRU receives the frame/],
    ['a path and none', { ...CAN, unassigned: true }, /\.unassigned: expected nothing, because "frameId" gives it a path/],
    ['unassigned: false', { unassigned: false }, /\.unassigned: expected true/],
    ['a frame that is no text', { frameId: 5 }, /\.frameId: expected an ID/],
    ['a frame with a bar', { frameId: 'a|b' }, /\.frameId: expected an ID/],
  ])('refuses %s, naming the place', async (_what, wrong, said) => {
    const files = toFiles(base);
    const name = `software/${FCC}.json`;
    const value = JSON.parse(files[name]);
    Object.assign(value.mappings[0].mapping, wrong);
    writeFolder(dir, { ...files, [name]: JSON.stringify(value) });
    await expect(repo().load()).rejects.toThrow(said);
    await expect(repo().load()).rejects.toThrow(name);
  });
  it('keeps a path that the design does not have, and a field that only a later version knows', async () => {
    const p = withCas(base, { ...CAN, frameId: 'ICD-PHY-9999-F1', later: 'kept' } as never);
    await save(p);
    expect(cas(await load())).toEqual(cas(p));
  });
  it('does not lose a path to filling in blanks', () => {
    const p = named(given(base, { variable: '' }));
    expect(cas(stored(fillMappings(p)))).toEqual([expect.objectContaining({ ...CAN, variable: expect.stringMatching(/./) })]);
  });
});

describe('what does not know paths yet', () => {
  const n = named(both);
  const paths = (p: Project) => cas(stored(p)).map((m) => [m.frameId, m.port, m.variable]);
  it('leaves both variables where a CSV file or a sheet changes the value, or says which it cannot tell', async () => {
    const csv = mappingsToCsv(n, 'FCC-A');
    expect(paths({ ...n, mappings: applyCsv(n, 'FCC-A', csv).mappings })).toEqual(paths(both));
    const edited = applyCsv(n, 'FCC-A', csv.replace('adc_in.cas_kt', 'from_csv')).mappings;
    expect(paths({ ...n, mappings: edited }).sort()).toEqual([[CAN.frameId, 'P1', 'from_csv'], [LABEL.frameId, 'P2', 'adc_in.cas_a429']]);
    const sheet = await planCsv(n, { Software: `LRU,Signal ID,Variable\nFCC-A,${CAS},from_sheet\n` });
    // One of the two paths is in this design, so a row that says none is for that one.
    expect(paths(sheet.project).sort()).toEqual([[CAN.frameId, 'P1', 'from_sheet'], [LABEL.frameId, 'P2', 'adc_in.cas_a429']]);
    const one = await planCsv(named(given(base)), { Software: `LRU,Signal ID,Variable\nFCC-A,${CAS},from_sheet\n` });
    expect(paths(one.project)).toEqual([[CAN.frameId, 'P1', 'from_sheet']]);
  });
  it('gives no source to a variable that says the path of a sent value', () => {
    const d = keptDesign(withCas(base, { frameId: 'ICD-PHY-0302-F1' }));
    expect(nameSources(structuredClone(d), FCC, 'ICD-MSG-0142').map((m) => m.signalId)).not.toContain(CAS);
  });
  it('has edits with two paths back after the window was closed', async () => {
    await save(base);
    const kept = mkdtempSync(join(tmpdir(), 'icd-path-kept-'));
    try {
      const here = { kind: 'folder' as const, path: dir };
      const start = (await repo().load())!;
      const mine = new KeptEdits(kept, { waitMs: 0 } as never);
      mine.hold(() => ({ at: here, base: start.revision, stored: start.project, project: both }) as never);
      await mine.flush();
      const [found] = await new KeptEdits(kept, { alive: () => false } as never).find(here);
      expect(found.problem).toBeUndefined();
      expect(cas(found.edits!.project as Project)).toEqual(cas(both));
    } finally { rmSync(kept, { recursive: true, force: true }); }
  });
});

describe('integration data', () => {
  const full = withIntegration(base);
  const marker = () => JSON.parse(readFolder(dir)['integration/integration.json']);
  const with_ = (p: Project, x: object): Project => ({ ...p, signalBindings: p.signalBindings!.map((b, i) => (i ? b : ({ ...b, ...x }) as SignalBinding)) });
  const discrete = (p: Project): Project => ({ ...p, signalBindings: p.signalBindings!.map((b, i) => { if (i) return b; const { signalId: _s, subscriptionId: _u, ...rest } = b; return { ...rest, discreteId: 'ICD-DSC-0001' } as unknown as SignalBinding; }) });
  it.each<[string, (p: Project) => Project]>([
    ['a path', (p) => with_(p, { frameId: 'ICD-PHY-0301-F1', subscriptionId: undefined })], ['the mark that it has none', (p) => with_(p, { unassigned: true })], ['a discrete', discrete],
  ])('becomes format 2 with the save that first holds %s, also where the file says 1, and never goes back', async (_what, change) => {
    await save(full);
    expect(marker()).toEqual({ format: 1 });
    // Another save leaves it, and what else it says.
    writeFolder(dir, { ...readFolder(dir), 'integration/integration.json': '{ "format": 1, "note": "ours" }\n' });
    await save({ ...(await load()), nextRelease: 'X' });
    expect(marker()).toEqual({ format: 1, note: 'ours' });
    const p = change(await load());
    await save(p);
    expect(marker()).toEqual({ format: 2, note: 'ours' });
    expect((await load()).signalBindings).toEqual(JSON.parse(JSON.stringify(p.signalBindings)));
    expect(JSON.parse(readFolder(dir)['project.json']).formatVersion).toBe(5);
    await save({ ...(await load()), signalBindings: full.signalBindings });
    expect(marker().format).toBe(2);
  });
  it.each<[object, RegExp]>([
    [{ port: 'P1' }, /, port: expected nothing/], [{ discreteId: 'ICD-DSC-0001' }, /, signalId: expected nothing, because "discreteId"/],
    [{ signalId: undefined }, /, signalId: expected non-empty text/], [{ frameId: 'ICD-PHY-0301-F1', subscriptionId: SUB }, /, port: expected the port/],
  ])('refuses %j', async (wrong, said) => { await expect(save(with_(full, wrong))).rejects.toThrow(said); });
  it('keeps the binding of a discrete, and shows it nowhere', () => {
    const p = discrete(full);
    expect(bindingsInUse(p)).toHaveLength(full.signalBindings!.length - 1);
    for (const t of p.targets!.filter((x) => x.kind === 'observer')) expect(() => catalogueOf(named(p), t.id)).not.toThrow();
  });
});

describe('opening and converting', () => {
  it('give no path and change no checksum, approval, commit or release', async () => {
    writeFolder(dir, readFolder(join(__dirname, 'fixtures/released/0.0.27')));
    const files = readFolder(dir);
    const was = await load();
    expect(readFolder(dir)).toEqual(files);
    await save({ ...was, nextRelease: 'X' });
    const now = await load();
    expect(now.mappings).toEqual(was.mappings);
    expect(now.mappings.some((x) => x.frameId ?? x.unassigned)).toBe(false);
    expect(checksum(keptDesign(now))).toBe(checksum(keptDesign(was)));
    expect(approvalStates(now)).toEqual(approvalStates(was));
    for (const n of Object.keys(files).filter((x) => /^(baselines|history|integration)\//.test(x))) expect(readFolder(dir)[n], n).toBe(files[n]);
    // A path given afterwards leaves all that was signed as it is, and the way back through the commits.
    const path = commit({ ...now, mappings: now.mappings.map((x, i) => (i ? x : { ...x, ...CAN })) }, 'Path');
    await save(path);
    expect(historyProblems(await load())).toEqual([]);
    expect(exportProblem((await load()).baselines[0])).toBeUndefined();
    for (const n of Object.keys(files).filter((x) => /^(baselines|history)\//.test(x))) expect(readFolder(dir)[n], n).toBe(files[n]);
  });
});

describe.each(servers)('a database, on %s', (_name, start) => {
  let server: Server;
  const open = (name: string) => checked(postgresRepository(name, { connect: () => server.connect(), user: 'me' }));
  const formatOf = async (name: string) => (await server.sql(`select format from ${SCHEMA}.projects where name = $1`, [name]))[0].format;
  const marker = async (name: string) => JSON.parse((await server.sql(`select r.data::text as data from ${SCHEMA}.integration_records r join ${SCHEMA}.projects p on p.id = r.project_id where p.name = $1 and r.kind = 'format'`, [name]))[0].data as string);
  beforeAll(async () => { server = await start(); const c = await server.connect(); await setUpTables(c); c.close(); }, 60_000);
  afterAll(async () => { await server?.stop(); });

  it('asks before the first path, stores two paths of one value as two rows, and keeps form 5', async () => {
    for (const [name, p] of [['path', both], ['none', withCas(base, { unassigned: true })]] as const) {
      const first = await open(name).save(base, EMPTY);
      expect([await formatOf(name), await open(name).conversion!(base)]).toEqual([4, undefined]);
      expect(await open(name).conversion!(p)).toBe(NEW_VARIABLES);
      const revision = await open(name).save(p, first);
      expect([await formatOf(name), await open(name).conversion!(p)]).toEqual([5, undefined]);
      expect((await open(name).load())!.project.mappings).toEqual(p.mappings);
      await open(name).save(base, revision);
      expect(await formatOf(name)).toBe(5);
    }
  });
  it('needs form 5 also where only a commit or the committed design has one', async () => {
    const c = commit(given(base), 'Path');
    await open('commit').save({ ...c, mappings: base.mappings, committed: base.committed }, EMPTY);
    await open('field').save({ ...base, history: commit(withCas(base, { unassigned: true }), 'None').history }, EMPTY);
    await open('committed').save({ ...base, committed: c.committed }, EMPTY);
    expect([await formatOf('commit'), await formatOf('field'), await formatOf('committed')]).toEqual([5, 5, 5]);
    expect((await open('commit').load())!.project.history[0].changes).toEqual(c.history[0].changes);
  });
  it('raises the format of integration data with the first path', async () => {
    const full = withIntegration(base);
    const first = await open('bind').save(full, EMPTY);
    expect(await marker('bind')).toEqual({ format: 1 });
    const p = { ...full, signalBindings: full.signalBindings!.map((b) => (b.subscriptionId ? b : { ...b, frameId: 'ICD-PHY-0301-F1' })) };
    const second = await open('bind').save(p, first);
    expect(await marker('bind')).toEqual({ format: 2 });
    expect((await open('bind').load())!.project.signalBindings).toEqual(p.signalBindings);
    expect(await formatOf('bind')).toBe(4);
    await open('bind').save(full, second);
    expect(await marker('bind')).toEqual({ format: 2 });
  });
});

it('reads its own files back', () => expect(fromFiles(toFiles(both)).mappings).toEqual(both.mappings));
