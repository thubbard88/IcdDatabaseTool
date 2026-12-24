// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionHost } from '../src/extension/session';
import { FILES, fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named, stored } from '../src/storage/names';
import { JsonRepository } from '../src/storage/jsonRepository';
import { designOf } from '../src/storage/migrate';
import { ConflictError } from '../src/storage/repository';
import { candidateOf, release, releaseBlockers } from '../src/webview/lib/baselines';
import { commitChanges, designAt, pendingChanges } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { heads, historyProblems, identityOf, labelOf, mergeProjects } from '../src/webview/lib/commits';
import { changeId, conflictId, diff, revertChanges } from '../src/webview/lib/diff';
import { sampleProject } from '../src/webview/model/sample';
import type { Design, Project } from '../src/webview/model/types';

const DATE = '2026-01-02T03:04:05Z';
/** The sample with nothing pending, at r118. */
const clean = (): Project => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)), commitDraft: '' }; };
const commit = (p: Project, author: string, date = DATE) => commitChanges(p, pendingChanges(p).map(changeId), { author, message: `${author} did it`, date });
const describeSignal = (p: Project, description: string, i = 1): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description } : s)) });
const addBus = (p: Project, name = 'CAN-C'): Project => ({ ...p, buses: [...p.buses, { ...p.buses[0], id: `ICD-BUS-${name}`, name }] });
const hasBus = (d: Design | undefined, name = 'CAN-C') => d!.buses.some((b) => b.name === name);
const words = (d: Design | undefined, i = 1) => d!.signals[i].description;
const labels = (p: Project) => p.history.map((h) => h.rev);
const reopen = (p: Project) => named(fromFiles(toFiles(p)));

/** Every version can be rebuilt, and the history agrees with the committed design. */
const sound = (p: Project) => {
  expect(historyProblems(p)).toEqual([]);
  p.history.filter((h) => h.changes).forEach((h) => expect(designAt(p, identityOf(h))).toBeDefined());
};

describe('two people who both commit, in one folder', () => {
  const base = clean();
  const theirs = commit(describeSignal(base, 'A words'), 'A');
  const mine = commit(addBus(base), 'B');

  it('keeps both records in a defined order, asks nothing, and rebuilds every version', () => {
    expect([theirs.history[0].rev, mine.history[0].rev]).toEqual(['r119', 'r119']);
    const { merged, conflicts, notes } = mergeProjects(base, mine, theirs);
    expect(conflicts).toEqual([]);
    expect(merged.history.slice(0, 3).map((h) => [h.rev, h.author])).toEqual([['r120', 'B'], ['r119', 'A'], ['r118', undefined]]);
    expect(notes).toEqual(['Your commit r119 is now r120, because someone else stored theirs first.']);
    // The stored record is not rewritten, and neither changes its identity.
    expect(merged.history[1]).toBe(theirs.history[0]);
    expect(merged.history[0].id).toBe(mine.history[0].id);
    // It now stands on the stored one, so the history is one line again.
    expect(merged.history[0].parents).toEqual([identityOf(theirs.history[0])]);
    expect(pendingChanges(merged)).toEqual([]);
    expect([hasBus(designAt(merged, 'r120')), words(designAt(merged, 'r120'))]).toEqual([true, 'A words']);
    expect([hasBus(designAt(merged, 'r119')), words(designAt(merged, 'r119'))]).toEqual([false, 'A words']);
    expect(designAt(merged, 'r118')).toEqual(base.committed);
    sound(merged);
    sound(reopen(merged));
  });

  it('ends the same way through a real folder, whoever saves second', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'icd-two-'));
    try {
      const [a, b] = [new JsonRepository(dir), new JsonRepository(dir)];
      const revision = await a.save(base, 'empty');
      await a.save(theirs, revision);
      const e = await b.save(mine, revision).catch((x) => x);
      expect(e).toBeInstanceOf(ConflictError);
      const { merged } = mergeProjects(base, mine, e.stored.project);
      await b.save(merged, e.stored.revision);
      const back = (await a.load())!.project;
      expect(back.history.slice(0, 2).map((h) => h.author)).toEqual(['B', 'A']);
      sound(back);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps several unsaved commits in order on top of several stored ones', () => {
    const disk = commit(describeSignal(commit(describeSignal(base, 'A1'), 'A'), 'A2', 2), 'A');
    const local = commit(addBus(commit(addBus(base), 'B'), 'CAN-D'), 'B');
    const { merged, conflicts } = mergeProjects(base, local, disk);
    expect(conflicts).toEqual([]);
    expect(labels(merged).slice(0, 5)).toEqual(['r122', 'r121', 'r120', 'r119', 'r118']);
    expect([hasBus(designAt(merged, 'r121')), hasBus(designAt(merged, 'r121'), 'CAN-D')]).toEqual([true, false]);
    expect(designAt(merged, 'r120')).toEqual(disk.committed);
    sound(merged);
  });

  it('keeps an unsaved commit when only the stored working files changed', () => {
    const { merged } = mergeProjects(base, mine, describeSignal(base, 'not committed'));
    expect(merged.history).toEqual(mine.history);
    expect(pendingChanges(merged).map(changeId)).toEqual([changeId(diff(base.committed, describeSignal(base, 'not committed'))[0])]);
    sound(merged);
  });

  it('takes a stored commit in under uncommitted edits', () => {
    const { merged } = mergeProjects(base, addBus(base), theirs);
    expect(merged.history).toBe(theirs.history);
    expect(pendingChanges(merged)).toHaveLength(1);
    sound(merged);
  });

  it('does not list a change twice when both committed the same pending one', () => {
    const start = describeSignal(base, 'pending');
    const { merged, conflicts } = mergeProjects(start, commit(addBus(start), 'B'), commit(start, 'A'));
    expect(conflicts).toEqual([]);
    expect(merged.history[0].changes!.map((c) => c.path[0])).toEqual(['buses']);
    sound(merged);
    // Nothing of it is left to record, but the commit and its message are still there.
    const both = mergeProjects(start, commit(start, 'B'), commit(start, 'A')).merged;
    expect(both.history[0]).toMatchObject({ rev: 'r120', author: 'B', message: 'B did it', changes: [] });
    sound(both);
  });
});

describe('two commits to the same value', () => {
  const base = clean();
  const theirs = commit(describeSignal(base, 'A words'), 'A');
  const mine = commit(describeSignal(base, 'B words'), 'B');
  const ask = mergeProjects(base, mine, theirs);
  const choose = (how: 'local' | 'disk') => mergeProjects(base, mine, theirs, Object.fromEntries(ask.conflicts.map((c) => [conflictId(c), how])));

  it('asks once, about the design and never about the records', () => {
    expect(ask.conflicts.map((c) => c.path)).toEqual([['signals', base.signals[1].id, 'description']]);
  });
  it.each(['local', 'disk'] as const)('keeps both records and a true history when %s is chosen', (how) => {
    const { merged, notes } = choose(how);
    expect(labels(merged).slice(0, 2)).toEqual(['r120', 'r119']);
    expect(merged.history[0].changes).toEqual([{ path: ask.conflicts[0].path, before: 'A words', after: 'B words' }]);
    expect(words(designAt(merged, 'r119'))).toBe('A words');
    expect(words(merged)).toBe(how === 'local' ? 'B words' : 'A words');
    // Going back on a commit is itself a change to be committed.
    expect(pendingChanges(merged)).toHaveLength(how === 'local' ? 0 : 1);
    expect(notes.some((n) => /pending change/.test(n))).toBe(how === 'disk');
    sound(merged);
  });
  it.each([
    ['they removed what I edited', (p: Project) => ({ ...p, mappings: p.mappings.slice(1) }), (p: Project) => ({ ...p, mappings: p.mappings.map((m, i) => (i ? m : { ...m, variable: 'mine' })) })],
    ['I removed what they edited', (p: Project) => ({ ...p, mappings: p.mappings.map((m, i) => (i ? m : { ...m, variable: 'theirs' })) }), (p: Project) => ({ ...p, mappings: p.mappings.slice(1) })],
  ])('stays true when %s', (_what, them, me) => {
    const [l, d] = [commit(me(base), 'B'), commit(them(base), 'A')];
    const { conflicts } = mergeProjects(base, l, d);
    expect(conflicts).toHaveLength(1);
    for (const how of ['local', 'disk'] as const) {
      const { merged } = mergeProjects(base, l, d, { [conflictId(conflicts[0])]: how });
      expect(labels(merged).slice(0, 2)).toEqual(['r120', 'r119']);
      expect(designAt(merged, 'r119')).toEqual(d.committed);
      sound(merged);
    }
  });
});

describe('labels people already cite', () => {
  it('an unsaved commit that a baseline names keeps its label, and the two are told apart', () => {
    const base = clean();
    const theirs = commit(describeSignal(base, 'A words'), 'A');
    let mine = commit(addBus(base), 'B');
    mine = { ...mine, baselines: [{ label: '2.4', state: 'Released', revision: 'r119', id: '2.4-r119-x', snapshot: mine.committed }, ...mine.baselines] };
    const { merged, notes } = mergeProjects(base, mine, theirs);
    expect(labels(merged).slice(0, 2)).toEqual(['r119', 'r119']);
    expect(notes[0]).toMatch(/keeps its label because a baseline names it/);
    const [b, a] = merged.history;
    expect(new Set([labelOf(merged.history, a), labelOf(merged.history, b), 'r119']).size).toBe(3);
    // The label alone no longer says which, so it is not guessed.
    expect(designAt(merged, 'r119')).toBeUndefined();
    expect(hasBus(designAt(merged, identityOf(a)))).toBe(false);
    expect(hasBus(designAt(merged, identityOf(b)))).toBe(true);
    sound(merged);
  });
  it('a folder from before IDs loads unchanged, is written back unchanged, and takes new commits', () => {
    const strip = (p: Project): Project => ({ ...p, history: p.history.map(({ id: _i, parents: _p, design: _d, ...r }) => r) });
    const old = strip(commit(addBus(commit(describeSignal(clean(), 'one'), 'A')), 'B'));
    const files = toFiles(old);
    const p = named(fromFiles(files));
    expect(toFiles(p)).toEqual(files);
    expect(labels(p).slice(0, 3)).toEqual(['r120', 'r119', 'r118']);
    sound(p);
    const next = commit(describeSignal(p, 'two', 2), 'C');
    expect(next.history[0].parents).toEqual([identityOf(p.history[0])]);
    expect(next.history.slice(1)).toEqual(p.history);
    sound(reopen(next));
    // An older version commits on top, without IDs, and keeps those it finds.
    const mixed = commit(addBus(next, 'CAN-E'), 'old');
    const { id: _i, parents: _p, design: _d, ...plain } = mixed.history[0];
    sound(reopen({ ...mixed, history: [plain, ...mixed.history.slice(1)] }));
  });
});

it('reverting removals side by side puts them back in order', () => {
  const l = (...ids: string[]) => ({ signals: ids.map((id) => ({ id })) });
  for (const [x, y] of [[l('a', 'b', 'c', 'd'), l('a', 'd')], [l('a', 'b', 'c'), l('x', 'y')], [l('a', 'b', 'c', 'd'), l('x', 'a', 'y', 'z', 'd', 'w')]]) expect(revertChanges(y, diff(x, y))).toEqual(x);
});

it('holds for any mixture of edits and commits on both sides', () => {
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const drop = <T,>(xs: T[]) => { const i = rnd(xs.length); return xs.filter((_, k) => k !== i); };
  const insert = <T,>(xs: T[], x: T) => { const i = rnd(xs.length + 1); return [...xs.slice(0, i), x, ...xs.slice(i)]; };
  let made = 0;
  const edit = (p: Project): Project => {
    made += 1;
    switch (rnd(6)) {
      case 0: return describeSignal(p, `words ${made}`, rnd(4));
      case 1: return { ...p, mappings: drop(p.mappings) };
      case 2: return { ...p, mappings: insert(p.mappings, { device: 'DCU', signalId: `S${rnd(6)}-${rnd(3)}`, variable: `v${made}`, type: 'float', requirement: '' }) }
      case 3: return { ...p, mappings: p.mappings.map((m, i) => (i === made % 3 ? { ...m, variable: `w${made}` } : m)) };
      case 4: return { ...p, messages: p.messages.map((m, i) => (i === rnd(2) ? { ...m, signalIds: drop(m.signalIds) } : m)) };
      default: return { ...p, roles: { ...p.roles, 'ICD-MSG-0143': { ...p.roles['ICD-MSG-0143'], DCU: rnd(2) ? 'S' : 'P' } } };
    }
  };
  const unique = (p: Project) => new Set(p.mappings.map((m) => m.device + m.signalId)).size === p.mappings.length;
  const work = (start: Project, author: string): Project => {
    let p = start;
    for (let n = 1 + rnd(6); n > 0; n--) {
      const next = edit(p);
      if (unique(next)) p = next;
      if (rnd(2)) {
        // Sometimes only part of what is pending.
        const ids = pendingChanges(p).map(changeId).filter(() => rnd(4) > 0);
        p = commitChanges(p, ids, { author, message: `${made}`, date: DATE });
      }
    }
    return p;
  };
  for (let round = 0; round < 60; round++) {
    const base = work(clean(), 'start');
    const [local, disk] = [work(base, 'B'), work(base, 'A')];
    const { conflicts } = mergeProjects(base, local, disk);
    expect(conflicts.filter((c) => c.path[0] === 'history' || c.path[0] === 'committed')).toEqual([]);
    const { merged } = mergeProjects(base, local, disk, Object.fromEntries(conflicts.map((c) => [conflictId(c), rnd(2) ? 'local' : 'disk'])));
    const ids = merged.history.map(identityOf);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(ids)).toEqual(new Set([...local.history, ...disk.history].map(identityOf)));
    expect(new Set(labels(merged)).size).toBe(ids.length);
    sound(merged);
    expect(designAt(merged, identityOf(disk.history[0]))).toEqual(disk.committed);
    expect(designAt(merged, 'r118')).toEqual(clean().committed);
  }
});

describe('two Git branches', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-git-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd: dir, encoding: 'utf8', stdio: 'pipe', env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  const write = (files: Record<string, string>) => Object.entries(files).forEach(([n, t]) => writeFileSync(join(dir, n), t));
  const read = (name: string) => readFileSync(join(dir, name), 'utf8');
  const repo = () => new JsonRepository(dir);
  /** Branches `a` and `main` from one start; gives the files Git could not merge. */
  const branches = (base: Project, a: Project, b: Project): string[] => {
    git('init', '-q', '-b', 'main');
    write(toFiles(base)); git('add', '.'); git('commit', '-qm', 'base');
    git('checkout', '-qb', 'a'); write(toFiles(a)); git('commit', '-qam', 'a');
    git('checkout', '-q', 'main'); write(toFiles(b)); git('commit', '-qam', 'b');
    try { git('merge', '-q', 'a'); } catch { /* conflicts */ }
    return git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
  };
  /** Takes one side at each place Git marked. */
  const side = (text: string, which: 'ours' | 'theirs') => text.replace(/^<{7}[^\n]*\n([\s\S]*?)^={7}\n([\s\S]*?)^>{7}[^\n]*\n/gm, (_, ours, theirs) => (which === 'ours' ? ours : theirs));
  const put = (value: unknown) => writeFileSync(join(dir, 'changes.json'), JSON.stringify(value, null, 2) + '\n');

  const base = clean();
  const a = commit(describeSignal(base, 'A words'), 'A');
  const b = commit(addBus(base), 'B');

  it('commits on different records stop only in changes.json, which is reported by name and not written over', async () => {
    expect(branches(base, a, b)).toEqual(['changes.json']);
    await expect(repo().load()).rejects.toThrow(/^changes\.json holds a Git merge that is not finished.*keep every commit record/);
    // Neither branch was saved by the workbench, so there is no people.json.
    const there = Object.keys(FILES).filter((name) => existsSync(join(dir, name)));
    expect(Object.keys(FILES).filter((name) => !there.includes(name))).toEqual(['people.json']);
    const before = there.map(read);
    await expect(repo().save(b, 'anything')).rejects.toThrow(/Nothing was written.*changes\.json/);
    expect(there.map(read)).toEqual(before);
  });

  it('with both records kept, both load, are told apart, and every version is right', async () => {
    branches(base, a, b);
    const ours = JSON.parse(side(read('changes.json'), 'ours'));
    const theirs = JSON.parse(side(read('changes.json'), 'theirs'));
    // Git put the two committed designs together by itself.
    expect(ours.committed).toEqual(theirs.committed);
    put({ ...ours, history: [ours.history[0], ...theirs.history] });
    const p = (await repo().load())!.project;
    expect(p.history.slice(0, 2).map((h) => [h.rev, h.author])).toEqual([['r119', 'B'], ['r119', 'A']]);
    const [mine, other] = p.history;
    expect(labelOf(p.history, mine)).not.toBe(labelOf(p.history, other));
    expect([hasBus(designAt(p, identityOf(other))), words(designAt(p, identityOf(other)))]).toEqual([false, 'A words']);
    expect(designAt(p, 'r118')).toEqual(base.committed);
    expect(pendingChanges(p)).toEqual([]);
    sound(p);
    // The next commit is made on both, and gets a label of its own.
    expect(heads(p.history)).toHaveLength(2);
    const next = commit(describeSignal(p, 'later', 2), 'C');
    expect(next.history[0]).toMatchObject({ rev: 'r120', parents: [identityOf(mine), identityOf(other)] });
    sound(reopen(next));
  });

  it.each(['ours', 'theirs'] as const)('with only %s kept, the lost record is noticed on load and in Checks', async (which) => {
    branches(base, a, b);
    writeFileSync(join(dir, 'changes.json'), side(read('changes.json'), which));
    const p = (await repo().load())!.project;
    expect(historyProblems(p).map((x) => x.text)).toEqual([expect.stringMatching(/^The committed design is not what r119 left.*its record was lost/)]);
    expect(runChecks(p).findings.filter((f) => f.rule === 'history')).toMatchObject([{ level: 'Warning', where: 'changes' }]);
    const said: string[] = [];
    const h = new SessionHost(() => repo(), { post: () => {}, ask: async () => undefined, error: (m) => said.push(m), show: () => {}, reopen: () => {} }, { need: async () => 'me' });
    await h.start({ kind: 'folder', path: dir });
    expect(said).toEqual([expect.stringMatching(/history and the committed design do not agree/)]);
    // Committing on top does not hide it.
    expect(historyProblems(commit(describeSignal(p, 'later', 2), 'C'))).toHaveLength(1);
  });

  it('with the whole of one changes.json taken, the other change comes back as pending', async () => {
    branches(base, a, b);
    git('checkout', '--ours', 'changes.json');
    const p = (await repo().load())!.project;
    expect(pendingChanges(p).map((c) => c.after)).toEqual(['A words']);
    sound(p);
  });

  it('commits to the same field are reported by file, with nothing loaded until they are settled', async () => {
    const files = branches(base, a, commit(describeSignal(base, 'B words'), 'B'));
    expect(files).toEqual(['changes.json', 'signals.json']);
    await expect(repo().load()).rejects.toThrow(/signals\.json, changes\.json hold a Git merge/);
  });
});

describe('a history that does not fit', () => {
  const p = commit(addBus(commit(describeSignal(clean(), 'one'), 'A')), 'B');
  const texts = (q: Project) => historyProblems(q).map((x) => x.text).join(' ');
  it('is reported when a record is missing, doubled, or contradicts the design', () => {
    expect(texts({ ...p, history: [p.history[0], ...p.history.slice(2)] })).toMatch(/r120 was made on a commit that is no longer in the history/);
    expect(texts({ ...p, history: [p.history[0], ...p.history] })).toMatch(/r120 is in the history more than once/);
    expect(texts({ ...p, committed: describeSignal(p, 'by hand') as Design })).toMatch(/r119 does not agree with the committed design at signals/);
  });
  it('is no reason to refuse a release, and says nothing about histories without recorded changes', () => {
    const rule = 'The commit history explains the committed design';
    expect(runChecks(p).passing).toContain(rule);
    expect(runChecks(sampleProject()).passing).not.toContain(rule);
    const odd = { ...p, history: [p.history[0], ...p.history.slice(2)] };
    expect(releaseBlockers(odd)).toEqual(releaseBlockers(p));
    expect(release(odd, candidateOf(odd), '', 'x', DATE).error).toMatch(/label/);
  });
  it('still loses nothing when combined with a stored version', () => {
    const base = clean();
    const local = commit(addBus(base), 'B');
    const broken = { ...local, history: [{ ...local.history[0], changes: undefined }, ...base.history] };
    const { merged } = mergeProjects(base, broken, commit(describeSignal(base, 'A words'), 'A'));
    expect(merged.history.slice(0, 2).map((h) => [h.rev, h.author])).toEqual([['r120', 'B'], ['r119', 'A']]);
    expect([hasBus(merged.committed), words(merged.committed)]).toEqual([true, 'A words']);
  });
});
