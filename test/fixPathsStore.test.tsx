import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { open as openFolder } from '../src/cli/project';
import { SessionHost } from '../src/extension/session';
import { designOf } from '../src/storage/migrate';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { stored } from '../src/storage/names';
import { stopTransmitting, transmit } from '../src/webview/lib/designEdits';
import type { Project, Realization, SoftwareMapping } from '../src/webview/model/types';
import { ADL, airData, bind, CAS, FCCA, HIL, sub, TARGETS } from './bindingsResolverFixture';
import { held } from './cliFolder';
import { writeFolder } from './folder';
import { checked, jsonRepository, toFiles } from './present';

/* Step 3 of docs/design/signal-bindings.md in the workbench: the page, the host and a real folder together. */

let dir: string;
let host: SessionHost;
let running: Promise<unknown>[];
let changed: () => void;
let now: ReturnType<typeof import('../src/webview/model/store').useProject>;

const F = (n: number) => `ICD-PHY-000${n}-F1`;
const variable = (device: string, name: string): SoftwareMapping => ({ device, signalId: CAS, variable: name, type: 'float32', requirement: '' });
function air(): Project {
  const p = airData();
  const can = p.buses[0];
  const q: Project = {
    ...p, buses: [can, { ...can, id: 'ICD-BUS-9002', name: 'CAN-B', code: 'CAN-B' }], targets: TARGETS,
    devices: p.devices.map((d) => ({ ...d, code: d.id, ports: [...d.ports, { id: 'P2', name: 'CAN2', bus: 'CAN-B' }] })),
    mappings: [variable('ADAHRS-L', 'air.cas'), variable('FCC-A', 'in.cas')],
    signalBindings: [bind(HIL, ADL, CAS, 'OUT_CAS'), bind(HIL, FCCA, CAS, 'IN_CAS', { subscriptionId: sub(p) })],
  };
  return { ...q, committed: designOf(stored(q)) };
}
const onB = (n: number): Realization => { const r = airData().realizations[0]; return { ...r, id: `ICD-PHY-000${n}`, bus: 'CAN-B', frames: r.frames.map((f) => ({ ...f, id: F(n) })) }; };
const alsoOnB = (p: Project) => transmit(p, onB(8));
const off = (id: string) => (p: Project) => stopTransmitting(p, `ICD-PHY-000${id}`);
/** What a merge outside the workbench leaves: the message is on CAN-B only, and no name says where it was. */
const movedOutside = (p: Project): Project => ({ ...off('1')(alsoOnB(p)), committed: p.committed });
const said = (p: Project) => [...p.mappings, ...(p.signalBindings ?? [])].map((x) => [('variable' in x ? x.variable : x.path), x.frameId ?? (x.unassigned ? 'unassigned' : ''), x.port ?? ''].join(' ').trim()).sort();
const BARE = ['IN_CAS', 'OUT_CAS', 'air.cas', 'in.cas'];
const AT_1 = [`IN_CAS ${F(1)} P1`, `OUT_CAS ${F(1)}`, `air.cas ${F(1)}`, `in.cas ${F(1)} P1`];

const settled = async () => { await act(async () => { while (running.length) await running.shift(); }); };
const bar = () => screen.getByRole('region', { name: 'Project and unsaved changes' }).textContent!;
const update = (change: (p: Project) => Project) => act(() => void now.update(change));
const save = async () => { act(() => now.save()); await settled(); };
const onDisk = async () => (await jsonRepository(dir).load())!.project;

async function mount() {
  cleanup();
  vi.resetModules();
  now = undefined!;
  running = [];
  host = new SessionHost(() => checked(jsonRepository(dir, { settleMs: 5, watchFolder: (_folder, on) => { changed = on; return { dispose: () => {} }; } })), {
    post: (m: ToWebview) => act(() => void window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) }))),
    ask: async () => undefined, error: () => {}, show: () => {}, reopen: () => {},
  }, { known: 'Ann', need: async () => 'Ann' });
  const { navigate } = await import('../src/webview/lib/router');
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  const { Shell } = await import('../src/webview/App');
  const Spy = () => { now = useProject(); return null; };
  navigate('changes');
  render(<ProjectProvider><Spy /><Shell /></ProjectProvider>);
  await waitFor(() => expect(now).toBeTruthy(), { timeout: 15_000 });
  await settled();
}
const start = async (p: Project) => { writeFolder(dir, toFiles(stored(p))); await mount(); };
/** Somebody else changes the folder, and the page is told. */
const outside = async (p: Project) => { const was = now.saved; writeFolder(dir, toFiles(stored(p))); changed(); await waitFor(() => { if (now.saved === was) throw new Error('nothing came in'); }, { timeout: 15_000 }); await settled(); };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'icd-fix-'));
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => void running.push(m.type === 'ready' ? host.start({ kind: 'folder', path: dir }) : host.receive(structuredClone(m))) }));
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true, maxRetries: 20 }); });

describe('an edit', () => {
  it('writes the paths in the same step, and one Undo takes both back', async () => {
    await start(air());
    expect([now.dirty, said(now.project)]).toEqual([false, BARE]);
    const before = now.project;
    update(alsoOnB);
    expect(said(now.project)).toEqual(AT_1);
    expect(now.edits).toBe(1);
    act(() => now.undo());
    expect(now.project).toBe(before);
    expect(now.dirty).toBe(false);
    // Undo in the middle: the names are as they were then, and the next edit reads them anew.
    update(alsoOnB);
    update(off('1'));
    act(() => now.undo());
    expect(said(now.project)).toEqual(AT_1);
    act(() => now.undo());
    update(off('1'));
    expect(said(now.project)).toEqual(AT_1);
  });

  it('that leaves the paths alone writes nothing', async () => {
    await start(air());
    const { mappings, signalBindings } = now.project;
    update((p) => ({ ...p, signals: p.signals.map((s) => ({ ...s, description: 'x' })) }));
    expect(now.edits).toBe(1);
    expect([now.project.mappings === mappings, now.project.signalBindings === signalBindings]).toEqual([true, true]);
  });
});

describe('opening', () => {
  it('leaves a folder that is as it was committed without an unsaved change', async () => {
    await start(air());
    expect([now.dirty, now.notice]).toEqual([false, undefined]);
  });

  it('finds a merge made outside, says so, and writes nothing more once it is saved', async () => {
    await start(movedOutside(air()));
    expect([now.dirty, now.edits, said(now.project)]).toEqual([true, 0, AT_1]);
    expect(bar()).toContain('4 names of signals were given the path they had until then');
    expect(said(await onDisk())).toEqual(BARE);
    await save();
    expect([now.failed, now.dirty]).toEqual([undefined, false]);
    expect(said(await onDisk())).toEqual(AT_1);
    await mount();
    expect([now.dirty, now.notice, said(now.project)]).toEqual([false, undefined, AT_1]);
  });

  it('has nothing to discard until the person edits, and then only that', async () => {
    await start(movedOutside(air()));
    const button = () => screen.getByRole('button', { name: 'Discard changes' });
    const why = () => document.getElementById(button().getAttribute('aria-describedby')!)!.textContent;
    const opened = now.project;
    expect([now.dirty, button().getAttribute('aria-disabled')]).toEqual([true, 'true']);
    expect(why()).toBe('You have made no edit that could be discarded. Save keeps what is unsaved.');
    act(() => button().click());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    update((p) => ({ ...p, signals: p.signals.map((s) => ({ ...s, description: 'x' })) }));
    expect(button().getAttribute('aria-disabled')).toBeNull();
    act(() => button().click());
    expect(screen.getByRole('alertdialog').textContent).toContain('Discard 1 unsaved edit in ');
    act(() => screen.getByRole('button', { name: 'Discard 1 unsaved edit' }).click());
    expect([now.project, now.dirty, now.edits]).toEqual([opened, true, 0]);
    expect(button().getAttribute('aria-disabled')).toBe('true');
  });

  it('gives no name to another path by Discard and an edit after it', async () => {
    await start(movedOutside(air()));
    update((p) => ({ ...p, signals: p.signals.map((s) => ({ ...s, description: 'x' })) }));
    act(() => now.discard());
    expect([now.edits, said(now.project), now.project.signals[0].description]).toEqual([0, AT_1, undefined]);
    expect(bar()).toContain('were given the path');
    update((p) => transmit(p, onB(9)));
    expect(said(now.project)).toEqual(AT_1);
    act(() => now.undo());
    expect(said(now.project)).toEqual(AT_1);
    act(() => now.undo());
    expect(said(now.project)).toEqual(AT_1);
  });

  it('is the same in the command line, which writes nothing', async () => {
    writeFolder(dir, toFiles(stored(movedOutside(air()))));
    const files = held(dir);
    expect(said((await openFolder(dir)).project)).toEqual(AT_1);
    expect(held(dir)).toEqual(files);
  });
});

describe('a change that comes in while the project is open', () => {
  it('is held against what was on screen, also when it brings its own commit', async () => {
    const p = air();
    await start(p);
    const moved = off('1')(alsoOnB(p));
    await outside({ ...moved, committed: designOf(stored(moved)) });
    expect([now.dirty, now.edits, said(now.project)]).toEqual([true, 0, AT_1]);
    expect(bar()).toContain('were given the path');
  });

  it('is put together with an edit, and no name goes along', async () => {
    const p = air();
    await start(p);
    update((p) => ({ ...p, signals: p.signals.map((s) => ({ ...s, description: 'mine' })) }));
    await outside(movedOutside(p));
    expect(now.conflicts).toEqual([]);
    expect([now.project.signals[0].description, said(now.project)]).toEqual(['mine', AT_1]);
    act(() => now.undo());
    expect([now.project.signals[0].description, said(now.project)]).toEqual([undefined, AT_1]);
  });

  it('counts the paths of both edits together', async () => {
    // Mine puts the message on CAN-B as well, theirs takes it off CAN-A.
    const p = air();
    await start(p);
    update(alsoOnB);
    await outside({ ...off('1')(p), committed: p.committed });
    expect(now.project.realizations.map((r) => r.id)).toEqual(['ICD-PHY-0008']);
    expect(said(now.project)).toEqual(AT_1);
  });
});
