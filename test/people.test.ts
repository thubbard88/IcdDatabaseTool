// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionHost, type Names } from '../src/extension/session';
import { gitUserName, UserName, type NameSources } from '../src/extension/userName';
import { checked } from '../src/storage/checked';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { readFolder, writeFolder } from './folder';
import { named, stored } from '../src/storage/names';
import type { ToWebview } from '../src/storage/messages';
import { designOf } from '../src/storage/migrate';
import { approve } from '../src/webview/lib/approvals';
import { candidateOf, release, releaseBlockers, withdrawRelease } from '../src/webview/lib/baselines';
import { commitChanges, markedItems, pendingChanges } from '../src/webview/lib/changes';
import { mergeProjects } from '../src/webview/lib/commits';
import { changeId } from '../src/webview/lib/diff';
import { markChanges, nameProblem, standingOf, standingText } from '../src/webview/lib/people';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { jsonStorage, memoryStorage, type Storage } from './storages';

const NOW = '2026-05-06T07:08:09.000Z';
const [S1, S2] = sampleProject().signals.map((s) => s.id);
const describeSignal = (p: Project, id: string, description: string): Project => ({ ...p, signals: p.signals.map((s) => (s.id === id ? { ...s, description } : s)) });
const says = (p: Project, ...path: string[]) => standingText(standingOf(p, p, path));
/** No errors and nothing uncommitted. */
function releasable(): Project {
  const p = sampleProject();
  delete p.roles['ICD-MSG-0150'].EICAS;
  p.signals.forEach((s) => delete s.latencyMs);
  return { ...p, committed: designOf(stored(p)) };
}

describe('marks of who changed what', () => {
  const p = sampleProject();
  it('name each record a save changes, adds or removes, and no other', () => {
    const next = { ...describeSignal(p, S1, 'new'), buses: p.buses.slice(1), subsystems: [...p.subsystems, { id: 'extra', name: 'Extra' }] };
    const marked = markChanges(p, next, 'Ann', NOW);
    expect(Object.keys(marked.lastChanged!).sort()).toEqual([`buses/${p.buses[0].id}`, `signals/${S1}`, 'subsystems/extra']);
    expect(marked.lastChanged![`buses/${p.buses[0].id}`]).toEqual({ by: 'Ann', at: NOW });
    expect(says(marked, 'signals', S1)).toBe('Last saved by Ann, 2026-05-06 07:08');
    expect(says(marked, 'signals', S2)).toBe('Last saved by: Not recorded');
  });
  it('pass over earlier people only where the record changed again', () => {
    const one = markChanges(p, describeSignal(describeSignal(p, S1, 'a'), S2, 'a'), 'Ann', NOW);
    const two = markChanges(one, describeSignal(one, S2, 'b'), 'Bob', NOW);
    expect([two.lastChanged![`signals/${S1}`].by, two.lastChanged![`signals/${S2}`].by]).toEqual(['Ann', 'Bob']);
  });
  it('cover what has no name of its own, such as a withdrawn approval, but add nothing for a commit or a draft message', () => {
    const base = releasable();
    const given = approve(base, candidateOf(base), 'Systems approval', 'R. Viewer', NOW).project;
    const key = `approvalRecords/Systems approval|${candidateOf(base).checksum}`;
    expect(Object.keys(markChanges(base, given, 'Ann', NOW).lastChanged!)).toEqual([key]);
    expect(markChanges(given, base, 'Bob', NOW).lastChanged![key]).toEqual({ by: 'Bob', at: NOW });
    const edited = markChanges(base, describeSignal(base, S1, 'x'), 'Ann', NOW);
    const committed = commitChanges(edited, pendingChanges(edited).map(changeId), { message: 'm', author: 'Bob', date: NOW });
    expect(markChanges(edited, committed, 'Bob', NOW).lastChanged).toEqual(edited.lastChanged);
    expect(markChanges(base, { ...base, commitDraft: 'half' }, 'Bob', NOW).lastChanged).toBeUndefined();
  });
  it('do not credit someone with what a script did to the record afterwards', () => {
    const marked = markChanges(p, describeSignal(p, S1, 'a'), 'Ann', NOW);
    expect(says(describeSignal(marked, S1, 'by a script'), 'signals', S1)).toMatch(/^Last saved by: Not recorded\. It was changed outside the workbench after Ann/);
  });
  it('find removed items too, and tell unsaved edits apart', () => {
    const gone = markChanges(p, { ...p, signals: p.signals.slice(1) }, 'Ann', NOW);
    expect(markedItems(gone, gone, S1).map((x) => standingText(x.standing))).toContain('Last saved by Ann, 2026-05-06 07:08');
    expect(standingText(standingOf(describeSignal(p, S1, 'x'), p, ['signals', S1]))).toBe('Your edits are not saved yet. Last saved by: Not recorded');
  });
  it('are never a conflict between two people', () => {
    const base = markChanges(p, describeSignal(p, S1, 'a'), 'Ann', NOW);
    const disk = markChanges(base, describeSignal(base, S1, 'b'), 'Bob', NOW);
    const { merged, conflicts } = mergeProjects(base, describeSignal(base, S2, 'c'), disk);
    expect(conflicts).toEqual([]);
    expect(merged.lastChanged).toEqual(disk.lastChanged);
  });
});

describe('people.json', () => {
  const p = sampleProject();
  const marked = markChanges(p, describeSignal(describeSignal(p, S1, 'a'), S2, 'a'), 'Ann "A" {x},', NOW);
  it('has a place for every record from the start, holds no mark until there is one, and an older folder opens without it', () => {
    const empty = toFiles(p)['people.json'];
    for (const s of p.signals) expect(empty).toContain(`  "signals/${s.id}":\n    null,\n`);
    expect(named(fromFiles(toFiles(p))).lastChanged).toBeUndefined();
    const { 'people.json': _none, ...without } = toFiles(p);
    expect(named(fromFiles(without)).lastChanged).toBeUndefined();
    expect(named(fromFiles(toFiles(marked)))).toEqual(marked);
    // A mark changes one line and moves none.
    const [a, b] = [empty, toFiles(marked)['people.json']].map((t) => t.split('\n'));
    expect(b).toHaveLength(a.length);
    expect(b.filter((line, i) => line !== a[i])).toHaveLength(2);
  });
  it('refuses a mark of the wrong shape, and damaged text', () => {
    const file = (text: string) => () => fromFiles({ ...toFiles(p), 'people.json': text });
    expect(file('{"signals/x": {"by": 4, "at": ""}}')).toThrow(/people\.json at signals\/x\.by: expected text/);
    expect(file('{"signals/x": ')).toThrow(/people\.json is not valid JSON/);
  });

  describe('in Git branches', () => {
    let dir: string;
    beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-people-')); });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd: dir, encoding: 'utf8', stdio: 'pipe', env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
    const write = (q: Project) => writeFolder(dir, toFiles(q));
    const last = p.signals[p.signals.length - 1].id;
    it.each([false, true])('two that edit different records merge without a stop and load with both names (merge=union: %s)', (union) => {
      const base = markChanges(p, describeSignal(p, S2, 'start'), 'Start', NOW);
      git('init', '-q', '-b', 'main');
      if (union) writeFileSync(join(dir, '.gitattributes'), 'people.json merge=union\n');
      write(base); git('add', '.'); git('commit', '-qm', 'base');
      git('checkout', '-qb', 'a'); write(markChanges(base, describeSignal(base, S1, 'A words'), 'Ann', NOW)); git('commit', '-qam', 'a');
      git('checkout', '-q', 'main'); write(markChanges(base, describeSignal(base, last, 'B words'), 'Bob', NOW)); git('commit', '-qam', 'b');
      try { git('merge', '-q', 'a'); } catch { /* conflicts */ }
      const open = git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
      expect(open).toEqual([]);
      const files = Object.fromEntries(Object.entries(readFolder(dir)).filter(([n]) => !n.startsWith('.')));
      const merged = named(fromFiles(files));
      expect([S1, S2, last].map((id) => says(merged, 'signals', id).slice(0, 19))).toEqual(['Last saved by Ann, ', 'Last saved by Start', 'Last saved by Bob, ']);
    });
    it('reads what is left between Git markers, or without a comma, taking the later mark for one record', () => {
      const line = (by: string, day: string, comma = '') => `  "signals/${S1}": {"by":"${by}","at":"2026-01-${day}"}${comma}`;
      for (const text of [
        `{\n<<<<<<< HEAD\n${line('New', '02')}\n=======\n${line('Old', '01')}\n>>>>>>> a\n}\n`,
        `{\n${line('New', '02')}\n${line('Old', '01', ',')}\n}\n`,
      ]) expect(named(fromFiles({ ...toFiles(p), 'people.json': text })).lastChanged![`signals/${S1}`].by).toBe('New');
    });
  });
});

describe('the name', () => {
  let setting: string | undefined;
  let git: string | undefined;
  let answer: string | undefined;
  let asked: string[];
  let writable: boolean;
  const sources: NameSources = {
    setting: () => setting, git: async () => git, computer: () => 'login',
    ask: async (proposal) => { asked.push(proposal); return answer; },
    keep: async (name) => { if (!writable) throw new Error('read only'); setting = name; },
  };
  beforeEach(() => { setting = ''; git = undefined; answer = undefined; asked = []; writable = true; });

  it('is the setting, then the Git name, without asking', async () => {
    git = 'Git Name';
    expect(await new UserName(sources).need()).toBe('Git Name');
    setting = '  Set   Name ';
    expect(await new UserName(sources).need()).toBe('Set Name');
    expect(asked).toEqual([]);
  });
  it('is asked for once, with the computer user name only as a proposal, and kept as the setting', async () => {
    answer = 'A. Engineer';
    const n = new UserName(sources);
    expect(await Promise.all([n.need(), n.need()])).toEqual(['A. Engineer', 'A. Engineer']);
    expect(await n.need()).toBe('A. Engineer');
    expect(asked).toEqual(['login']);
    expect(setting).toBe('A. Engineer');
  });
  it('is still known when the setting cannot be written', async () => {
    answer = 'A. Engineer';
    writable = false;
    const n = new UserName(sources);
    await n.need();
    expect(await n.need()).toBe('A. Engineer');
    expect(asked).toHaveLength(1);
  });
  it('is never an email address, wherever it comes from, nor a guess when the question is dismissed', async () => {
    git = 'me@example.invalid';
    const n = new UserName(sources);
    expect(await n.need()).toBeUndefined();
    expect(n.known).toBeUndefined();
    expect(await n.set('me@example.invalid')).toBeUndefined();
    expect(setting).toBe('');
    expect(nameProblem('Name <me@example.invalid>')).toMatch(/not an email address/);
  });
  it('comes from the Git settings of the first folder that has one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'icd-gitname-'));
    try {
      execFileSync('git', ['init', '-q'], { cwd: dir });
      execFileSync('git', ['config', 'user.name', 'Local Name'], { cwd: dir });
      expect(await gitUserName([join(dir, 'missing'), undefined, dir])).toBe('Local Name');
      expect(await gitUserName([dir], join(dir, 'no-such-git'))).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe.each([['files', jsonStorage], ['memory', memoryStorage]])('the extension host, with a project in %s', (_kind, make) => {
  let store: Storage;
  let posts: ToWebview[];
  let names: Names;
  beforeEach(() => { store = make(); posts = []; names = { known: 'Ann', need: async () => 'Ann' }; });
  afterEach(() => store.dispose());
  const last = <T extends ToWebview['type']>(type: T) => posts.filter((m): m is Extract<ToWebview, { type: T }> => m.type === type).pop();
  const stored = async () => (await checked(store.open()).load())!.project;
  let host: SessionHost;
  async function open(p?: Project) {
    if (p) store.put(p);
    host = new SessionHost(() => checked(store.open()), { post: (m) => posts.push(m), ask: async () => 'Save', error: () => {}, show: () => {}, reopen: () => {} }, { get known() { return names.known; }, need: () => names.need() });
    await host.start({ kind: 'folder', path: store.path });
  }
  let version = 0;
  async function save(project: Project) {
    const base = [...posts].reverse().find((m) => 'revision' in m) as { revision: string };
    posts = posts.filter((m) => m.type === 'project' || m.type === 'saved');
    await host.receive({ type: 'save', session: last('project')!.session, version: ++version, base: base.revision, project });
    return last('saveFailed')?.message;
  }
  const strict = (): Project => ({ ...releasable(), approvals: ['Systems approval'], missingApprovals: 'block' });

  it('marks a save itself, whatever marks the webview sent, and tells the webview', async () => {
    await open(sampleProject());
    const forged = { ...describeSignal(sampleProject(), S1, 'x'), lastChanged: { [`signals/${S2}`]: { by: 'Mallory', at: NOW } } };
    expect(await save(forged)).toBeUndefined();
    const p = await stored();
    expect(Object.entries(p.lastChanged!).map(([k, m]) => [k, m.by])).toEqual([[`signals/${S1}`, 'Ann']]);
    expect(last('saved')!.lastChanged).toEqual(p.lastChanged);
    names = { known: 'Bob', need: async () => 'Bob' };
    // Sent without any marks: the stored ones stay.
    expect(await save(describeSignal(describeSignal(sampleProject(), S1, 'x'), S2, 'y'))).toBeUndefined();
    expect([(await stored()).lastChanged![`signals/${S1}`].by, (await stored()).lastChanged![`signals/${S2}`].by]).toEqual(['Ann', 'Bob']);
  });
  it('marks every record of a first save into an empty folder', async () => {
    await open();
    expect(await save(sampleProject())).toBeUndefined();
    expect((await stored()).lastChanged![`signals/${S1}`].by).toBe('Ann');
  });
  it('also marks what is saved when the workbench is closed', async () => {
    await open(sampleProject());
    const { session, revision } = last('project')!;
    await host.receive({ type: 'draft', session, version: 1, base: revision, project: describeSignal(sampleProject(), S1, 'x') });
    await host.closed();
    expect((await stored()).lastChanged![`signals/${S1}`].by).toBe('Ann');
  });
  it('stores nothing without a name, and keeps the edits', async () => {
    names = { need: async () => undefined };
    await open(sampleProject());
    const before = store.held();
    expect(await save(describeSignal(sampleProject(), S1, 'x'))).toMatch(/no name was given/);
    expect(store.held()).toEqual(before);
    expect(host.unsaved).toBe(true);
  });
  it('refuses a new commit or release without a name, and leaves old ones alone', async () => {
    const p = releasable();
    await open(p);
    const edited = describeSignal(p, S1, 'x');
    const committed = commitChanges(edited, pendingChanges(edited).map(changeId), { message: 'm', author: 'Ann', date: NOW });
    expect(await save({ ...committed, history: [{ ...committed.history[0], author: undefined }, ...committed.history.slice(1)] })).toMatch(/Commit r119 has no usable name/);
    const released = release(p, candidateOf(p), '2.4', 'Ann', NOW).project;
    expect(await save({ ...released, baselines: [{ ...released.baselines[0], actor: 'a@b.invalid' }, ...released.baselines.slice(1)] })).toMatch(/Release 2\.4 has no usable name.*not an email/);
    expect(await save(committed)).toBeUndefined();
  });

  it('only warns by default, and marks who changed the rule', async () => {
    const p = releasable();
    await open(p);
    expect(await save({ ...p, missingApprovals: 'block' })).toBeUndefined();
    expect((await stored()).lastChanged!.missingApprovals.by).toBe('Ann');
    store.dispose(); store = make(); posts = [];
    await open(p);
    expect(await save(release(p, candidateOf(p), '2.4', 'Ann', NOW).project)).toBeUndefined();
    expect((await stored()).baselines[0].approvals!.missing).toHaveLength(3);
  });
  it('refuses a release that lacks an approval, however the webview made it', async () => {
    const p = strict();
    await open(p);
    const before = store.held();
    const forced = { ...release({ ...p, missingApprovals: 'warn' }, candidateOf(p), '2.4', 'Ann', NOW).project };
    // Under the rule, with the rule eased in the same save, and with the approval no longer asked for in the same save.
    for (const q of [{ ...forced, missingApprovals: 'block' as const }, forced, { ...forced, approvals: [] }]) {
      expect(await save(q)).toMatch(/Release 2\.4 cannot be stored.*lacks Systems approval/);
    }
    expect(store.held()).toEqual(before);
    // An approval of other content is none.
    const other = { role: 'Systems approval', name: 'R', date: NOW, revision: 'r1', checksum: 'other' };
    expect(await save({ ...forced, baselines: [{ ...forced.baselines[0], approvals: { given: [other], missing: [] } }, ...forced.baselines.slice(1)] })).toMatch(/lacks Systems approval/);
  });
  it('stores the release once every approval counts, and a rule eased by an earlier save', async () => {
    const p = strict();
    await open(p);
    const given = approve(p, candidateOf(p), 'Systems approval', 'R. Viewer', NOW).project;
    const r = release(given, candidateOf(given), '2.4', 'Ann', NOW, p);
    expect(r.error).toBeUndefined();
    expect(await save(r.project)).toBeUndefined();
    store.dispose(); store = make(); posts = [];
    await open(p);
    const eased: Project = { ...p, missingApprovals: 'warn' };
    expect(await save(eased)).toBeUndefined();
    expect(await save(release(eased, candidateOf(eased), '2.4', 'Ann', NOW).project)).toBeUndefined();
  });
  it('stores a whole project again after its data has gone, with releases from before the rule', async () => {
    const p = strict();
    await open(p);
    const old = { ...p, baselines: [{ ...p.baselines[0], id: 'x', actor: 'Ann' }] };
    store.put(old); posts = [];
    await open();
    const { session } = last('project')!;
    // What the webview does when the host says that nothing is stored any more.
    if (store.path.startsWith('memory')) return;
    rmSync(store.path, { recursive: true, force: true });
    await host.receive({ type: 'save', session, version: 90, base: 'empty', project: describeSignal(old, S1, 'x') });
    expect(last('saveFailed')).toBeUndefined();
    expect((await stored()).lastChanged).toEqual({ [`signals/${S1}`]: expect.objectContaining({ by: 'Ann' }) });
  });
});

describe('the rule in the workbench', () => {
  const p: Project = { ...releasable(), approvals: ['Systems approval'], missingApprovals: 'block' };
  it('names what is missing, and holds until the eased rule or shorter list is saved', () => {
    expect(releaseBlockers(p)).toEqual(['1 missing approval (Systems approval)']);
    expect(releaseBlockers({ ...p, missingApprovals: 'warn' }, p)).toHaveLength(1);
    expect(releaseBlockers({ ...p, approvals: [] }, p)).toHaveLength(1);
    expect(releaseBlockers({ ...p, missingApprovals: 'warn' })).toEqual([]);
    expect(release(p, candidateOf(p), '2.4', 'Ann', NOW).error).toMatch(/missing approval \(Systems approval\)/);
    expect(releaseBlockers({ ...emptyProject(), missingApprovals: 'block' }).join()).not.toMatch(/approval/);
  });
  it('lets a release that was not stored be withdrawn, and never a stored one', () => {
    const warn: Project = { ...p, missingApprovals: 'warn' };
    const released = release(warn, candidateOf(warn), '2.4', 'Ann', NOW).project;
    expect(withdrawRelease(released, warn)).toEqual(warn);
    expect(withdrawRelease(released, released)).toBe(released);
    const twice = release(released, candidateOf(released), '2.5', 'Ann', NOW).project;
    expect(withdrawRelease(twice, warn)).toEqual(released);
  });
});
