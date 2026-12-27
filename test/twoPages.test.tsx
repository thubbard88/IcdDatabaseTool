import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionHost } from '../src/extension/session';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { runChecks } from '../src/core/checks';
import { addDevice } from '../src/core/deviceEdit';
import { editRecords } from '../src/core/editRecords';
import { removeDevice } from '../src/core/instances/installations';
import { subscribe } from '../src/core/instances/subscriptions';
import { designOf } from '../src/core/stored/migrate';
import { named, stored } from '../src/core/stored/names';
import type { Project } from '../src/core/model/types';
import { sampleProject } from '../src/webview/model/sample';
import { writeFolder } from './folder';
import { checked, jsonRepository, toFiles } from './present';

/** Two people with one folder: one has the page open with an edit, the other saves meanwhile. The page, the host and a real folder together. */

let dir: string;
let asked: { message: string; detail: string }[];
let answer: string | undefined;
let running: Promise<unknown>[];
let leave: () => void;
let now: ReturnType<typeof import('../src/webview/model/store').useProject>;

const onDisk = async () => named((await jsonRepository(dir).load())!.project);
const settled = async () => { await act(async () => { while (running.length) await running.shift(); }); };
const save = async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); await settled(); };
const bar = () => screen.getByRole('region', { name: 'Project and unsaved changes' }).textContent!;
const errors = (p: Project) => runChecks(p).findings.filter((f) => f.level === 'Error').map((f) => f.id);
/** Answers every question in the panel, and presses Combine. */
const answered = (which: 'Mine' | 'Stored') => {
  const panel = screen.getByRole('alertdialog');
  for (const x of within(panel).getAllByRole('radio', { name: which })) fireEvent.click(x);
  fireEvent.click(within(panel).getByRole('button', { name: 'Combine' }));
};

async function other(change: (p: Project) => Project) {
  const r = jsonRepository(dir);
  const { project, revision } = (await r.load())!;
  await r.save(stored(change(named(project))), revision);
}

async function mount(p: Project) {
  writeFolder(dir, toFiles(stored(p)));
  const host = new SessionHost(() => checked(jsonRepository(dir, { settleMs: 5 })), {
    post: (m: ToWebview) => { if (here) act(() => void window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) }))); },
    ask: async (message, detail) => { asked.push({ message, detail }); return answer; }, error: () => {}, show: () => {}, reopen: () => {},
  }, { known: 'Ann', need: async () => 'Ann' });
  let here = true;
  leave = () => { here = false; };
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => { running.push(m.type === 'ready' ? host.start({ kind: 'folder', path: dir }) : host.receive(structuredClone(m))); } }));
  vi.resetModules();
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  const { SaveBar } = await import('../src/webview/components/SaveBar');
  const Spy = () => { now = useProject(); return null; };
  render(<ProjectProvider><Spy /><SaveBar /></ProjectProvider>);
  await settled();
  await waitFor(() => expect(now?.project.devices.length).toBeTruthy());
}

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-pages-')); [asked, answer, running] = [[], undefined, []]; });
afterEach(() => { leave(); cleanup(); vi.unstubAllGlobals(); rmSync(dir, { recursive: true, force: true, maxRetries: 20 }); });

const clean = () => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)), commitDraft: '' }; };

describe('one removes an LRU, and the other makes it a receiver', () => {
  const start = (): Project => { const q = addDevice(clean(), 'GONE-1', 'Spare', undefined, { uid: 'ICD-DEV-700000' }); const p = named(stored({ ...q, devices: q.devices.map((d) => (d.id === 'GONE-1' ? { ...d, ports: [{ name: 'P1', bus: 'CAN-A' }] } : d)) })); return { ...p, committed: designOf(stored(p)) }; };
  const MESSAGE = 'ICD-MSG-0142';
  const use = (p: Project): Project => editRecords(p, (d) => subscribe(d, { messageId: MESSAGE, device: 'ICD-DEV-700000' })).project;
  const gone = (p: Project) => editRecords(p, (d) => removeDevice(d, 'ICD-DEV-700000')).project;
  it.each([['here', gone, use], ['there', use, gone]])('removed %s: nothing is asked when they are put together, and the save asks', async (_where, mine, theirs) => {
    const base = start();
    await mount(base);
    act(() => void now.update(mine));
    await other(theirs);
    await save();
    expect(bar()).toMatch(/Nothing was saved yet\. Save again/);
    expect(now.blocked).toBe(false);
    expect(asked).toEqual([]);
    const before = errors(await onDisk());
    await save();
    expect(asked).toHaveLength(1);
    expect(asked[0].message).toBe('This save would leave references that lead nowhere.');
    expect(bar()).toMatch(/Nothing was written/);
    expect(errors(await onDisk())).toEqual(before);
    answer = 'Save anyway';
    await save();
    expect(errors(await onDisk()).filter((x) => !errors(base).includes(x)).join()).toMatch(/^reference:/);
  });
});
