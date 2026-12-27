import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { designOf } from '../src/core/stored/migrate';
import { approve } from '../src/core/approvals';
import { candidateOf } from '../src/core/baselines';
import { markChanges } from '../src/core/people';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { stored } from '../src/core/stored/names';
import { wholeOf } from './handedOver';

const NOW = '2026-05-06T07:08:09.000Z';
const posted: ToHost[] = [];
const post = (m: ToWebview) => act(() => { window.dispatchEvent(new MessageEvent('message', { data: m })); });
const load = (project: Project, user?: string) => post({ type: 'project', reason: 'load', session: 1, revision: 'r1', project, folder: '/data', user });
const saves = () => posted.filter((m): m is Extract<ToHost, { type: 'save' }> => m.type === 'save');
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
/** The host says that the last save worked. */
const confirm = (revision = 'r2') => { const { version } = saves().at(-1)!; post({ type: 'saved', session: 1, version, revision }); };
const click = (name: string | RegExp) => fireEvent.click(button(name));
const first = sampleProject().signals[0];
const edited = (p: Project, description: string): Project => ({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, description })) });
function releasable(): Project {
  const p = sampleProject();
  delete p.roles['ICD-MSG-0150'].EICAS;
  p.signals.forEach((s) => delete s.latencyMs);
  return { ...p, committed: designOf(stored(p)), approvals: ['Systems approval'] };
}

let now: ReturnType<typeof import('../src/webview/model/store').useProject>;
async function mount(which: 'Changes' | 'Baselines') {
  vi.resetModules();
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  const { SaveBar } = await import('../src/webview/components/SaveBar');
  const Screen = which === 'Changes' ? (await import('../src/webview/screens/Changes')).Changes : (await import('../src/webview/screens/Baselines')).Baselines;
  function Spy() { now = useProject(); return null; }
  render(<ProjectProvider><Spy /><SaveBar /><Screen /></ProjectProvider>);
}
beforeEach(() => { posted.length = 0; vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => posted.push(m) })); });
afterEach(() => vi.unstubAllGlobals());

describe('the name on screen', () => {
  it('is used for a commit without typing it, and can be changed', async () => {
    await mount('Changes');
    load(edited(sampleProject(), 'x'), 'Ann');
    const box = screen.getByLabelText('Author, required') as HTMLInputElement;
    expect([box.value, box.readOnly]).toEqual(['Ann', true]);
    fireEvent.change(screen.getByLabelText(/Change message, required/), { target: { value: 'why' } });
    click('Change name');
    expect(posted[posted.length - 1]).toEqual({ type: 'name' });
    post({ type: 'user', user: 'Bob' });
    expect(button('Your name on changes: Bob')).toBeTruthy();
    click(/^Commit \d+ change/);
    // Knowing or changing the name is not an edit, and nor is the commit: only the message is.
    expect(now.edits).toBe(1);
    confirm();
    expect(now.project.history[0].author).toBe('Bob');
    expect([now.edits, now.dirty]).toEqual([0, false]);
  });
  it('typed for the first commit is remembered, and an email address is refused', async () => {
    await mount('Changes');
    load(edited(sampleProject(), 'x'));
    expect(button('Your name on changes: not set')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Change message, required/), { target: { value: 'why' } });
    const type = (value: string) => fireEvent.change(screen.getByLabelText('Author, required'), { target: { value } });
    type('ann@example.invalid');
    click(/^Commit \d+ change/);
    expect(screen.getByRole('alert').textContent).toMatch(/not an email address/);
    expect(posted.some((m) => m.type === 'name')).toBe(false);
    type('Ann');
    click(/^Commit \d+ change/);
    // The name first, or the editor would ask for it before it saves.
    expect(posted.filter((m) => m.type === 'name' || m.type === 'save').map((m) => m.type)).toEqual(['name', 'save']);
    expect(posted).toContainEqual({ type: 'name', name: 'Ann' });
    confirm();
    expect(now.project.history[0].author).toBe('Ann');
  });
});

describe('who last saved a pending change', () => {
  it('is shown on the item, in the commit and in the item search, and "Not recorded" where there is no name', async () => {
    const base = releasable();
    await mount('Changes');
    const saved = markChanges(base, edited(base, 'saved by Ann'), 'Ann', NOW);
    load({ ...saved, signals: saved.signals.map((s, i) => (i === 1 ? { ...s, description: 'by a script' } : s)) }, 'Bob');
    const items = within(screen.getByRole('group', { name: 'Changed items' }));
    expect(items.getByText('Last saved by Ann, 2026-05-06 07:08')).toBeTruthy();
    expect(items.getByText('Last saved by: Not recorded')).toBeTruthy();
    expect(screen.getByText(/Includes changes last saved by Ann\./)).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: first.id } });
    expect(within(screen.getByRole('list', { name: 'Last saved' })).getByText(/Last saved by Ann/)).toBeTruthy();
    expect(screen.getByText(/not proof of identity/)).toBeTruthy();
    act(() => now.update((p) => edited(p, 'mine')));
    expect(items.getByText(/^Your edits are not saved yet\. Last saved by Ann/)).toBeTruthy();
  });
  it('reads "Not recorded" on commits and releases from before names were kept', async () => {
    await mount('Changes');
    load(sampleProject(), 'Bob');
    expect(screen.getAllByText(/^Not recorded · date not recorded/)).toHaveLength(3);
  });
  it('takes the marks of a save without making an edit, also in what Undo goes back to', async () => {
    await mount('Changes');
    const p = sampleProject();
    load(p, 'Ann');
    act(() => now.update((x) => edited(x, 'one')));
    act(() => now.save());
    act(() => now.update((x) => edited(x, 'two')));
    act(() => now.update((x) => ({ ...x, nextRelease: '9' })));
    const { lastChanged } = markChanges(p, wholeOf(saves()[0], p), 'Ann', NOW);
    post({ type: 'saved', session: 1, version: saves()[0].version, revision: 'r2', lastChanged });
    expect(now.project.signals[0].description).toBe('two');
    expect([now.dirty, now.edits]).toEqual([true, 2]);
    act(() => now.undo());
    expect(now.project.signals[0].description).toBe('two');
    act(() => now.undo());
    expect(now.dirty).toBe(false);
    expect(now.project.lastChanged).toEqual(lastChanged);
  });
});

describe('blocking a release while an approval is missing', () => {
  it('is off by default, is set on Baselines, and then stops Release and says what is missing', async () => {
    await mount('Baselines');
    load(releasable(), 'Ann');
    const rule = () => screen.getByLabelText('When an approval is missing') as HTMLSelectElement;
    expect([rule().value, button('Release baseline 2.4').disabled]).toEqual(['warn', false]);
    fireEvent.change(rule(), { target: { value: 'block' } });
    expect(button('Release baseline 2.4').disabled).toBe(true);
    expect(screen.getByText('Blocked by 1 missing approval (Systems approval)')).toBeTruthy();
    expect(screen.getByText(/Your edits are not saved yet/)).toBeTruthy();
    click('Undo');
    expect(button('Release baseline 2.4').disabled).toBe(false);
  });
  it('says who set it, and stays in force until a change of it is saved', async () => {
    const base = releasable();
    const p = markChanges(base, { ...base, missingApprovals: 'block' }, 'Ann', NOW);
    await mount('Baselines');
    load(p, 'Bob');
    expect(screen.getByText(/Last saved by Ann, 2026-05-06 07:08\./)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('When an approval is missing'), { target: { value: 'warn' } });
    expect(screen.getByText(/Releases stay blocked until you save this/)).toBeTruthy();
    expect(button('Release baseline 2.4').disabled).toBe(true);
    click('Undo');
    act(() => now.update((x) => approve(x, candidateOf(x), 'Systems approval', 'R. Viewer', NOW).project));
    click('Release baseline 2.4');
    click('Confirm release');
    expect(now.project.baselines).toEqual(p.baselines);
    confirm();
    expect(now.project.baselines[0]).toMatchObject({ label: '2.4', actor: 'Bob' });
    expect(screen.queryByRole('button', { name: /Withdraw release/ })).toBeNull();
    expect([now.edits, now.dirty]).toEqual([0, false]);
  });
  it('proposes your name for an approval, but lets another be given, and says who recorded it', async () => {
    const p = releasable();
    await mount('Baselines');
    load(p, 'Bob');
    click('Record Systems approval');
    const box = screen.getByLabelText('Approved by') as HTMLInputElement;
    expect([box.value, box.readOnly]).toEqual(['Bob', false]);
    fireEvent.change(box, { target: { value: 'R. Viewer' } });
    click('Record approval');
    act(() => now.save());
    const sent = saves()[0];
    post({ type: 'saved', session: 1, version: sent.version, revision: 'r2', lastChanged: markChanges(p, wholeOf(sent, p), 'Bob', NOW).lastChanged });
    expect(screen.getByText(/R\. Viewer \(recorded by Bob\)/)).toBeTruthy();
  });
});
