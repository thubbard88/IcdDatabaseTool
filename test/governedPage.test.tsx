import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Unsaved } from '../src/extension/keptEdits';
import { SessionHost } from '../src/extension/session';
import type { Answer, Governed, GovernedAct } from '../src/core/model/governed';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { ConflictError, type Access, type ProjectRepository, type Stored } from '../src/storage/repository';
import { candidateOf } from '../src/core/baselines';
import { changeId } from '../src/core/diff';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { acceptWarning } from '../src/core/dispositions';
import { runChecks } from '../src/core/checks';
import { approveBlocker, eventText, madeByAccount, manageBlocker, missingRoles, reasonProblem, releaseAct, releaseBlocker, revokeBlocker, rolesProblem, withdrawBlocker } from '../src/core/governed';
import type { Project } from '../src/core/model/types';
import { releasable } from './releaseFixture';

/** The page and the host of a governed project together. The server is played: it puts an account and a time of its own into what it records. */

const NOW = '2026-01-02T03:04:05.000Z';
const THEN = '2030-01-01T00:00:00.000Z';
const ACCOUNT = 'ann_account';
const WHY = 'You can read this project. Editing needs the right to edit.';

let held: { project: Project; number: number };
let readOnly: string | undefined;
let rights: Governed['rights'];
/** Holds the server up. */
let gate: Promise<void> | undefined;
let refusal: string | undefined;
let tellAccess: ((a: Access) => void) | undefined;
let tellChange: ((s: Stored) => void) | undefined;
let posted: ToHost[];
let errors: string[];
let running: Promise<unknown>[];
let kept: () => Unsaved | undefined;
let now: ReturnType<typeof import('../src/webview/model/store').useProject>;
let here: boolean;

const revision = () => `v${held.number}`;
const governed = (): Governed => ({
  account: ACCOUNT, rights, rules: { number: 1, required: held.project.approvals, selfApproval: false }, commits: held.number, releases: 0,
  approvals: (held.project.approvalRecords ?? []).map((a, i) => ({ ...a, event: i + 1, verified: true, counts: true })),
});
const stored = (): Stored => ({ project: structuredClone(held.project), revision: revision(), governed: governed() });
const access = (): Access => ({ ...(readOnly ? { edit: false as const, why: readOnly } : { edit: true as const }), governed: governed() });
const put = (project: Project) => { held = { project, number: held.number + 1 }; };

function server(): ProjectRepository {
  return {
    load: async () => stored(),
    access: async () => access(),
    async save(project, base, _unknown, _progress, made) {
      await gate;
      if (base !== revision()) throw new ConflictError(stored());
      const known = new Set(held.project.history.map((h) => h.id));
      const decided = new Map((held.project.dispositions ?? []).map((d) => [d.finding, d.reason]));
      const history = project.history.map((h) => (known.has(h.id) ? h : { ...h, author: ACCOUNT, date: THEN }));
      const dispositions = (project.dispositions ?? []).map((d) => (decided.get(d.finding) === d.reason ? d : { ...d, reviewer: ACCOUNT, date: THEN }));
      const next = { ...project, history, dispositions };
      const alike = JSON.stringify(next) === JSON.stringify({ ...project, dispositions: project.dispositions ?? [] });
      put(next);
      if (!alike) made?.(stored());
      return revision();
    },
    async act(a: GovernedAct, base) {
      await gate;
      if (refusal) throw new Error(refusal);
      if (base !== revision()) throw new ConflictError(stored());
      const p = held.project;
      if (a.kind === 'approve') put({ ...p, approvalRecords: [...(p.approvalRecords ?? []), { role: a.role, name: ACCOUNT, date: THEN, ...candidateOf(p) }] });
      if (a.kind === 'withdraw') put({ ...p, dispositions: p.dispositions!.filter((d) => d.finding !== a.finding) });
      return stored();
    },
    ask: async (q) => { if (refusal) throw new Error(refusal); return { about: q.about, answer: q.about === 'rights' ? [] : { problems: ['odd'], altered: [] } } as Answer; },
    watch: (onChange, _onError, _onFine, onAccess) => { tellChange = onChange; tellAccess = onAccess; return { dispose: () => {} }; },
  };
}

const settled = async () => { await act(async () => { while (running.length) await running.shift(); }); };
const describeSignal = (text: string, i = 0) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
const edit = (change: (p: Project) => Project) => act(() => void now.update(change));
const commit = () => {
  const done = vi.fn();
  act(() => now.settle({ act: 'commit', seen: now.project, change: (p) => commitChanges(p, pendingChanges(p).map(changeId), { message: 'why', author: 'Typed Name', date: NOW }), done }));
  return done;
};
const govern = (a: GovernedAct) => { const done = vi.fn(); act(() => now.govern(a, done)); return done; };
const descriptions = (p: Project) => p.signals.slice(0, 2).map((s) => s.description);

async function mount() {
  vi.resetModules();
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  const Spy = () => { now = useProject(); return null; };
  now = undefined!;
  render(<ProjectProvider><Spy /></ProjectProvider>);
  await settled();
  await waitFor(() => expect(now).toBeTruthy());
}

beforeEach(() => {
  held = { project: { ...releasable(), dispositions: [] }, number: 0 };
  [readOnly, rights, gate, refusal, posted, errors, running, here] = [undefined, [{ right: 'edit', role: '' }], undefined, undefined, [], [], [], true];
  const host = new SessionHost(server, {
    post: (m: ToWebview) => { if (here) act(() => void window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) }))); },
    ask: async () => undefined, error: (m) => errors.push(m), show: () => {}, reopen: () => {},
  }, { known: 'Typed Name', need: async () => 'Typed Name' }, undefined, { hold: (of) => { kept = of; }, any: async () => false, find: async () => [], adopt: async () => true, drop: async () => {} });
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => {
    posted.push(m);
    running.push(m.type === 'ready' ? host.start({ kind: 'folder', path: '/a' }) : host.receive(structuredClone(m)));
  } }));
});
afterEach(() => { here = false; cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the page of a governed project', () => {
  it('goes on from the commit as the server has it, with no word of changed files', async () => {
    await mount();
    expect(now.source.governed).toMatchObject({ account: ACCOUNT, commits: 0 });
    edit(describeSignal('mine'));
    const done = commit();
    await settled();
    expect(done.mock.calls[0][0]).toMatchObject({ ok: true });
    expect(now.project.history[0]).toMatchObject({ author: ACCOUNT, date: THEN, message: 'why' });
    expect([now.dirty, now.edits, now.notice, now.conflicts, errors]).toEqual([false, 0, undefined, [], []]);
    expect(now.source.governed!.commits).toBe(1);
    // The next save rests on it.
    edit(describeSignal('later'));
    act(() => now.save());
    await settled();
    expect([now.dirty, now.failed, now.notice, held.project.signals[0].description]).toEqual([false, undefined, undefined, 'later']);
    expect(held.project.history[0].author).toBe(ACCOUNT);
  });

  it('keeps what was edited while the commit was stored, with its steps of Undo', async () => {
    await mount();
    edit(describeSignal('mine'));
    let go!: () => void;
    gate = new Promise((r) => { go = r; });
    commit();
    edit(describeSignal('second', 1));
    edit(describeSignal('third', 1));
    go();
    await settled();
    expect([now.dirty, now.edits, now.notice]).toEqual([true, 2, undefined]);
    expect([descriptions(now.project), now.project.history[0].author]).toEqual([['mine', 'third'], ACCOUNT]);
    // What the host keeps for a crash rests on it too.
    expect([kept()!.base, kept()!.project.history[0].author]).toEqual(['v1', ACCOUNT]);
    act(() => now.undo());
    expect([descriptions(now.project)[1], now.project.history[0].author, now.dirty]).toEqual(['second', ACCOUNT, true]);
    act(() => now.undo());
    expect([now.dirty, now.edits]).toEqual([false, 0]);
    act(() => now.discard());
    expect(now.project.history[0].author).toBe(ACCOUNT);
  });

  it('keeps an accepted warning as the server has it under edits that came after', async () => {
    await mount();
    const [one, two] = runChecks(now.project).findings.filter((f) => f.level === 'Warning');
    edit((p) => acceptWarning(p, one, 'is meant so', 'Typed Name', NOW));
    let go!: () => void;
    gate = new Promise((r) => { go = r; });
    act(() => now.save());
    edit((p) => acceptWarning(p, two, 'this too', 'Typed Name', NOW));
    go();
    await settled();
    expect(now.project.dispositions).toMatchObject([{ finding: one.id, reviewer: ACCOUNT }, { finding: two.id, reviewer: 'Typed Name' }]);
    act(() => now.save());
    await settled();
    expect([now.dirty, now.notice, held.project.dispositions!.map((d) => d.reviewer)]).toEqual([false, undefined, [ACCOUNT, ACCOUNT]]);
    // Taken back at once, while something else is unsaved.
    edit(describeSignal('mine'));
    const done = govern({ kind: 'withdraw', finding: one.id, reason: 'no' });
    await settled();
    expect(done).toHaveBeenCalledWith({ ok: true });
    expect([now.project.dispositions!.map((d) => d.finding), now.dirty, now.edits]).toEqual([[two.id], true, 1]);
  });

  it('approves at once, and unsaved edits stay as they are', async () => {
    await mount();
    edit(describeSignal('mine'));
    edit(describeSignal('more', 1));
    let go!: () => void;
    gate = new Promise((r) => { go = r; });
    const done = govern({ kind: 'approve', role: 'Systems' });
    expect(now.saving).toBe(true);
    // One thing at a time.
    const second = govern({ kind: 'approve', role: 'Safety' });
    expect(second).toHaveBeenCalledWith({ ok: false, why: 'A save is under way. Try again once it is done.' });
    act(() => now.save());
    expect(posted.filter((m) => m.type === 'save')).toEqual([]);
    edit(describeSignal('most', 1));
    go();
    await settled();
    expect(done.mock.calls).toEqual([[{ ok: true }]]);
    expect([now.saving, now.notice, now.dirty, now.edits, descriptions(now.project)]).toEqual([false, undefined, true, 3, ['mine', 'most']]);
    expect(now.project.approvalRecords).toMatchObject([{ role: 'Systems', name: ACCOUNT }]);
    expect(now.source.governed!.approvals).toMatchObject([{ counts: true }]);
    expect(kept()!.base).toBe('v1');
    for (let i = 0; i < 3; i++) act(() => now.undo());
    expect([now.dirty, now.project.approvalRecords!.length]).toEqual([false, 1]);
    edit(describeSignal('mine'));
    act(() => now.save());
    await settled();
    expect([now.dirty, now.failed, now.notice]).toEqual([false, undefined, undefined]);
  });

  it('approves for somebody who may not edit, and says why something was refused', async () => {
    readOnly = WHY;
    rights = [{ right: 'review', role: 'Systems' }];
    await mount();
    expect(now.source.readOnly).toBe(WHY);
    refusal = 'Nobody approves their own work in this project.';
    const refused = govern({ kind: 'approve', role: 'Systems' });
    await settled();
    expect(refused).toHaveBeenCalledWith({ ok: false, why: refusal });
    refusal = undefined;
    const done = govern({ kind: 'approve', role: 'Systems' });
    await settled();
    expect(done).toHaveBeenCalledWith({ ok: true });
    expect([now.project.approvalRecords!.length, now.dirty]).toEqual([1, false]);
  });

  it('shows what came in when what was on screen had been overtaken, and does not approve it', async () => {
    await mount();
    edit(describeSignal('mine'));
    put(describeSignal('theirs', 1)(held.project));
    const done = govern({ kind: 'approve', role: 'Systems' });
    await settled();
    expect(done.mock.calls[0][0]).toMatchObject({ ok: false, why: expect.stringContaining('The project changed meanwhile') });
    expect([descriptions(now.project), now.dirty, now.project.approvalRecords ?? []]).toEqual([['mine', 'theirs'], true, []]);
    // The next one is about that.
    const again = govern({ kind: 'approve', role: 'Systems' });
    await settled();
    expect(again).toHaveBeenCalledWith({ ok: true });
  });

  it('shows no older version over a commit that an approval overtook, when the watch had found the approval first', async () => {
    await mount();
    edit(describeSignal('mine'));
    let go!: () => void;
    gate = new Promise((r) => { go = r; });
    const done = commit();
    const p = held.project;
    put({ ...p, approvalRecords: [{ role: 'Systems', name: 'rita', date: THEN, ...candidateOf(p) }] });
    act(() => tellChange!(stored()));
    go();
    await settled();
    expect(done.mock.calls[0][0]).toMatchObject({ ok: true });
    expect([now.project.history[0].message, descriptions(now.project)[0], now.dirty, now.notice]).toEqual(['why', 'mine', false, undefined]);
    // What comes next rests on the commit.
    edit(describeSignal('later'));
    act(() => now.save());
    await settled();
    expect([now.dirty, now.notice, held.project.history[0].message]).toEqual([false, undefined, 'why']);
  });

  it('takes in what others changed while it waited for the server', async () => {
    await mount();
    let go!: () => void;
    gate = new Promise((r) => { go = r; });
    const done = govern({ kind: 'approve', role: 'Systems' });
    refusal = 'no';
    act(() => tellChange!({ project: describeSignal('theirs')(held.project), revision: 'other' }));
    expect(descriptions(now.project)[0]).not.toBe('theirs');
    go();
    await settled();
    expect(done).toHaveBeenCalledWith({ ok: false, why: 'no' });
    expect(descriptions(now.project)[0]).toBe('theirs');
  });

  it('follows the rights, and answers questions or says why not', async () => {
    await mount();
    rights = [{ right: 'manage', role: '' }];
    readOnly = WHY;
    act(() => tellAccess!(access()));
    expect([now.source.governed!.rights, now.source.readOnly]).toEqual([rights, WHY]);
    let got!: Promise<unknown>;
    act(() => { got = now.inquire({ about: 'protection' }); });
    await settled();
    expect(await got).toEqual({ problems: ['odd'], altered: [] });
    refusal = 'away';
    let failed!: Promise<unknown>;
    act(() => { failed = now.inquire({ about: 'rights' }).catch((e: Error) => e.message); });
    await settled();
    expect(await failed).toBe('away');
    // It is an ordinary project now, or another one.
    act(() => tellAccess!({ edit: true }));
    expect(now.source.governed).toBeUndefined();
    expect(govern({ kind: 'approve', role: 'Systems' })).toHaveBeenCalledWith({ ok: false, why: 'This project is not governed.' });
    await expect(now.inquire({ about: 'rights' })).rejects.toThrow('not governed');
  });
});

describe('storage that changes twice while the server refuses an act', () => {
  it('is shown as it is, and not as it was in between', async () => {
    await mount();
    let go!: () => void;
    gate = new Promise((r) => { go = r; });
    const done = govern({ kind: 'approve', role: 'Systems' });
    put(describeSignal('first')(held.project));
    act(() => tellChange!({ project: held.project, revision: revision() }));
    put(describeSignal('second')(held.project));
    go();
    await settled();
    expect(done.mock.calls[0][0]).toMatchObject({ ok: false });
    expect([descriptions(now.project)[0], now.dirty, now.conflicts]).toEqual(['second', false, []]);
  });
});

describe('the host of a governed project, before the page answers', () => {
  it.each(['save', 'commit', 'approve'] as const)('keeps later edits on top of what the server made of a %s', async (what) => {
    const posts: ToWebview[] = [];
    const host = new SessionHost(server, { post: (m) => void posts.push(m), ask: async () => undefined, error: () => {}, show: () => {}, reopen: () => {} }, { known: 'Typed Name', need: async () => 'Typed Name' }, undefined,
      { hold: (of) => { kept = of; }, any: async () => false, find: async () => [], adopt: async () => true, drop: async () => {} });
    await host.start({ kind: 'folder', path: '/a' });
    const session = posts.find((m) => m.type === 'project')!.session;
    const [warning] = runChecks(held.project).findings.filter((f) => f.level === 'Warning');
    const mine = acceptWarning(describeSignal('mine')(held.project), warning, 'is meant so', 'Typed Name', NOW);
    let go!: () => void;
    gate = new Promise((r) => { go = r; });
    const project = what === 'commit' ? commitChanges(mine, pendingChanges(mine).map(changeId), { message: 'why', author: 'Typed Name', date: NOW }) : mine;
    const done = host.receive(what === 'approve' ? { type: 'govern', session, id: 1, base: 'v0', act: { kind: 'approve', role: 'Systems' } } : { type: 'save', session, version: 1, base: 'v0', project, ...(what === 'commit' ? { act: 'commit' as const } : {}) });
    void host.receive({ type: 'draft', session, version: 2, base: 'v0', project: describeSignal('later', 1)(mine) });
    go();
    await done;
    const { base, project: left } = kept()!;
    expect([base, descriptions(left)]).toEqual(['v1', ['mine', 'later']]);
    expect(left.dispositions).toMatchObject([{ reviewer: what === 'approve' ? 'Typed Name' : ACCOUNT }]);
    if (what === 'commit') expect(left.history[0].author).toBe(ACCOUNT);
    if (what === 'approve') expect(left.approvalRecords).toMatchObject([{ name: ACCOUNT }]);
  });
});

describe('an ordinary project', () => {
  it('is not told a second time of the change that stopped a commit', async () => {
    const plain = (): ProjectRepository => { const { load, access: _a, act: _b, ask: _c, save, watch } = server(); return { load: async () => { const { governed: _g, ...x } = (await load())!; return x; }, save, watch }; };
    const posts: ToWebview[] = [];
    const host = new SessionHost(plain, { post: (m) => void posts.push(m), ask: async () => undefined, error: () => {}, show: () => {}, reopen: () => {} }, { known: 'Typed Name', need: async () => 'Typed Name' });
    await host.start({ kind: 'folder', path: '/a' });
    const session = posts[0].type === 'project' ? posts[0].session : 0;
    put(describeSignal('theirs')(held.project));
    await host.receive({ type: 'save', session, version: 1, base: 'v0', project: describeSignal('mine')(held.project) });
    expect(posts.map((m) => m.type)).toEqual(['project', 'conflict']);
    tellChange!({ project: held.project, revision: revision() });
    expect(posts).toHaveLength(2);
    put(describeSignal('more', 1)(held.project));
    tellChange!({ project: held.project, revision: revision() });
    expect(posts).toHaveLength(3);
  });
});

describe('what the screens say', () => {
  const p = releasable();
  const g = (more: Partial<Governed> = {}): Governed => ({ account: 'ann', rights: [], rules: { number: 1, required: ['Systems', 'Safety'], selfApproval: false }, commits: 1, releases: 0, approvals: [], ...more });
  const approval = { role: 'Systems', name: 'rita', date: NOW, revision: 'r1', checksum: 'x', event: 4, verified: true, counts: true };

  it('turns off what the account may not do, with the reason', () => {
    const none = g();
    for (const why of [approveBlocker(none, p, 'Systems'), releaseBlocker(none), withdrawBlocker(none)]) expect(why).toMatch(/^The account "ann" may not .+\. Ask a project manager for the right\.$/);
    expect(manageBlocker(none)).toBe('Only a project manager can change this.');
    expect(approveBlocker(g({ rights: [{ right: 'review', role: 'Safety' }] }), p, 'Systems')).toContain('may not');
    const reviewer = g({ rights: [{ right: 'review', role: 'Systems' }] });
    expect(approveBlocker(reviewer, p, 'Systems')).toBeUndefined();
    expect(approveBlocker({ ...reviewer, approvals: [approval] }, p, 'Systems')).toContain('given already');
    expect(approveBlocker({ ...reviewer, approvals: [{ ...approval, counts: false }] }, p, 'Systems')).toBeUndefined();
    expect(approveBlocker(reviewer, { ...p, history: [] }, 'Systems')).toContain('nothing has been committed');
    expect(revokeBlocker(g({ account: 'rita', rights: [{ right: 'review', role: 'Systems' }] }), approval)).toBeUndefined();
    expect(revokeBlocker(g({ account: 'rita' }), approval)).toContain('whoever gave it');
    expect(revokeBlocker(g({ rights: [{ right: 'manage', role: '' }] }), approval)).toBeUndefined();
    expect(revokeBlocker(g({ rights: [{ right: 'manage', role: '' }] }), { ...approval, event: undefined, verified: false })).toContain('before the project was governed');
    const releaser = g({ rights: [{ right: 'release', role: '' }], approvals: [approval] });
    expect([missingRoles(releaser), releaseBlocker(releaser)]).toEqual([['Safety'], 'These approvals are missing: Safety.']);
    expect(releaseBlocker({ ...releaser, rules: { ...releaser.rules, required: ['Systems'] } })).toBeUndefined();
    expect([madeByAccount(releaser, 'commits', 0), madeByAccount(releaser, 'commits', 1), madeByAccount(releaser, 'releases', 0)]).toEqual([true, false, false]);
  });

  it('holds back what the server would refuse', () => {
    expect([reasonProblem('\u00a0\u200b'), reasonProblem(' '), reasonProblem('x'), reasonProblem('x'.repeat(10_001))]).toEqual([expect.stringContaining('Give a reason'), expect.stringContaining('Give a reason'), undefined, expect.stringContaining('at most 10,000')]);
    expect(['A'].map(() => rolesProblem(['A', 'B']))).toEqual([undefined]);
    for (const bad of [[], ['A', 'a '], [' '], ['A\u200b'], ['x'.repeat(201)], Array.from({ length: 51 }, (_, i) => `${i}`)]) expect(rolesProblem(bad)).toBeTruthy();
  });

  it('asks for a release of what was reviewed, with what the checks find', () => {
    const got = releaseAct(p, candidateOf(p), '9.1', g(), NOW);
    expect(got).toMatchObject({ act: { kind: 'release', release: { label: '9.1', validation: { errors: 0 }, generator: expect.stringContaining('ICD Workbench') }, next: '9.2' } });
    expect(releaseAct(p, { ...candidateOf(p), checksum: 'other' }, '9.1', g(), NOW)).toMatchObject({ error: expect.stringContaining('changed since') });
  });

  it('puts events in words', () => {
    const e = { number: 1, at: NOW, account: 'ann' };
    expect(eventText({ ...e, action: 'right', to: 'bob', right: 'review', role: 'Safety', given: true })).toBe('Gave the right Approve: Safety to bob.');
    expect(eventText({ ...e, action: 'right', to: 'bob', right: 'edit', given: false })).toBe('Took the right Edit from bob.');
    expect(eventText({ ...e, action: 'settled', accounts: ['ann', 'bob'] })).toBe('Noted ann and bob for edits that nobody was noted for.');
    expect(eventText({ ...e, action: 'confirmed', accounts: ['ann (16390) is anna', 'bob (16391) has no account'] })).toBe('Said whose account an author is: ann (16390) is anna and bob (16391) has no account.');
    expect(eventText({ ...e, action: 'policy', required: ['A', 'B'], selfApproval: false })).toBe('Set the rules: A and B to approve. Nobody can approve changes they wrote themselves.');
    expect(eventText({ ...e, action: 'decide', about: 'rule/x', accepted: false })).toBe('Took back that the warning rule/x is accepted.');
    expect(eventText({ ...e, action: 'checker', to: 'robot', given: true })).toBe('Named robot as a checker.');
    expect(eventText({ ...e, action: 'checker', to: 'robot', given: false })).toBe('Ended that robot is a checker.');
    expect(eventText({ ...e, action: 'right', to: 'robot', right: 'check', given: true })).toBe('Gave the right Check to robot.');
  });
});
