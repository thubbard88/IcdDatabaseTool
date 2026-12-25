import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { commitChanges, discardChanges, pendingItems } from '../src/webview/lib/changes';
import { unavailableSubscriptions } from '../src/webview/lib/eligibility';
import { subscribe, unsubscribe } from '../src/webview/lib/designEdits';
import { changeId } from '../src/webview/lib/diff';
import { setRolesAt } from '../src/webview/lib/instances/roles';
import { deviceById } from '../src/webview/lib/lookup';
import { rename } from '../src/webview/lib/rename';
import { setRoles } from '../src/webview/lib/roleEdit';
import { checksOf } from '../src/webview/lib/shared';
import { newUnavailable, whyNot, withoutUnavailable } from '../src/webview/lib/subscribeGuard';
import { useInstances } from '../src/webview/model/instances';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project, Signal } from '../src/webview/model/types';
import { named } from '../src/storage/names';
import { fromFiles, toFiles } from './present';
import { M, NUMBER, sent } from './sentFixture';

/** The hard block of issue #307, step 3: nobody can subscribe to a message that is not defined, and nothing that is there is lost. */

const at = { messageId: M, device: 'FCC-A' };
const change = (p: Project, x: Partial<Signal>): Project => ({ ...p, signals: p.signals.map((s) => (s.id === NUMBER ? { ...s, ...x } : s)) });
const spoil = (p: Project) => change(p, { min: undefined, max: undefined, range: undefined });
/** Defined and not, both with nobody who receives it. */
const free = unsubscribe(sent('CAN'), [at]);
const bad = spoil(free);
/** Not defined, and subscribed to before the rule was there. */
const old = spoil(sent('CAN'));
const start = (p: Project) => renderHook(() => ({ store: useProject(), view: useInstances() }), { wrapper: ({ children }: { children: ReactNode }) => <ProjectProvider initial={p}>{children}</ProjectProvider> });
const role = (p: Project) => p.roles[M]?.['FCC-A'];

describe('the store', () => {
  it('takes a subscription to a message that is defined', () => {
    const { result } = start(free);
    act(() => { expect(result.current.store.update((p) => subscribe(p, [at]))).toBe(true); });
    expect(role(result.current.store.project)).toBe('S');
  });
  it('refuses one to a message that is not, however the edit is made, and says which layer lacks what', () => {
    const { result } = start(bad);
    let why = '';
    act(() => { expect(result.current.store.take((p) => subscribe(p, [at]), (x) => { why = x; })).toBe(false); });
    expect(why).toBe('FCC-A cannot subscribe to New_Message. It is not completely defined. Logical: [Speed] has no range. Nothing was changed.');
    act(() => { expect(result.current.store.update((p) => ({ ...p, roles: { ...p.roles, [M]: { ...p.roles[M], 'FCC-A': 'S' } } }))).toBe(false); });
    act(() => {
      const uid = deviceById(result.current.store.project, 'FCC-A')!.uid!;
      expect(result.current.view.run((d) => setRolesAt(d, [{ messageId: M, device: uid }], 'S')).problems[0]).toContain('[Speed] has no range');
    });
    expect(role(result.current.store.project)).toBeUndefined();
  });
  it('refuses one in what is committed or released with an edit', () => {
    const { result } = start(bad);
    let got: { ok: boolean; why?: string } | undefined;
    act(() => { result.current.store.settle({ act: 'commit', seen: result.current.store.current(), change: (p) => subscribe(p, [at]), done: (x) => { got = x; } }); });
    expect(got).toMatchObject({ ok: false });
    expect(got!.why).toContain('[Speed] has no range');
  });
  it('takes a subscription in the same edit that completes the definition', () => {
    const { result } = start(bad);
    act(() => { expect(result.current.store.update((p) => subscribe(change(p, { min: 0, max: 400, range: '0 to 400' }), [at]))).toBe(true); });
  });
  it('keeps one whose message is no longer defined, and edits the rest', () => {
    const { result } = start(sent('CAN'));
    act(() => { expect(result.current.store.update(spoil)).toBe(true); });
    act(() => { expect(result.current.store.update((p) => rename(p, 'devices', 'FCC-A', 'FCC-X'))).toBe(true); });
    expect(result.current.store.project.roles[M]['FCC-X']).toBe('S');
  });
  it('brings one back with Undo, which is no new subscription', () => {
    const { result } = start(old);
    act(() => { expect(result.current.store.update((p) => unsubscribe(p, [at]))).toBe(true); });
    expect(role(result.current.store.project)).toBeUndefined();
    act(() => { result.current.store.undo(); });
    expect(role(result.current.store.project)).toBe('S');
  });
  it('brings back what was committed when its end is discarded', () => {
    const p = named(fromFiles(toFiles(old)));
    const committed = commitChanges(p, pendingItems(p).flatMap((i) => i.changes.map(changeId)), { message: 'x', author: 'x', request: '', date: '2026-01-01T00:00:00Z' });
    const { result } = start(committed);
    act(() => { result.current.store.update((q) => unsubscribe(q, [at])); });
    const ids = pendingItems(result.current.store.project).flatMap((i) => i.changes.map(changeId));
    expect(ids.length).toBeGreaterThan(0);
    act(() => { expect(result.current.store.update((q) => discardChanges(q, ids))).toBe(true); });
    expect(role(result.current.store.project)).toBe('S');
  });
});

describe('an old subscription to a message that is not defined', () => {
  it('survives a load and a save unchanged', () => {
    const files = toFiles(old);
    const p = named(fromFiles(files));
    expect(role(p)).toBe('S');
    expect(toFiles(p)).toEqual(files);
  });
  it('is reported once in Checks, with what is missing', () => {
    const found = checksOf(old).findings.filter((f) => f.id === `subscription-unavailable:${M}`);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ level: 'Warning', devices: ['FCC-A'] });
    expect(found[0].text).toContain('Logical: [Speed] has no range.');
    expect(found[0].targets[0]).toMatchObject({ screen: 'signals', param: NUMBER, target: { field: 'range' } });
    expect(checksOf(sent('CAN')).findings.some((f) => f.id === `subscription-unavailable:${M}`)).toBe(false);
  });
  it('is one finding for a message, whoever subscribes', () => {
    const p = sampleProject();
    const found = checksOf(p).findings.filter((f) => f.rule === 'subscription-unavailable');
    expect(new Set(found.map((f) => f.id)).size).toBe(found.length);
    expect(found.length).toBeGreaterThan(0);
  });
});

describe('what the lists say', () => {
  it('gives the same reason for one LRU and for several', () => {
    expect(whyNot(free, M, 'FCC-A')).toBeUndefined();
    expect(whyNot(bad, M, 'FCC-A')).toBe('It is not completely defined. Logical: [Speed] has no range.');
    const got = setRoles(bad, [at], 'S');
    expect(got).toMatchObject({ project: bad, changed: 0, refused: 1 });
    expect(got.rows[0].why).toBe('It is not completely defined. Logical: [Speed] has no range.');
    expect(setRoles(free, [at], 'S').changed).toBe(1);
  });
  it('needs a connection, so that who receives is decided after the wiring', () => {
    // FCC-B is not on the bus.
    expect(whyNot(free, M, 'FCC-B')).toContain('FCC-B is not connected to ADC-1');
    const { result } = start(free);
    act(() => { expect(result.current.store.update((p) => subscribe(p, [{ messageId: M, device: 'FCC-B' }]))).toBe(false); });
  });
  it('does not block for a rate that falls short', () => {
    expect(whyNot(change(free, { rateHz: 4000 }), M, 'FCC-A')).toBeUndefined();
  });
});

describe('an edit that makes several things', () => {
  it('leaves out what it may not subscribe to and makes everything else', () => {
    const wanted = { ...subscribe(bad, [at]), nextRelease: 'Other' };
    const { project, left } = withoutUnavailable(bad, wanted);
    expect(left).toEqual([{ ...at, name: 'New_Message', why: 'It is not completely defined. Logical: [Speed] has no range.' }]);
    expect(role(project)).toBeUndefined();
    expect(project.roles[M]['ADC-1']).toBe('P');
    expect(project.nextRelease).toBe('Other');
    expect(newUnavailable(bad, project)).toEqual([]);
  });
  it('leaves alone what was there and what is defined', () => {
    const next = { ...old, nextRelease: 'Other' };
    expect(withoutUnavailable(old, next)).toEqual({ project: next, left: [] });
    const more = subscribe(free, [at]);
    expect(withoutUnavailable(free, more).project).toBe(more);
  });
  it('leaves the publisher where it was made a receiver of what it sends', () => {
    const wanted = subscribe(bad, [{ messageId: M, device: 'ADC-1' }]);
    expect(withoutUnavailable(bad, wanted).project.roles[M]).toEqual(bad.roles[M]);
  });
});
