// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionHost } from '../src/extension/session';
import { ProjectFileError } from '../src/storage/checked';
import type { ToWebview } from '../src/storage/messages';
import { layoutOf, type FilePlace } from '../src/storage/layout';
import { migrate } from '../src/storage/migrate';
import { named, stored } from '../src/storage/names';
import { format2, readFolder, writeFolder } from './folder';
import { approvalStates } from '../src/webview/lib/approvals';
import { exportProblem } from '../src/webview/lib/baselines';
import { commitChanges, compareDesigns, designAt, pendingChanges, pendingItems } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { historyProblems, identityOf } from '../src/webview/lib/commits';
import { changeId } from '../src/webview/lib/diff';
import { rename } from '../src/webview/lib/rename';
import { projectRequirements } from '../src/webview/lib/requirements';
import type { Project } from '../src/webview/model/types';
import { checked, fromFiles, jsonRepository, toFiles } from './present';

/** What happens to a folder of format 1 on its way to the present one: references by ID come from format 2, files for commits and releases from format 3. That it says the same as before is in format1.test.ts. */

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-two-forms-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

type Json = Record<string, any>;
const NAMES = ['sample', 'worked', 'messy'];
const source = (name: string) => join(__dirname, 'fixtures/format1', name);
const readAll = (from: string) => Object.fromEntries(Object.entries(readFolder(from)).filter(([n]) => n.endsWith('.json')));
const put = (name: string) => cpSync(source(name), dir, { recursive: true });
const json = (n: string): Json => JSON.parse(readFileSync(join(dir, n), 'utf8'));
const write = (n: string, v: unknown) => writeFileSync(join(dir, n), JSON.stringify(v, null, 2) + '\n');
const repo = () => jsonRepository(dir, { settleMs: 5 });
const editSignal = (p: Project, description = 'edited', i = 1): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description } : s)) });
/** All that a person sees of a design, by which two readings of it are the same. */
const seen = (p: Project) => { const v = named(p); return { ...v, committed: undefined, history: v.history.length, baselines: v.baselines.length }; };

describe.each(NAMES)('the %s folder', (name) => {
  it('is not written by opening it, and has no change that was not there', async () => {
    put(name);
    const before = readAll(dir);
    const { project } = (await repo().load())!;
    named(project);
    expect(readAll(dir)).toEqual(before);
  });

  it('gets the new form with the next save, which is nobody\'s edit, and keeps commits and releases to the letter', async () => {
    put(name);
    const old = { changes: json('changes.json'), people: name === 'worked' ? json('people.json') : {} };
    const st = (await repo().load())!;
    const view = named(st.project);
    const pending = pendingChanges(view).map(changeId);
    const edited = editSignal(view);
    const posts: ToWebview[] = [];
    const host = new SessionHost(() => checked(repo()), { post: (m) => posts.push(m), ask: async () => 'Save', error: () => {}, show: () => {}, reopen: () => {} }, { known: 'Zoe', need: async () => 'Zoe' });
    try {
      await host.start({ kind: 'folder', path: dir });
      const opened = posts.find((m): m is Extract<ToWebview, { type: 'project' }> => m.type === 'project')!;
      await host.receive({ type: 'save', session: opened.session, version: 1, base: st.revision, project: edited });
      expect(posts.filter((m) => m.type === 'saveFailed')).toEqual([]);
    } finally { await host.start(undefined); }

    expect(json('project.json').formatVersion).toBe(4);
    const written = fromFiles(readAll(dir));
    expect(written.history).toEqual(old.changes.history);
    expect(written.baselines).toEqual(old.changes.baselines);
    // To the letter: the order of the fields too.
    expect(JSON.stringify(written.baselines)).toBe(JSON.stringify(old.changes.baselines));
    const people = written.lastChanged ?? {};
    expect(Object.entries(people).filter(([, m]) => m.by === 'Zoe').map(([k]) => k)).toEqual([`signals/${view.signals[1].id}`]);
// The rest keep their names. Where a message and its roles are one record now, the later of the two counts.
    for (const [k, m] of Object.entries(old.people as NonNullable<Project['lastChanged']>)) {
      const [collection, id] = [k.slice(0, k.indexOf('/')), k.slice(k.indexOf('/') + 1)];
      // Devices went by name in format 1.
      const device = collection === 'devices' ? view.devices.find((x) => x.id === id)?.uid : undefined;
      // One that was renamed since has a mark for its new name too.
      if (collection === 'devices' && !device) continue;
      const now = people[device ? `devices/${device}` : k.replace(/^roles\//, 'messages/')];
      expect(now, k).toBeDefined();
      if (now.by !== 'Zoe') expect(now.at >= m.at, k).toBe(true);
    }
    const said = (marks: object) => new Set(Object.values(marks as Record<string, { by: string; at: string }>).map((m) => `${m.by} ${m.at}`));
    expect([...said(people)].filter((x) => !x.startsWith('Zoe ') && !said(old.people).has(x))).toEqual([]);

    const back = named((await repo().load())!.project);
    expect(pendingChanges(back).map(changeId).filter((x) => !pending.includes(x))).toEqual([`signals/${view.signals[1].id}/description`]);
    expect(seen(back)).toEqual({ ...seen(edited), lastChanged: back.lastChanged });
    expect(runChecks(back).findings.map((f) => f.id)).toEqual(runChecks(edited).findings.map((f) => f.id));
    // Written once more, it is the same to the byte.
    expect(toFiles(back)).toEqual(readAll(dir));
  });
});

describe('what was given out before', () => {
  it('releases keep their checksums and can be exported, also after a rename', async () => {
    const p = named(fromFiles(readAll(source('worked'))));
    const old = JSON.parse(readAll(source('worked'))['changes.json']).baselines as Json[];
    const q = named(fromFiles(toFiles(rename(p, 'devices', 'FCC-A', 'FLIGHT-1'))));
    expect(q.baselines.map((b) => [b.label, b.checksum, b.id])).toEqual(old.map((b) => [b.label, b.checksum, b.id]));
    const kept = q.baselines.filter((b) => b.snapshot);
    expect(kept.length).toBeGreaterThan(0);
    for (const b of kept) {
      expect(exportProblem(b)).toBeUndefined();
      expect(b.snapshot!.devices.map((d) => d.id)).toContain('FCC-A');
    }
  });
  it('approvals of the committed design still count', () => {
    const p = named(fromFiles(readAll(source('worked'))));
    const given = p.approvalRecords ?? [];
    expect(given.length).toBeGreaterThan(0);
    // Which of them count is in the recorded answers, which format1.test.ts compares.
    expect(approvalStates(p).filter((s) => s.current).length).toBeGreaterThan(0);
    const after = named(fromFiles(toFiles(p)));
    expect(approvalStates(after)).toEqual(approvalStates(p));
  });
  it('commits explain the design, and every version can be rebuilt, across the change of form', () => {
    let p = named(fromFiles(readAll(source('worked'))));
    const old = p.history.filter((h) => h.changes);
    const then = old.map((h) => designAt(p, identityOf(h)));
    p = rename(p, 'devices', 'FCC-A', 'FLIGHT-1');
    p = commitChanges(p, pendingChanges(p).map(changeId), { message: 'Rename', author: 'Zoe', date: '2026-05-05T05:05:05Z' });
    p = named(fromFiles(toFiles(p)));
    expect(historyProblems(p)).toEqual([]);
    expect(old.map((h) => designAt(p, identityOf(h)))).toEqual(then);
    expect(p.history.slice(1).filter((h) => h.changes)).toEqual(old);
    const [was, now] = [designAt(p, identityOf(p.history[1]))!, designAt(p, identityOf(p.history[0]))!];
    const items = compareDesigns(was, now).filter((i) => i.collection === 'devices');
    expect(items.find((i) => i.key === 'devices/ICD-DEV-0004')!.changes.map((c) => [c.before, c.after])).toContainEqual(['FCC-A', 'FLIGHT-1']);
  });
});

describe('names that are hard to refer to', () => {
  const messy = () => named(fromFiles(readAll(source('messy'))));
  it('keep dangling references, doubles and odd names through a save, and report them', () => {
    const p = messy();
    const back = named(fromFiles(toFiles(p)));
    expect(back).toEqual(p);
    const text = JSON.stringify(runChecks(back).findings);
    for (const x of ['GONE', 'CAN-Z', 'can-a', 'TWICE', 'Dup', 'ICD-BUS-0904']) expect(text, x).toContain(x);
  });
  it('are read the same however often they are saved, also the text of a record that refers to nothing', () => {
    const p = messy();
    const gone = p.connectors.findIndex((c) => c.dev === 'GONE');
    const typed = { ...p, connectors: p.connectors.map((c, i) => (i === gone ? { ...c, pins: { 1: ['a', 'can-a', 'In', '22', 'FCC-A, {ICD-DEV-0008} and {{ICD-DEV-0008}'] as typeof c.pins[string] } } : c)), realizations: p.realizations.map((r, i) => (i ? r : { ...r, bus: 'NOWHERE', title: 'To {ICD-DEV-0008}' })) };
    let q: Project = typed;
    for (let i = 0; i < 3; i++) {
      const files = toFiles(q);
      q = named(fromFiles(files));
      expect(q).toEqual(named(stored(typed)));
      expect(toFiles(q)).toEqual(files);
    }
    expect([q.connectors[gone].pins, q.realizations[0].title]).toEqual([typed.connectors[gone].pins, 'To {ICD-DEV-0008}']);
  });
  it('can be mended by a rename: one of two with the same name', () => {
    const base = messy();
    // With end-to-end limits, so that findings name the receivers that are late.
    const p = { ...base, signals: base.signals.map((s) => ({ ...s, endToEndMs: 20 })) };
    // On the screens a reference by the name means the first of them, and so it stays.
    const roles = (x: Project, d: string) => Object.entries(x.roles).filter(([, row]) => row[d]).map(([m]) => m);
    expect(roles(p, 'TWICE').length).toBeGreaterThan(0);
    const q = rename(p, 'devices', 'TWICE', 'ONCE');
    expect(q.devices.filter((d) => d.id === 'ONCE')).toHaveLength(1);
    expect(q.devices.filter((d) => d.id === 'TWICE')).toHaveLength(1);
    expect([roles(q, 'ONCE'), roles(q, 'TWICE')]).toEqual([roles(p, 'TWICE'), []]);
    expect(named(fromFiles(toFiles(q)))).toEqual(q);
    expect(runChecks(q).findings.filter((f) => f.text.includes('TWICE')).length).toBeLessThan(runChecks(p).findings.filter((f) => f.text.includes('TWICE')).length);
  });
  it('a rename to an ordinary name leaves requirement IDs and every other record as they are', () => {
    const p = messy();
    const q = rename(p, 'devices', 'constructor', 'ORDINARY');
    expect(q.devices.some((d) => d.id === 'ORDINARY')).toBe(true);
    expect(projectRequirements(q).map((r) => r.id)).toEqual(projectRequirements(p).map((r) => r.id));
    expect(pendingItems(q).length - pendingItems(p).length).toBeLessThanOrEqual(1);
  });
});

describe('files of format 1 and 2 together', () => {
  const old = readAll(source('worked'));
  // With the marks as format 2 has them, for messages and roles. Reading moves them to the records of format 4.
  const raw = Object.assign({}, ...layoutOf(2).places.map((p) => { const { file, keys } = p as FilePlace; const v = JSON.parse(old[file]); return keys.length === 1 ? { [keys[0]]: v } : v; }));
  const now = format2({ ...fromFiles(old), lastChanged: migrate(raw).lastChanged });
  const whole = seen(fromFiles(old));
  /** Reads it right, or says in plain words why not. Never anything else. */
  const outcome = (files: Record<string, string>): 'right' | string => {
    let p: Project;
    try { p = fromFiles(files); } catch (e) {
      expect(e).toBeInstanceOf(ProjectFileError);
      return (e as Error).message;
    }
    expect(seen(p)).toEqual(whole);
    return 'right';
  };
  const mix = (isNew: (n: string) => boolean) => Object.fromEntries(Object.keys(old).map((n) => [n, isNew(n) ? now[n] : old[n]]));
  it.each(Object.keys(readAll(source('worked'))))('%s alone in the old form, or alone in the new one', (n) => {
    const results = { old: outcome(mix((x) => x !== n)), new: outcome(mix((x) => x === n)) };
    if (n !== 'project.json') expect(results.old).toBe('right');
    else expect(results.old).toMatch(/project\.json/);
    // Without the names that project.json of the newer form holds, IDs cannot be read.
    if (n === 'people.json' || n === 'signals.json' || n === 'messages.json' || n === 'project.json') expect(results.new).toBe('right');
    else expect(results.new).toMatch(/Take project\.json/);
  });
  it('in any mixture', () => {
    let seed = 11;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const results = Array.from({ length: 80 }, () => outcome(mix(() => rnd() < 0.5)));
    expect(results.filter((x) => x === 'right').length).toBeGreaterThan(20);
  });
});

describe('a real Git merge of branches in format 1 and 2', () => {
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8', stdio: 'pipe' });
  const start = (name = 'sample') => { put(name); git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'old'); };
  /** The same by version 0.0.21, which writes format 2. */
  const save2 = async (change: (p: Project) => Project) => { const p = stored(change(named((await repo().load())!.project))); writeFolder(dir, format2(p)); git('add', '-A'); git('commit', '-qm', 'saved'); };

  it('of a branch in the old form and one in the new reads both right', async () => {
    start();
    git('checkout', '-qb', 'new');
    await save2((p) => editSignal(p));
    git('checkout', '-q', 'main');
    // The older version: one signal, and one device with a new port on a bus, by name.
    const signals = json('signals.json') as unknown as Json[];
    signals[4].description = 'from the old branch';
    write('signals.json', signals);
    git('commit', '-qam', 'old edit');
    git('merge', '-q', 'new');
    const p = named((await repo().load())!.project);
    expect([p.signals[1].description, p.signals[4].description]).toEqual(['edited', 'from the old branch']);
    expect(pendingChanges(p).map(changeId)).toEqual(expect.arrayContaining([`signals/${p.signals[1].id}/description`, `signals/${p.signals[4].id}/description`]));
  });

  it('that took a file of the old form whole, with a new reference in it, reads that too', async () => {
    start();
    git('checkout', '-qb', 'new');
    await save2((p) => editSignal(p));
    git('checkout', '-q', 'main');
    const routing = json('routing.json');
    routing['ICD-MSG-0170'] = { ...routing['ICD-MSG-0170'], 'FCC-B': 'S' };
    write('routing.json', routing);
    git('commit', '-qam', 'old edit');
    expect(() => git('merge', '-q', 'new')).toThrow();
    await expect(repo().load()).rejects.toThrow(/routing\.json holds a Git merge that is not finished/);
    git('checkout', '--ours', 'routing.json');
    const p = named((await repo().load())!.project);
    expect(p.roles['ICD-MSG-0170']['FCC-B']).toBe('S');
    expect(p.signals[1].description).toBe('edited');
  });

  it('of two branches that each went to the new form agrees on every ID', async () => {
    start('worked');
    git('checkout', '-qb', 'one');
    await save2((p) => editSignal(p, 'one', 1));
    git('checkout', '-q', 'main');
    await save2((p) => editSignal(p, 'two', 5));
    git('merge', '-q', 'one');
    const p = named((await repo().load())!.project);
    expect([p.signals[1].description, p.signals[5].description]).toEqual(['one', 'two']);
    expect(runChecks(p).findings.map((f) => f.id)).toEqual(runChecks(editSignal(editSignal(named(fromFiles(readAll(source('worked')))), 'one', 1), 'two', 5)).findings.map((f) => f.id));
  });

  it('of a rename and an edit of the same device has no conflict', async () => {
    start();
    await save2((p) => p.devices.length ? editSignal(p) : p);
    git('checkout', '-qb', 'renamed');
    await save2((p) => rename(p, 'devices', 'FCC-A', 'FLIGHT-1'));
    git('checkout', '-q', 'main');
    await save2((p) => ({ ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, sampling: { method: 'zoh', rateHz: 123 } } : d)), roles: { ...p.roles, 'ICD-MSG-0170': { ...p.roles['ICD-MSG-0170'], 'FCC-A': 'S' } } }));
    git('merge', '-q', 'renamed');
    const p = named((await repo().load())!.project);
    expect(p.devices.find((d) => d.id === 'FLIGHT-1')).toMatchObject({ sampling: { rateHz: 123 }, uid: 'ICD-DEV-0004' });
    expect(p.roles['ICD-MSG-0170']['FLIGHT-1']).toBe('S');
  });

  it('of two branches that each added a device with the same ID is refused, with the reason', async () => {
    start();
    await save2((p) => editSignal(p));
    const add = (name: string) => (p: Project): Project => ({ ...p, devices: [...p.devices, { id: name, title: name, ports: [], diagram: { x: 0, y: 0 } }] });
    git('checkout', '-qb', 'one');
    await save2(add('ONE'));
    git('checkout', '-q', 'main');
    await save2(add('TWO'));
    expect(() => git('merge', '-q', 'one')).toThrow();
    // Settled by hand the way anyone would: both devices kept.
    write('devices.json', [...JSON.parse(git('show', 'main:devices.json')), JSON.parse(git('show', 'one:devices.json')).at(-1)]);
    const ids = (json('devices.json') as unknown as Json[]).map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length - 1);
    await expect(repo().load()).rejects.toThrow(/ICD-DEV-0008/);
  });
});
