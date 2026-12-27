import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionHost } from '../../src/extension/session';
import type { GovernedAct } from '../../src/core/model/governed';
import type { Project } from '../../src/core/model/types';
import type { ToHost, ToWebview } from '../../src/storage/messages';
import { runChecks } from '../../src/core/checks';
import { acceptWarning } from '../../src/core/dispositions';
import { hasReal } from '../postgresServer';
import { checked, postgresRepository } from '../present';
import { releasable } from '../releaseFixture';
import { setting, type Setting, type Who } from './setting';

const at = { kind: 'postgres' as const, host: 'h', port: 1, database: 'd', user: 'u', project: 'p' };

/** The page of one person, with its host and its connection to a real server, while others work on the same project. */

const POLL = 1000;
const described = (text: string, i = 0) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });

describe.skipIf(!hasReal)('an editor at work while others approve', () => {
  let s: Setting;
  let id: number;
  let name: string;
  let now: ReturnType<typeof import('../../src/webview/model/store').useProject>;
  let here = true;
  let host: SessionHost;
  let told: ToWebview[];
  const repository = (who: Who, pollMs = POLL) => checked(postgresRepository(name, { connect: async () => ({ query: (sql, values) => s.at[who].query(sql, values), close: () => {}, lost: false }), user: s.as(who), pollMs }));
  const acts = async (who: Who, what: GovernedAct) => { const r = repository(who); return r.act!(what, (await r.load())!.revision); };
  const commits = () => s.events(id, 'commit');
  const alerts = () => screen.queryAllByRole('alert').map((x) => x.textContent!);
  /** Longer than the watch needs to look, some times over. */
  const looks = () => act(() => new Promise((r) => { setTimeout(r, POLL * 2.5); }));

  beforeAll(async () => { s = await setting(); }, 60_000);
  afterAll(() => s?.stop());
  beforeEach(async () => {
    ({ id, name } = await s.governed(releasable()));
    await s.usualRights(id);
    [here, told] = [true, []];
    host = new SessionHost(() => repository('ann'), {
      post: (m: ToWebview) => { told.push(m); if (here) act(() => void window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) }))); },
      ask: async () => undefined, error: () => {}, show: () => {}, reopen: () => {},
    }, { known: 'Typed Name', need: async () => 'Typed Name' });
    vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => void (m.type === 'ready' ? host.start(at) : host.receive(structuredClone(m))) }));
    vi.resetModules();
    const { ProjectProvider, useProject } = await import('../../src/webview/model/store');
    const { SaveBar } = await import('../../src/webview/components/SaveBar');
    const { Changes } = await import('../../src/webview/screens/Changes');
    now = undefined!;
    const Page = () => { now = useProject(); return now.source.folder ? <><SaveBar /><Changes /></> : null; };
    render(<ProjectProvider><Page /></ProjectProvider>);
    await waitFor(() => expect(now?.source.governed).toBeTruthy(), { timeout: 5000 });
  }, 60_000);
  afterEach(async () => { here = false; await host.closed(); cleanup(); vi.unstubAllGlobals(); });

  const edit = (text: string, i = 0) => act(() => void now.update(described(text, i)));
  const message = (text: string) => fireEvent.change(screen.getByLabelText(/Change message/), { target: { value: text } });
  const pressCommit = () => fireEvent.click(screen.getByRole('button', { name: /^Commit \d+ change/ }));
  const idle = () => waitFor(() => expect(now.saving).toBe(false), { timeout: 5000 });

  const pressSave = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const typed = () => (screen.getByLabelText(/Change message/) as HTMLTextAreaElement).value;
  /** Bob saves an edit of his own. */
  const bobSaves = async (i = 1) => {
    const r = repository('bob');
    const { project, revision } = (await r.load())!;
    await r.save(described('by bob', i)(project), revision);
  };
  const approvals = async () => (await repository('eve').load())!.governed!.approvals.filter((a) => a.verified).map((a) => [a.role, a.counts]);
  const texts = () => now.project.signals.slice(0, 2).map((x) => x.description);

  it('commits when somebody approved in the same moment, and the approval ends', async () => {
    edit('mine');
    message('why it changed');
    await acts('rita', { kind: 'approve', role: 'Systems' });
    expect(await approvals()).toEqual([['Systems', true]]);
    pressCommit();
    await idle();
    await looks();
    expect({ commits: (await commits()).length, bar: now.notice, alerts: alerts(), dirty: now.dirty }).toEqual({ commits: 1, bar: undefined, alerts: [], dirty: false });
    expect(now.project.history[0]).toMatchObject({ message: 'why it changed', author: s.as('ann') });
    expect(await approvals()).toEqual([['Systems', false]]);
    expect(now.source.governed!.approvals.filter((a) => a.verified)).toMatchObject([{ role: 'Systems', counts: false }]);

    // What was saved here before is held against what is read just as well.
    edit('again');
    pressSave();
    await idle();
    edit('and more', 1);
    message('the second');
    await acts('rita', { kind: 'approve', role: 'Systems' });
    pressCommit();
    await idle();
    await looks();
    expect([(await commits()).length, now.notice, alerts(), now.dirty, texts()]).toEqual([2, undefined, [], false, ['again', 'and more']]);
    expect((await repository('eve').load())!.project.signals.slice(0, 2).map((x) => x.description)).toEqual(['again', 'and more']);
    expect(await s.rows('eve', 'select icd_governed.verify($1)', [id])).toEqual([]);
  }, 60_000);

  it('commits and saves when somebody released or gave a right in the same moment', async () => {
    edit('mine');
    await acts('rita', { kind: 'approve', role: 'Systems' });
    await acts('rolf', { kind: 'approve', role: 'Safety' });
    expect(await s.release(id, 'max', '9.1')).toMatchObject({ ok: true });
    await s.right(id, 'rolf', 'release');
    pressSave();
    await idle();
    expect([now.dirty, now.failed, now.notice, now.project.baselines[0].label]).toEqual([false, undefined, undefined, '9.1']);
    message('after the release');
    await acts('manager', { kind: 'rules', seen: now.source.governed!.rules.number, required: ['Systems'], selfApproval: false, reason: 'r' });
    pressCommit();
    await idle();
    await looks();
    expect([(await commits()).length, now.notice, alerts(), now.source.governed!.rules.required]).toEqual([1, undefined, [], ['Systems']]);
    expect(await s.rows('eve', 'select icd_governed.verify($1)', [id])).toEqual([]);
  }, 60_000);

  it('hears nothing of an approval, a right or an event, and keeps every step of Undo', async () => {
    edit('one');
    edit('two', 1);
    edit('three');
    await acts('rita', { kind: 'approve', role: 'Systems' });
    await s.right(id, 'rolf', 'release');
    await looks();
    expect(now.source.governed!.approvals.filter((a) => a.counts)).toHaveLength(1);
    expect(now.project.approvalRecords!.filter((a) => a.name === s.as('rita'))).toHaveLength(1);
    expect([now.notice, now.edits, texts(), alerts()]).toEqual([undefined, 3, ['three', 'two'], []]);
    act(() => now.undo());
    expect([texts()[0], now.edits]).toEqual(['one', 2]);
    pressSave();
    await idle();
    expect([now.dirty, now.failed, now.notice]).toEqual([false, undefined, undefined]);
    // The working copy is no part of what was approved.
    expect(await approvals()).toEqual([['Systems', true]]);
  }, 60_000);

  it('says that nothing was committed when somebody edited in the same moment, until it is tried again', async () => {
    edit('mine');
    message('why it changed');
    await bobSaves();
    pressCommit();
    await idle();
    await looks();
    expect(await commits()).toHaveLength(0);
    expect(now.notice).toMatch(/^Nothing was committed\. The stored project changed meanwhile\. Look at what came in, and then commit again\. The stored project changed\. Those changes were added to yours/);
    expect(typed()).toBe('why it changed');
    // Another one comes in later. What is said stays in front of it.
    await bobSaves(2);
    await looks();
    expect(now.notice).toMatch(/^Nothing was committed\./);
    expect(typed()).toBe('why it changed');
    pressCommit();
    await idle();
    expect([(await commits()).length, now.notice, now.dirty, texts()]).toEqual([1, undefined, false, ['mine', 'by bob']]);
  }, 60_000);

  it('saves on top of what somebody edited in the same moment, and asks where both changed the same value', async () => {
    edit('mine');
    await bobSaves();
    pressSave();
    await idle();
    await looks();
    // One Save is enough since #388, and the bar says what came in.
    expect(now.notice).toMatch(/^Saved\. .+ stored changes meanwhile: 1 signal\. They are in your project now\./);
    expect([now.dirty, texts()]).toEqual([false, ['mine', 'by bob']]);
    expect((await repository('eve').load())!.project.signals.slice(0, 2).map((x) => x.description)).toEqual(['mine', 'by bob']);
    expect(await s.rows('eve', 'select icd_governed.verify($1)', [id])).toEqual([]);
    // The same value: that has to be settled first.
    edit('mine too', 1);
    const r = repository('bob');
    const { project, revision } = (await r.load())!;
    await r.save(described('bob again', 1)(project), revision);
    pressSave();
    await idle();
    await looks();
    expect([now.blocked, now.notice]).toEqual([true, 'Nothing was saved. Settle the conflicts below, and then save again.']);
  }, 60_000);

  it('does not commit over an accepted warning that somebody took back', async () => {
    const [w] = runChecks(now.project).findings.filter((f) => f.level === 'Warning');
    act(() => void now.update((p) => acceptWarning(p, w, 'is meant so', 'Typed Name', '2026-01-02T03:04:05.000Z')));
    pressSave();
    await idle();
    edit('mine');
    message('why');
    const stored = (await repository('bob').load())!.project.dispositions![0].finding;
    expect(await s.call('bob', 'decide', id, stored, null, 'no')).toMatchObject({ ok: true });
    pressCommit();
    await idle();
    expect([(await commits()).length, now.project.dispositions ?? []]).toEqual([0, []]);
    expect(now.notice).toMatch(/^Nothing was committed\./);
  }, 60_000);
});
