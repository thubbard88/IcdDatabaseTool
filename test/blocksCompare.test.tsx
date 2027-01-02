import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import type { Project } from '../src/core/model/types';
import * as edit from '../src/core/blocks/edit';
import { sampleProject } from '../src/webview/model/sample';
import { block } from './blocks/edits';
import { BLOCK, PORT } from './blocks/fixture';
import { puffin } from './puffin';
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
    expect(screen.getByText(/Combined with the stored version/)).toBeTruthy();
    // The button that was pressed is gone, so the keyboard is at what comes next.
    expect(document.activeElement).toBe(button('Save'));
    click('Undo');
    expect(now.project).toBe(before);
    // That it was combined is not so any more.
    expect(screen.queryByText(/Combined with the stored version/)).toBeNull();
    // With the answers, so that nobody has to give them again.
    expect(questions().map((x) => x.textContent)).toEqual(['monitor.value: which line? the stored one is kept', 'Keep b, or remove it? mine is kept']);
    expect(from()).toBe(PORT.execPitch);
    expect(button('Save').getAttribute('aria-disabled')).toBe('true');
  });

  it('goes back in steps: an edit after it, the questions, and the edit of before', async () => {
    await twoPeople();
    const before = now.project;
    click('Keep mine');
    click('Keep mine');
    click('See the result');
    click('Use this');
    act(() => void now.update(block(BLOCK.filter, (b) => { b.description = 'Later.'; })));
    click('Undo');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    click('Undo');
    expect(now.project).toBe(before);
    click('See the result');
    click('Use this');
    click('Undo');
    click('Undo');
    expect([from(), now.dirty, screen.queryByRole('alertdialog')]).toEqual([PORT.navState, false, null]);
  });

  it('forgets answers and questions when all is discarded', async () => {
    await twoPeople();
    click('Keep mine');
    click('Discard changes');
    fireEvent.click(screen.getByRole('button', { name: 'Discard 1 unsaved edit' }));
    expect([from(), now.dirty, screen.queryByRole('region', { name: 'Questions about the blocks' })]).toEqual([PORT.navState, false, null]);
  });

  it('shows the result also where ports are signals of the ICD that arrive at another rate', async () => {
    const aircraft = await puffin();
    const id = aircraft.blocks!.find((b) => b.name === 'torque_schedule')!.id;
    const startAt = (step: number) => by((p) => edit.setRate(p, id, 10, step));
    await mount(aircraft);
    act(() => void now.update(startAt(2)));
    load(startAt(3)(aircraft), 'external', 'r2');
    expect(questions().map((x) => x.textContent)).toEqual(['torque_schedule: which start step? not answered']);
    for (const name of ['Base', 'Mine', 'Stored']) { fireEvent.click(version(name)); expect(screen.getByRole('group', { name: `${name}: Blocks in fcc` })).toBeTruthy(); }
    click('Keep mine');
    click('See the result');
    expect(screen.getByRole('group', { name: 'Result: Blocks in fcc' }).textContent).toContain('[Pressure Altitude]');
    click('Use this');
    expect(now.project.blocks!.find((b) => b.id === id)!.startStep).toBe(2);
  });

  it('never takes out what others stored by an Undo during a save', async () => {
    const line = (id: string) => block(BLOCK.monitor, (b) => { b.ports[0].from = id; });
    await mount(base);
    act(() => void now.update(line(PORT.execPitch)));
    load(line(PORT.navState)(base), 'external', 'r2');
    click('Keep the stored one');
    click('See the result');
    click('Use this');
    act(() => void now.update(block(BLOCK.filter, (b) => { b.description = 'Later.'; })));
    click('Save');
    expect(saves()).toHaveLength(1);
    act(() => void now.undo());
    act(() => void now.undo());
    expect(from()).toBe(PORT.navState);
  });

  it('takes the result away when the stored version changes, also where the questions are the same', async () => {
    await twoPeople();
    click('Keep mine');
    click('Keep mine');
    click('See the result');
    load(block(BLOCK.filter, (b) => { b.description = 'Another save.'; })(theirs(base)), 'external', 'r3');
    expect(screen.getByText(/The stored version changed again/).textContent).toContain('The questions are the same');
    expect(screen.queryByRole('button', { name: 'Use this' })).toBeNull();
    click('See the result');
    click('Use this');
    expect(now.project.blocks!.find((b) => b.id === BLOCK.filter)!.description).toBe('Another save.');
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

  it('asks about the settings of the blocks in the table, beside the questions on the diagram', async () => {
    const folder = (text: string) => (p: Project): Project => ({ ...p, blockSettings: { ...p.blockSettings, generatedFolder: text } });
    await mount(base);
    act(() => void now.update((p) => folder('mine')(mine(p))));
    load(folder('theirs')(theirs(base)), 'external', 'r2');
    expect(within(screen.getByRole('table')).getAllByRole('radiogroup')).toHaveLength(1);
    expect(screen.getByRole('table').textContent).toMatch(/mine.*theirs/);
    expect(screen.getByRole('table').textContent).toContain('Settings of the blocks › Folder of the generated files');
    expect(questions()).toHaveLength(2);
  });

  it('shows a question about a chart inside that chart', async () => {
    const name = (text: string) => block(BLOCK.modes, (b) => { b.chart!.states.find((s) => s.name === 'Active')!.name = text; });
    await mount(base);
    act(() => void now.update(name('Working')));
    load(name('Running')(base), 'external', 'r2');
    expect(questions().map((x) => x.textContent)).toEqual(['modes.Working: which name? not answered']);
    expect(screen.getByRole('group', { name: 'Mine: Inside modes' })).toBeTruthy();
    // The mark and the question are in the name, as a screen reader has no picture.
    expect(screen.getByRole('button', { name: /^State Working.*\. changed, choose$/ })).toBeTruthy();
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

  it('compares commits, a baseline from before there were blocks, and one that names an LRU that is gone', async () => {
    await mount(base);
    cleanup();
    const store = await import('../src/webview/model/store');
    const { OnDiagram } = await import('../src/webview/components/blocks/compare/OnDiagram');
    const { commitChanges, designAt, pendingChanges } = await import('../src/core/changes');
    const { changeId } = await import('../src/core/diff');
    const { baselineDesign } = await import('../src/core/baselines');
    const show = (before: Pick<Project, 'blocks' | 'blockTypes'>, after: Pick<Project, 'blocks' | 'blockTypes'>) => {
      cleanup();
      render(<store.ProjectProvider><OnDiagram project={after as Project} before={before} after={after} names={['Was', 'Is']} /></store.ProjectProvider>);
      load(base, 'load', 'r1');
      const open = screen.queryByRole('button', { name: 'Compare the blocks on the diagram' });
      if (!open) return undefined;
      fireEvent.click(open);
      return screen.getByRole('list', { name: 'What differs' }).textContent!;
    };
    const commit = (p: Project, message: string) => commitChanges(p, pendingChanges(p).map(changeId), { message, author: 'A. Writer', date: '2026-05-06T07:08:09.000Z' });
    const plain = sampleProject();
    const first = commit({ ...plain, blocks: base.blocks, blockTypes: base.blockTypes }, 'blocks');
    const second = commit(inTurn(by((p) => edit.setBlock(p, TASKS.b, { description: 'Later.' })))(first), 'later');
    const [a, b] = ['blocks', 'later'].map((message) => designAt(second, second.history.find((h) => h.message === message)!.id!)!);
    expect(show(a, b)).toContain('Block b: changed (set the description of b to "Later.").');
    const old = baselineDesign(second, second.baselines[0].label)!;
    expect(old.blocks).toBeUndefined();
    expect(show(old, second)).toContain('Block exec: new.');
    expect(show(second, old)).toContain('Block exec: removed.');
    expect(show(old, old)).toBeUndefined();
    const gone = block(BLOCK.exec, (x) => { x.lrus = ['ICD-DEV-9999']; })(base);
    expect(show(gone, base)).toMatch(/let exec run on/);
    expect(show(base, gone)).toContain('let exec run on an LRU that is gone');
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
