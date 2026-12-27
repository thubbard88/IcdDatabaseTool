import { act, cleanup, render } from '@testing-library/react';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY, type ProjectRepository } from '../src/storage/repository';
import { setUpTables } from '../src/storage/postgresRepository';
import { named } from '../src/storage/names';
import { openedPaths } from '../src/webview/lib/bindings/fixPaths';
import { setAside } from '../src/webview/lib/bindings/follow';
import { endpointToCsv, readCsv } from '../src/webview/lib/bindings/csv';
import { addBinding, changeBinding, removeBinding } from '../src/webview/lib/bindings/edit';
import { connectionPlan } from '../src/webview/lib/bindings/plan/build';
import { integrationThen } from '../src/webview/lib/bindings/successor';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { changeId } from '../src/webview/lib/diff';
import { mergeProjects } from '../src/webview/lib/commits';
import { formOf, replaceSignal } from '../src/webview/lib/editSignal';
import { signalNamed } from './puffinSignal';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { made } from './integrationFixture';
import { servers } from './postgresServer';
import { jsonRepository, postgresRepository } from './present';
import { puffin } from './puffin';

/* Issue 385: names go to the signal that takes the place of a committed one, and the plan of a released baseline stays as it was. */

const [B, C] = ['ICD-SIG-900001', 'ICD-SIG-900002'];
let now: ReturnType<typeof useProject>;
function Spy() { now = useProject(); return null; }
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const NAMES = ['Desktop SIL', 'HIL bench', 'Iron bird'];
const plans = (p: Project, baseline = true) => NAMES.map((name) => connectionPlan(p, p.configurations!.find((c) => c.name === name)!.id, baseline ? p.baselines.find((b) => b.label === '1.0') : undefined).text);
const delayed = (p: Project, id: string, to = B, more = {}) => { const s = p.signals.find((x) => x.id === id)!; return replaceSignal(p, id, { ...formOf(s), latencyMs: String((s.latencyMs ?? 0) + 7), ...more }, to); };
const of = (p: Project, id: string) => (p.signalBindings ?? []).filter((b) => b.signalId === id);

describe('the plan of baseline 1.0 of the Puffin, after a signal in it was replaced', () => {
  it('is the same through the edit and Undo, for every configuration', async () => {
    const p = await puffin();
    const s = signalNamed(p, '[AP Engaged]');
    // It has names in SIL, HIL, iron bird and the recorder.
    expect(new Set(of(p, s.id).map((b) => b.target)).size).toBe(p.targets!.length);
    const was = plans(p);
    expect(was.every((x) => JSON.parse(x).ready && JSON.parse(x).observersReady)).toBe(true);
    const aside = setAside(p).length;
    render(<ProjectProvider initial={p}><Spy /></ProjectProvider>);
    act(() => void now.update((q) => delayed(q, s.id)));
    expect(of(now.project, B)).toHaveLength(of(p, s.id).length);
    expect(plans(now.project)).toEqual(was);
    // Nothing is there twice, open or set aside today.
    expect([now.project.signalBindings!.length, setAside(now.project).length]).toEqual([p.signalBindings!.length, aside]);
    expect(plans(now.project, false).map((x) => JSON.parse(x).ready)).toEqual(plans(p, false).map((x) => JSON.parse(x).ready));
    act(() => now.undo());
    expect(of(now.project, s.id)).toEqual(of(p, s.id));
    expect(plans(now.project)).toEqual(was);
  });

  const through = async (repository: () => ProjectRepository, base: string) => {
    const first = (await repository().load())!;
    const p = named(first.project);
    const s = signalNamed(p, '[AP Engaged]');
    const was = plans(p);
    await repository().save(delayed(p, s.id), first.revision || base);
    const q = named((await repository().load())!.project);
    expect([of(q, s.id).length, of(q, B).length]).toEqual([0, of(p, s.id).length]);
    expect(plans(q)).toEqual(was);
    expect(openedPaths(q)).toBe(q);
  };
  it('is the same after save and reopen in a folder', async () => {
    const copy = await mkdtemp(path.join(tmpdir(), 'puffin-'));
    try { await cp('samples/puffin-p212/icd', copy, { recursive: true }); await through(() => jsonRepository(copy), ''); } finally { await rm(copy, { recursive: true, force: true }); }
  });
  it('is the same after save and reopen in embedded PostgreSQL', async () => {
    const server = await servers[0][1]();
    try {
      const at = () => postgresRepository('puffin', { connect: () => server.connect(), user: 'me' });
      const c = await server.connect();
      await setUpTables(c);
      c.close();
      await at().save(await puffin(), EMPTY);
      await through(at, EMPTY);
    } finally { await server.stop(); }
  }, 60_000);

  it('has a name as it is called today, and none that was removed', async () => {
    const p = await puffin();
    const s = signalNamed(p, '[AP Engaged]');
    // The new signal is committed, and replaced as well.
    const once = delayed(p, s.id);
    const q = delayed(commitChanges(once, pendingChanges(once).map(changeId), { author: 'A', message: 'm', date: '2026-12-26T07:00:00Z' }), B, C);
    expect(of(q, C)).toHaveLength(of(p, s.id).length);
    expect(plans(q)).toEqual(plans(p));
    const b = of(q, C).find((x) => plans(q)[0].includes(`"${x.id}"`))!;
    expect(plans(made(changeBinding(q, b.id, { path: 'renamed.later' })).project)[0]).toContain('renamed.later');
    expect(JSON.parse(plans(made(removeBinding(q, b.id) as never).project)[0]).ready).toBe(false);
  });

  it('keeps the names that stayed with the old signal, whatever the new one is called by', async () => {
    const p = await puffin();
    const s = signalNamed(p, '[Computed Airspeed]');
    const was = plans(p);
    const q = delayed(p, s.id, B, { unit: 'm/s' });
    const b = of(q, s.id).find((x) => was[0].includes(`"${x.id}"`))!;
    const { id: _id, ...rest } = b;
    const r = made(addBinding(q, { ...rest, signalId: B, path: 'in.metres', unit: 'm/s' })).project;
    expect(integrationThen(r, p)).toBe(r);
    expect(JSON.parse(plans(r)[0]).variables).toEqual(JSON.parse(was[0]).variables);
  });
});

describe('a name that went to a new signal', () => {
  it('is one record in a merge, where somebody else renames it or names the old signal', async () => {
    const p = await puffin();
    const s = signalNamed(p, '[AP Engaged]');
    const b = of(p, s.id)[0];
    const renamed = made(changeBinding(p, b.id, { path: 'by.them' })).project;
    const both = mergeProjects(p, delayed(p, s.id), renamed);
    expect(both.conflicts).toEqual([]);
    expect(of(named(both.merged), B).find((x) => x.id === b.id)!.path).toBe('by.them');
    // One that is added to the old signal meanwhile is its own, and goes first in the old plan.
    const { id: _id, ...rest } = b;
    const without = made(removeBinding(p, b.id) as never).project;
    const added = { ...delayed(p, s.id), signalBindings: [...delayed(p, s.id).signalBindings!, { ...rest, id: 'ICD-BND-900001', path: 'by.them' }] };
    const then = integrationThen(added, without).signalBindings!.filter((x) => x.target === b.target && x.device === b.device && x.signalId === s.id && x.frameId === b.frameId && x.port === b.port);
    expect(then.map((x) => x.path)).toEqual(['by.them']);
  });

  it('is found by a CSV file from before, and not made again at the old one', async () => {
    const p = await puffin();
    const s = signalNamed(p, '[AP Engaged]');
    const target = of(p, s.id)[0].target;
    const file = endpointToCsv(p, target);
    const q = delayed(p, s.id);
    const read = readCsv(q, q.devices[0].id, file);
    expect([read.refused, read.changes]).toEqual([[], []]);
  });

  it('says no path, and is still not marked as open when the folder is opened again', async () => {
    const p = await puffin();
    const s = signalNamed(p, '[Bus Voltage]');
    // As version 0.0.28 wrote it.
    const old = { ...p, signalBindings: p.signalBindings!.map((b) => { if (b.signalId !== s.id) return b; const { frameId: _f, port: _p, ...rest } = b; return rest; }) };
    const was = plans(old);
    render(<ProjectProvider initial={old}><Spy /></ProjectProvider>);
    act(() => void now.update((q) => delayed(q, s.id)));
    const q = openedPaths(now.project);
    expect(of(q, B).length).toBeGreaterThan(0);
    expect(of(q, B).filter((b) => b.unassigned)).toEqual([]);
    expect(plans(q)).toEqual(was);
  });
});
