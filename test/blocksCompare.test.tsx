import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import type { Project } from '../src/core/model/types';
import * as edit from '../src/core/blocks/edit';
import { sampleProject } from '../src/webview/model/sample';
import { block } from './blocks/edits';
import { BLOCK, PORT } from './blocks/fixture';
import { base, by, inTurn, TASKS } from './blocks/mergeRows';

/** Issue 463: two people change one block diagram. The second one to save is asked, on the diagram and in a list. */

let posted: ToHost[];
let now: ReturnType<typeof import('../src/webview/model/store').useProject>;
const post = (m: ToWebview) => act(() => void window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) })));
const load = (project: Project, reason: 'load' | 'external', revision: string) =>
  post({ type: 'project', reason, session: 1, revision, project, folder: '/work/icd', name: 'icd', kind: 'folder', user: 'Ann' } as unknown as ToWebview);

async function mount(project: Project) {
  posted = [];
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => void posted.push(m) }));
  vi.resetModules();
  const store = await import('../src/webview/model/store');
  const { SaveBar } = await import('../src/webview/components/SaveBar');
  const Spy = () => { now = store.useProject(); return null; };
  render(<store.ProjectProvider><Spy /><SaveBar /></store.ProjectProvider>);
  load(project, 'load', 'r1');
}

const mine = inTurn(block(BLOCK.monitor, (b) => { b.ports[0].from = PORT.execPitch; }), by((p) => edit.removeBlock(p, TASKS.b)));
const theirs = inTurn(block(BLOCK.monitor, (b) => { b.ports[0].from = PORT.navState; }), by((p) => edit.setBlock(p, TASKS.b, { description: 'Kept by them.' })));

async function twoPeople() {
  await mount(base);
  act(() => void now.update(mine));
  load(theirs(base), 'external', 'r2');
}
const questions = () => within(screen.getByRole('list', { name: 'Questions about the blocks' })).getAllByRole('button');
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const click = (name: string | RegExp) => fireEvent.click(button(name));
const from = () => now.project.blocks!.find((b) => b.id === BLOCK.monitor)!.ports[0].from;
const version = (name: string) => screen.getByRole('radio', { name }) as HTMLButtonElement;
const saves = () => posted.filter((m) => m.type === 'save');

beforeEach(() => { vi.unstubAllGlobals(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('two people change one block diagram', () => {
  it('asks on the diagram, and all can be done from the list', async () => {
    await twoPeople();
    expect(screen.queryByRole('table')).toBeNull();
    expect(questions().map((x) => x.textContent)).toEqual(['monitor.value: which line? not answered', 'Keep b, or remove it? not answered']);
    const detail = screen.getByRole('group', { name: 'monitor.value: which line?' });
    expect(detail.textContent).toContain('You: joined exec.pitch to monitor.value.');
    expect(detail.textContent).toContain('The other person: joined nav_filter.nav_state to monitor.value.');
    expect(within(detail).getByRole('list', { name: 'What "Keep mine" does' }).textContent).toContain('monitor.value is fed by exec.pitch');
    expect(within(detail).getByRole('list', { name: 'What "Keep the stored one" does' }).textContent).toContain('monitor.value is fed by nav_filter.nav_state');
    expect(version('Result').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Use this' })).toBeNull();

    // Down goes to the next question, and the diagram follows to where it is.
    questions()[0].focus();
    fireEvent.keyDown(questions()[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(questions()[1]);
    expect(screen.getByRole('group', { name: 'Keep b, or remove it?' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Mine: Blocks in tasks' })).toBeTruthy();

    // After an answer the keyboard is at the next open question.
    click('Keep mine');
    expect(document.activeElement).toBe(questions()[0]);
    expect(questions()[1].textContent).toContain('mine is kept');
    click('Keep the stored one');
    expect(document.activeElement).toBe(button('See the result'));
    click('See the result');
    expect(version('Result').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('list', { name: 'How the program runs' }).textContent).toContain('b does not run in tasks any more');
  });

  it('takes the answers as one edit, stores nothing before Save, and Undo brings the questions back', async () => {
    await twoPeople();
    const before = now.project;
    fireEvent.click(button('Keep the stored one'));
    fireEvent.click(button('Keep mine'));
    click('See the result');
    expect(now.project).toBe(before);
    click('Use this');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect([from(), now.project.blocks!.some((b) => b.id === TASKS.b), now.dirty, now.edits]).toEqual([PORT.navState, false, true, 1]);
    expect(saves()).toEqual([]);
    click('Undo');
    expect(now.project).toBe(before);
    expect(questions()).toHaveLength(2);
    expect(from()).toBe(PORT.execPitch);
    expect(button('Save').getAttribute('aria-disabled')).toBe('true');
  });

  it('can be undone also where the stored version was kept in all', async () => {
    const line = (id: string) => block(BLOCK.monitor, (b) => { b.ports[0].from = id; });
    await mount(base);
    act(() => void now.update(line(PORT.execPitch)));
    load(line(PORT.navState)(base), 'external', 'r2');
    click('Keep the stored one');
    click('See the result');
    click('Use this');
    expect([from(), now.dirty, now.edits]).toEqual([PORT.navState, false, 1]);
    click('Undo');
    expect(questions()).toHaveLength(1);
    expect(from()).toBe(PORT.execPitch);
  });

  it('says so when the stored version changes again, and keeps only the answers that still are about the same', async () => {
    await twoPeople();
    click('Keep mine');
    click('Keep mine');
    load(block(BLOCK.monitor, (b) => { b.ports[0].from = PORT.altitude; delete b.ports[0].delayed; })(theirs(base)), 'external', 'r3');
    expect(screen.getByText(/The stored version changed again/).textContent).toContain('1 question is new or asks about other values');
    expect(questions().map((x) => x.textContent)).toEqual(['monitor.value: which line? not answered', 'Keep b, or remove it? mine is kept']);
    expect(version('Result').disabled).toBe(true);
  });

  it('asks about other data in the table as before, and takes both together', async () => {
    const note = (text: string) => (p: Project): Project => ({ ...p, nextRelease: text });
    await mount(base);
    act(() => void now.update((p) => note('7.1')(mine(p))));
    load(note('9.9')(theirs(base)), 'external', 'r2');
    expect(screen.getByRole('radiogroup', { name: 'Keep for Next release' })).toBeTruthy();
    click('Keep mine');
    click('Keep mine');
    expect(version('Result').disabled).toBe(true);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Keep for Next release' })).getByRole('radio', { name: 'Stored' }));
    click('See the result');
    click('Use this');
    expect([now.project.nextRelease, from()]).toEqual(['9.9', PORT.execPitch]);
  });

  it('shows a question about a chart inside that chart', async () => {
    const name = (text: string) => block(BLOCK.modes, (b) => { b.chart!.states.find((s) => s.name === 'Active')!.name = text; });
    await mount(base);
    act(() => void now.update(name('Working')));
    load(name('Running')(base), 'external', 'r2');
    expect(questions().map((x) => x.textContent)).toEqual(['modes.Working: which name? not answered']);
    expect(screen.getByRole('group', { name: 'Mine: Inside modes' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^State Working/ })).toBeTruthy();
    click('Keep the stored one');
    click('See the result');
    click('Use this');
    expect(now.project.blocks!.find((b) => b.id === BLOCK.modes)!.chart!.states.map((s) => s.name)).toContain('Running');
  });

  it('shows on the diagram what fits as records and not together, until it is mended', async () => {
    const add = by((p) => edit.addBlock(p, { name: 'log', kind: 'code', parent: BLOCK.exec }));
    await mount(base);
    act(() => void now.update(add));
    load(add(base), 'external', 'r2');
    const panel = screen.getByRole('region', { name: 'The two versions do not fit together' });
    expect(panel.textContent).toContain('log');
    fireEvent.click(within(panel).getByRole('button', { name: 'Show it on the diagram' }));
    expect(within(panel).getByRole('list', { name: 'What differs' })).toBeTruthy();
    act(() => void now.undo());
    expect(screen.queryByRole('region', { name: 'The two versions do not fit together' })).toBeNull();
  });

  it('looks as it did in a project without blocks', async () => {
    await mount(sampleProject());
    act(() => void now.update((p) => ({ ...p, nextRelease: '7.1' })));
    load({ ...sampleProject(), nextRelease: '9.9' }, 'external', 'r2');
    expect(screen.getByRole('radiogroup', { name: 'Keep for Next release' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Questions about the blocks' })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Stored' }));
    click('Combine');
    // Undo goes to the stored version, as it always did.
    expect([now.edits, now.project.nextRelease]).toEqual([0, '9.9']);
  });
});
