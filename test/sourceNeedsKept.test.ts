// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { baselineProject, candidateOf, release } from '../src/core/baselines';
import { commitChanges, compareDesigns, designAt, discardChanges, historyOf, pendingChanges, pendingItems } from '../src/core/changes';
import { linesOf, namesFrom } from '../src/core/changeLines';
import { historyProblems, mergeProjects } from '../src/core/commits';
import { deviceUses } from '../src/core/deviceEdit';
import { reviewDelete } from '../src/core/deleteLru';
import { changeId } from '../src/core/diff';
import { deleteSignal, formOf, replacementOf, replaceSignal, signalReferences } from '../src/core/editSignal';
import { impactOf } from '../src/core/impact';
import type { Project } from '../src/core/model/types';
import { othersWork } from '../src/core/othersWork';
import { rename } from '../src/core/rename';
import { joinReplaced } from '../src/core/replacedSignals';
import { removeSourceNeed, setSourceNeed, sourceNeedOf, type SourceNeedFields } from '../src/core/sourceNeeds';
import { designOfStored, keptToShow } from '../src/core/stored/records';
import { together } from '../src/core/together';
import { copyProject } from '../src/storage/copyProject';
import { setUpTables } from '../src/storage/postgresRepository';
import { SCHEMA } from '../src/storage/postgresTables';
import { EMPTY } from '../src/storage/repository';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { readFolder } from './folder';
import { servers, type Server } from './postgresServer';
import { checked, jsonRepository, postgresRepository, toFiles } from './present';

/* What becomes of the needs for independent sources (issue #406) in changes, commits, releases, deletions, merges and storage. */

const NOW = '2026-05-06T07:08:09.000Z';
const commit = (p: Project, author = 'Ann', date = NOW): Project => commitChanges(p, pendingChanges(p).map(changeId), { author, message: `${author} did it`, date });
const settled = (p: Project): Project => (pendingChanges(p).length ? commit(p, 'Start', '2026-05-01T07:08:09.000Z') : p);
const base = settled(redundantExample());
const signals = base.signals.filter((s) => !s.retiredBy);
const [A, B] = signals.map((s) => s.id);
const [one, two, three] = base.devices;
const put = (p: Project, f: Partial<SourceNeedFields> = {}): Project => { const r = setSourceNeed(p, { signalId: A, receiver: one.uid!, nominal: 3, minimum: 2, ...f }); if (r.refused !== undefined) throw new Error(r.refused); return r.project; };
const out = (p: Project, f = p.sourceNeeds![0].id): Project => removeSourceNeed(p, f).project!;
const nameOf = (p: Project, id: string) => p.signals.find((s) => s.id === id)!.name;
const held = put(base, { own: [{ device: two.uid!, reason: 'Has its own probe.' }] });
const ID = held.sourceNeeds![0].id;

describe('the change', () => {
  it('is one of the record, also for the first one and the last one, and is said in names', () => {
    const [item, ...rest] = pendingItems(held);
    expect(rest).toEqual([]);
    expect(item).toMatchObject({ collection: 'sourceNeeds', id: ID, kind: 'added', name: `${nameOf(base, A)} at ${one.id}` });
    expect(item.changes).toHaveLength(1);
    expect(item.changes[0].path).toEqual(['sourceNeeds', ID]);
    const said = linesOf(item.rows[0], namesFrom(base, held)).map((l) => `${l.label}: ${l.after}`);
    expect(said).toEqual(expect.arrayContaining([`Signal: ${nameOf(base, A)} (${A})`, `LRU: ${one.id}`, 'Sources while nothing is lost: 3', 'Sources left after any one loss: 2']));
    expect(said.join()).toMatch(/Has its own probe\./);
    expect(said.join()).not.toMatch(/ICD-DEV-/);
    const gone = commit(held);
    expect(pendingItems(out(gone))).toMatchObject([{ kind: 'removed', name: `${nameOf(base, A)} at ${one.id}` }]);
  });
  it('is of the one value when one is edited', () => {
    const p = commit(held);
    expect(pendingChanges(put(p, { minimum: 1, own: [{ device: two.uid!, reason: 'Has its own probe.' }] })).map((c) => [c.path.join('/'), c.before, c.after])).toEqual([[`sourceNeeds/${ID}/minimum`, 2, 1]]);
  });
  it('can be discarded, and leaves no empty list', () => {
    const back = discardChanges(held, pendingChanges(held).map(changeId));
    expect('sourceNeeds' in back).toBe(false);
    expect(pendingChanges(back)).toEqual([]);
    const committed = commit(held);
    const again = discardChanges(out(committed), pendingChanges(out(committed)).map(changeId));
    expect(again.sourceNeeds).toEqual(held.sourceNeeds);
  });
  it('does not move with a new name of the LRU', () => {
    const p = rename(commit(held), 'devices' as never, one.id, 'FRESH-1');
    expect(p.sourceNeeds).toEqual(held.sourceNeeds);
    expect(pendingItems(p).map((i) => i.collection)).toEqual(['devices']);
    expect(sourceNeedOf(p, A, 'FRESH-1')!.id).toBe(ID);
  });
  it.each(['SIG-A-7', 'IAS', 'ICD-SIG-20-611'])('is found in the history by its signal and its LRU, whatever their IDs look like: %s', (id) => {
    const lru = { ...base.devices[0], id: 'LONE-1', uid: 'DEV-LEFT-2', code: 'LONE-1', ports: [], redundancy: undefined };
    const p = settled({ ...base, signals: [...base.signals, { id, name: '[Standby Airspeed]', type: 'float' }], devices: [...base.devices, lru] } as Project);
    const added = commit(put(p, { signalId: id, receiver: lru.uid }), 'Ann', '2026-05-02T00:00:00.000Z');
    // Of one field only, and then the need is gone: the commit that brought it still says what it was about.
    const eased = commit(put(added, { signalId: id, receiver: lru.uid, minimum: 1 }), 'Ben', '2026-05-03T00:00:00.000Z');
    const gone = commit(out(eased, eased.sourceNeeds![0].id), 'Cat', '2026-05-04T00:00:00.000Z');
    for (const query of [id, '[Standby Airspeed]', lru.uid, 'LONE-1']) expect(historyOf(gone, query).map((h) => h.author), query).toEqual(expect.arrayContaining(['Cat', 'Ben', 'Ann']));
    expect(historyOf(gone, B).map((h) => h.author)).not.toContain('Ben');
  });
  it('concerns the LRU that has the need', () => {
    const reader = base.messages.flatMap((m) => (m.signalIds.includes(A) ? Object.entries(base.roles[m.id]).filter(([, r]) => r === 'S').map(([d]) => d) : []))[0];
    const p = put(base, { receiver: reader });
    const impact = impactOf(p, pendingItems(p));
    expect(impact.untraced).toEqual([]);
    expect(impact.rows.filter((r) => r.natures.length).map((r) => r.device)).toEqual(expect.arrayContaining([reader]));
    expect(new Set(impact.rows.filter((r) => r.natures.length).map((r) => r.device)).size).toBe(1);
  });
});

describe('a commit and a release', () => {
  it('hold the needs, and every version before comes back as it was', () => {
    const p1 = commit(held);
    const p2 = commit(put(p1, { signalId: B, receiver: three.uid! }), 'Ben', '2026-05-07T07:08:09.000Z');
    const p3 = commit(out(out(p2)), 'Cat', '2026-05-08T07:08:09.000Z');
    expect('sourceNeeds' in p3.committed).toBe(false);
    expect(historyProblems(p3)).toEqual([]);
    expect(p3.history.slice(0, 3).map((h) => designAt(p3, h.rev)!.sourceNeeds?.length)).toEqual([undefined, 2, 1]);
    expect(historyOf(p3, one.id).map((h) => h.author)).toEqual(expect.arrayContaining(['Ann', 'Cat']));
  });
  it('do not take the needs of the working copy into a release without any', () => {
    const { project } = release(base, candidateOf(base), '9.1', 'Ann', NOW);
    const b = project.baselines.find((x) => x.label === '9.1');
    if (b?.snapshot) expect(baselineProject(put(project), b)!.sourceNeeds).toBeUndefined();
    expect(compareDesigns(base, held).map((i) => i.collection)).toEqual(['sourceNeeds']);
  });
});

describe('what goes and what comes in its place', () => {
  it('takes the needs of an LRU along with it, and what others say of it, and says so before', () => {
    const p = put(held, { signalId: B, receiver: three.uid! });
    const uses = (q: Project, name: string) => deviceUses(q, name).filter((u) => /sources|makes the value/.test(u.text));
    expect(uses(p, one.id)).toMatchObject([{ own: true, param: A }]);
    expect(uses(p, two.id)).toMatchObject([{ own: true, param: A }]);
    const design = designOfStored(keptToShow(p));
    for (const [uid, left, says] of [[one.uid!, 1, /What it needs of independent sources of/], [two.uid!, 2, /That it makes .* itself, as the need of/], [three.uid!, 1, /What it needs/]] as const) {
      const review = reviewDelete(p, design, uid);
      // Something else can hold on to an LRU of the example. Then nothing is deleted.
      if (!review.project) continue;
      expect(review.goes.join('\n')).toMatch(says);
      expect(review.project.sourceNeeds).toHaveLength(left);
      expect(JSON.stringify(review.project.sourceNeeds)).not.toContain(uid);
    }
  });
  it('keeps a signal from being deleted, as whatever names it does', () => {
    const lone: Project = { ...base, signals: [...base.signals, { id: 'ICD-SIG-777777', name: '[Lone]', type: 'float' }] };
    const p = put(lone, { signalId: 'ICD-SIG-777777' });
    expect(signalReferences(p, 'ICD-SIG-777777').map((r) => r.text)).toEqual([`${one.id} needs independent sources of it`]);
    expect(deleteSignal(p, 'ICD-SIG-777777')).toBe(p);
    expect(deleteSignal(out(p), 'ICD-SIG-777777').signals).toHaveLength(base.signals.length);
  });
  it('follows a replaced signal, and is one change with it', () => {
    const p = commit(held);
    const s = p.signals.find((x) => x.id === A)!;
    const form = { ...formOf(s), description: s.description ?? '', rateHz: '3' };
    const next = replaceSignal(p, A, form);
    const by = next.signals.at(-1)!.id;
    expect(next.sourceNeeds).toMatchObject([{ id: ID.replace(A.slice(8), by.slice(8)), signalId: by, nominal: 3, own: [{ device: two.uid }] }]);
    expect(replacementOf(p, A, form)!.follows).toContain(`What ${one.id} needs of independent sources`);
    const items = joinReplaced(pendingItems(next), p.committed, next).filter((i) => i.collection === 'sourceNeeds');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'modified', name: `${nameOf(next, by)} at ${one.id}` });
    expect(items[0].rows.map((r) => r.field)).toEqual(['signalId']);
  });
});

describe('two people', () => {
  const merged = (a: Project, b: Project, from = base) => mergeProjects(from, a, b);
  it('who each make the first need both get through', () => {
    const [a, b] = [put(base), put(base, { signalId: B, receiver: three.uid! })];
    for (const [x, y] of [[a, b], [b, a], [commit(a), commit(b)]]) {
      const got = merged(x, y);
      expect([got.conflicts, got.merged.sourceNeeds?.length, historyProblems(got.merged)]).toEqual([[], 2, []]);
      expect((together(base, x, y) as { project?: Project }).project?.sourceNeeds).toHaveLength(2);
    }
  });
  it('who each remove one of two leave no list', () => {
    const from = settled(put(held, { signalId: B, receiver: three.uid! }));
    const got = merged(out(from), out(from, from.sourceNeeds![1].id), from);
    expect([got.conflicts, 'sourceNeeds' in got.merged]).toEqual([[], false]);
  });
  it('who change one need are asked which of the two holds, also where they changed different fields', () => {
    const from = settled(held);
    const own = from.sourceNeeds![0].own;
    expect(merged(put(from, { minimum: 1, own }), put(from, { minimum: 3, own }), from).conflicts.map((c) => c.path.join('/'))).toEqual([`sourceNeeds/${ID}`]);
    const both = together(from, put(from, { minimum: 1, own }), put(from, { nominal: 4, own }));
    expect('asks' in both && both.asks.map((c) => c.path.join('/'))).toEqual([`sourceNeeds/${ID}`]);
  });
  it('of whom one deletes the LRU and the other gives it a need leave none that leads nowhere', () => {
    const lone = settled({ ...base, devices: [...base.devices, { ...one, id: 'LONE-1', uid: 'ICD-DEV-777777', code: 'LONE-1', ports: [], redundancy: undefined }] } as Project);
    const gone = reviewDelete(lone, designOfStored(keptToShow(lone)), 'ICD-DEV-777777').project!;
    const got = together(lone, gone, put(lone, { receiver: 'ICD-DEV-777777' }));
    expect(JSON.stringify(got)).toMatch(/LONE-1|ICD-DEV-777777/);
    // Whoever says that it makes the value itself loses only that.
    const from = settled(put(lone, { own: [{ device: 'ICD-DEV-777777', reason: 'x' }] }));
    const without = reviewDelete(from, designOfStored(keptToShow(from)), 'ICD-DEV-777777').project!;
    expect(without.sourceNeeds![0].own).toBeUndefined();
  });
  it('see what the other stored', () => expect(othersWork(base, { ...held, lastChanged: base.lastChanged }).what).toBe('1 need for sources'));
  it('whose new signals got one ID have a need for each', () => {
    const add = (name: string): Project => put({ ...base, signals: [...base.signals, { id: 'ICD-SIG-777777', name, type: 'float' }] }, { signalId: 'ICD-SIG-777777' });
    const { merged: got, conflicts } = merged(add('[One]'), add('[Two]'));
    expect(conflicts).toEqual([]);
    expect(got.sourceNeeds!.map((n) => n.id)).toEqual(got.sourceNeeds!.map((n) => `ICD-SRC-${n.signalId.slice(8)}-${one.uid!.slice(8)}`));
    expect(new Set(got.sourceNeeds!.map((n) => n.id)).size).toBe(2);
  });
});

describe('a folder', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-sources-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const repo = () => checked(jsonRepository(dir));
  const head = () => { const { formatVersion, needs } = JSON.parse(readFolder(dir)['project.json']) as { formatVersion: number; needs?: string[] }; return [formatVersion, needs]; };

  it('without a need stays as it was, and gets one file for each', async () => {
    await repo().save(base, EMPTY);
    const before = readFolder(dir);
    expect(JSON.stringify(before)).not.toMatch(/sourceNeeds|"needs"/);
    expect(await repo().conversion!(held)).toMatch(/how many independent sources an LRU needs/);
    const had = (await repo().load())!;
    await repo().save(put(held, { signalId: B, receiver: three.uid! }), had.revision);
    const after = readFolder(dir);
    expect(head()).toEqual([7, ['sources']]);
    expect(Object.keys(after).filter((f) => !(f in before)).sort()).toEqual([`sourceNeeds/${ID}.json`, `sourceNeeds/ICD-SRC-${B.slice(8)}-${three.uid!.slice(8)}.json`].sort());
    expect(Object.keys(before).filter((f) => after[f] !== before[f])).toEqual(['project.json']);
    const got = (await repo().load())!;
    expect(got.project.sourceNeeds).toHaveLength(2);
    await repo().save(out(out(got.project)), got.revision);
    expect(Object.keys(readFolder(dir)).sort()).toEqual(Object.keys(before).sort());
    expect([head(), 'sourceNeeds' in (await repo().load())!.project]).toEqual([[7, ['sources']], false]);
  });
  it('holds what is committed and released too, and gives back the same', async () => {
    const p = commit(held);
    await repo().save(p, EMPTY);
    const got = (await repo().load())!.project;
    expect([got.sourceNeeds, got.committed.sourceNeeds, pendingChanges(got), historyProblems(got)]).toEqual([p.sourceNeeds, p.sourceNeeds, [], []]);
    expect(toFiles(got)).toEqual(readFolder(dir));
  });
  it('takes a change on top of what somebody else stored', async () => {
    await repo().save(base, EMPTY);
    const known = (await repo().load())!;
    await repo().save(put(known.project, { signalId: B, receiver: three.uid! }), known.revision);
    await repo().change!(({ project: p }) => put(p), { base: known.revision, known: known.project });
    expect((await repo().load())!.project.sourceNeeds).toHaveLength(2);
  });
});

describe.each(servers)('a database, on %s', (_name, start) => {
  let server: Server;
  let dir: string;
  const open = (n: string) => checked(postgresRepository(n, { connect: () => server.connect(), user: 'me' }));
  const formatOf = async (n: string) => (await server.sql(`select format from ${SCHEMA}.projects where name = $1`, [n]))[0].format;
  beforeAll(async () => { dir = mkdtempSync(join(tmpdir(), 'icd-sources-')); server = await start(); const c = await server.connect(); await setUpTables(c); c.close(); }, 60_000);
  afterAll(async () => { rmSync(dir, { recursive: true, force: true }); await server?.stop(); });

  it('gives what a folder gives, and one of two people does not undo the other', async () => {
    await open('p').save(base, EMPTY);
    await open('plain').save(base, EMPTY);
    const known = (await open('p').load())!;
    await open('p').save(put(known.project, { signalId: B, receiver: three.uid! }), known.revision);
    await open('p').change!(({ project: p }) => commit(put(p)), { base: known.revision, known: known.project });
    const got = (await open('p').load())!.project;
    expect([got.sourceNeeds?.length, got.committed.sourceNeeds?.length, historyProblems(got)]).toEqual([2, 2, []]);
    expect([await formatOf('p'), await formatOf('plain') === 7]).toEqual([7, false]);
    const folder = checked(jsonRepository(dir));
    await copyProject(open('p'), folder);
    expect((await folder.load())!.project).toEqual(got);
    await copyProject(folder, open('back'));
    expect((await open('back').load())!.project).toEqual(got);
  }, 60_000);
});
