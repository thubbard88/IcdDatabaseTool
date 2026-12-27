import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import type { Project } from '../src/core/model/types';
import { signalById } from '../src/core/routing';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import { emptyProject } from '../src/core/model/empty';
import { named } from '../src/core/stored/names';
import { opened } from '../src/core/stored/records';
import type { StoredProject } from '../src/core/stored/storedProject';
import { threeAdcs } from './instances/fixtures';
import { big } from './manySignals';

/* Editing many rows at once, by keyboard alone (issue 411). */

let store: ReturnType<typeof useProject>;
const Grab = () => { store = useProject(); return null; };
const open = (p: Project) => { act(() => navigate('signals')); render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); };
const rows = () => [...document.querySelectorAll<HTMLElement>('main tr[data-record]')];
const at = () => document.activeElement as HTMLElement;
const key = (k: string, more = {}) => act(() => { fireEvent.keyDown(at(), { key: k, ...more }); });
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const push = (name: string | RegExp) => act(() => { const b = button(name); b.focus(); fireEvent.click(b); });
const type = (label: string | RegExp, value: string) => act(() => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); });
const preview = () => within(screen.getByRole('region', { name: 'Preview of the change' }));
const small = () => big({ signals: 20, lrus: 4, buses: 1 });
const settle = () => act(() => new Promise((r) => { setTimeout(r, 40); }));

const firstThree = () => {
  act(() => rows()[0].focus());
  key(' ');
  key('ArrowDown', { shiftKey: true });
  key('ArrowDown', { shiftKey: true });
};

describe('the signal catalogue', () => {
  it('takes rows with Shift, shows old and new, writes once and undoes once, and the keyboard is back on the row', async () => {
    open(small());
    firstThree();
    expect(document.body.textContent).toContain('3 signals selected');
    const ids = rows().slice(0, 3).map((r) => r.dataset.record!);
    push('Edit several...');
    type('What to change', 'max');
    type(/^New value/, '500 kt');
    act(() => { fireEvent.submit(at().closest('form') ?? screen.getByRole('form', { name: 'Edit several signals' })); });
    expect(at().textContent).toBe('Preview: 3 signals');
    expect(preview().getAllByRole('cell', { name: '450 kt' })).toHaveLength(3);
    expect(preview().getAllByRole('cell', { name: '500 kt' })).toHaveLength(3);
    expect(store.edits).toBe(0);
    push('Change 3 signals');
    expect(store.edits).toBe(1);
    expect(ids.map((id) => signalById(store.project, id)!.max)).toEqual([500, 500, 500]);
    await settle();
    expect(at().dataset.record).toBe(ids[0]);
    expect(document.body.textContent).toContain('3 signals selected');
    act(() => { store.undo(); });
    expect(ids.map((id) => signalById(store.project, id)!.max)).toEqual([450, 450, 450]);
  });

  it('cannot apply a wrong unit, and Escape leaves all as it was', async () => {
    const p = small();
    open(p);
    firstThree();
    push('Edit several...');
    type('What to change', 'max');
    type(/^New value/, '500 m');
    push('Review the change');
    expect(preview().getAllByText(/in m, and this value is in kt/)).toHaveLength(3);
    expect(button(/^Change 0 signals/).disabled).toBe(true);
    key('Escape');
    expect(screen.queryByRole('region', { name: 'Preview of the change' })).toBeNull();
    // What was typed is still there to be mended, and the next Escape closes the form.
    expect(screen.getByLabelText<HTMLInputElement>(/^New value/).value).toBe('500 m');
    expect(at().textContent).toBe('Review the change');
    push('Review the change');
    push('Back');
    expect(at().textContent).toBe('Review the change');
    key('Escape');
    expect(screen.queryByRole('form', { name: 'Edit several signals' })).toBeNull();
    expect(store.edits).toBe(0);
    await settle();
    expect(at().dataset.record).toBe(rows()[0].dataset.record);
    expect(document.body.textContent).toContain('3 signals selected');
  });

  it('says how many a filter hides, and takes them only when asked', () => {
    open(small());
    firstThree();
    const ids = rows().slice(0, 3).map((r) => r.dataset.record!);
    act(() => { fireEvent.change(screen.getByPlaceholderText(/^Name, ID, unit/), { target: { value: ids[1] } }); });
    expect(document.body.textContent).toContain('3 signals selected, 2 of them hidden');
    push('Edit several...');
    type('What to change', 'latencyMs');
    type(/^New value/, '20');
    push('Review the change');
    expect(preview().getByText(/The filters hide 2 of them. They are left out/)).toBeTruthy();
    expect(button('Change 1 signal')).toBeTruthy();
    act(() => { fireEvent.click(preview().getByRole('checkbox')); });
    push('Change 3 signals');
    expect(ids.map((id) => signalById(store.project, id)!.latencyMs)).toEqual([20, 20, 20]);
  });

  it('takes a pasted table, and leaves rows out only when told to', () => {
    open(small());
    push('Edit several...');
    type('Paste rows from a spreadsheet', 'Signal\tMaximum\nSignal 1\t500\nSignal 77\t1');
    push('Review the change');
    expect(button('Change 1 signal').disabled).toBe(true);
    push('Leave this row out');
    expect(preview().getByText('1 row left out.')).toBeTruthy();
    push('Change 1 signal');
    expect(store.project.signals[0].max).toBe(500);
    expect(store.edits).toBe(1);
  });

  it('keeps a replaced signal selected as the new one', async () => {
    open(sampleProject());
    const live = rows().find((r) => !r.textContent!.includes('Retired') && signalById(store.project, r.dataset.record!)!.type === 'float')!;
    act(() => live.focus());
    key(' ');
    push('Edit several...');
    type('What to change', 'latencyMs');
    type(/^New value/, '7');
    push('Review the change');
    await waitFor(() => expect(preview().getByText('Needs attention afterwards')).toBeTruthy());
    push('Change 1 signal');
    const id = signalById(store.project, live.dataset.record!)!.retiredBy;
    if (id) await waitFor(() => expect(at().dataset.record).toBe(id));
  });
});

it('takes a pasted table on the page of a message, and only for the signals it holds', () => {
  const p = small();
  act(() => navigate('messages', p.messages[0].id));
  render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
  push('Set rate or delay of several signals');
  push('A pasted table');
  type('Paste rows from a spreadsheet', 'Signal\tMaximum\nSignal 1\t500\nSignal 20\t500');
  push('Review the change');
  expect(preview().getByText(/This message does not hold it/)).toBeTruthy();
  push('Leave this row out');
  push('Change 1 signal');
  expect([store.project.signals[0].max, store.project.signals[19].max, store.edits]).toEqual([500, 450, 1]);
});

describe('messages that several LRUs send', () => {
  const holding = (d: object) => { const { history: _h, baselines: _b, committed: _c, ...rest } = emptyProject(); return named(opened({ ...rest, ...d, history: [], baselines: [], committed: { ...d, requirementIds: rest.requirementIds } } as unknown as StoredProject)); };
  const delays = (p: Project) => {
    act(() => navigate('messages', p.messages[0].id));
    render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
    push('Set rate or delay of several signals');
    type('What to change', 'latencyMs');
    type(/^New value/, '7');
    push('Review the change');
  };

  it('are confirmed once, in the preview, which names the shared revision', () => {
    const p = holding(threeAdcs({ released: false }).d);
    delays(p);
    expect(preview().getByText(/This changes 1 shared revision, for every LRU/)).toBeTruthy();
    expect(preview().getByText(/ADC-L, ADC-C and ADC-R/)).toBeTruthy();
    push(/^Change \d+ signals?$/);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store.edits).toBe(1);
    expect(store.project.messages[0].signalIds.every((id) => signalById(store.project, id)!.latencyMs === 7)).toBe(true);
    act(() => { store.undo(); });
    expect(store.project).toBe(p);
  });

  it('get a new revision when they are released, chosen in the preview and never by itself', () => {
    const p = holding(threeAdcs().d);
    delays(p);
    expect(button(/^Change 0 signals/).disabled).toBe(true);
    push('Make AirData_Status 1.3');
    expect(preview().getByText(/No LRU uses the new revision until it is moved there/)).toBeTruthy();
    push(/^Change [1-9]\d* signals?$/);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store.edits).toBe(1);
    expect(store.project.records!.definitions[0].revisions.map((r) => [r.label, r.state])).toEqual([['1.2', 'released'], ['1.3', 'working']]);
    expect(store.project.messages[0].signalIds).toEqual(p.messages[0].signalIds);
    act(() => { store.undo(); });
    expect(store.project).toBe(p);
  });
});

it('says so when somebody else changes the project before Apply, and writes what it then shows', () => {
  open(small());
  firstThree();
  const [id] = rows().map((r) => r.dataset.record!);
  push('Edit several...');
  type('What to change', 'max');
  type(/^New value/, '500');
  push('Review the change');
  act(() => { store.update((p) => ({ ...p, signals: p.signals.map((s) => (s.id === id ? { ...s, max: 470, range: '0 to 470' } : s)) })); });
  expect(preview().getByText(/The project was changed while this was open/)).toBeTruthy();
  expect(preview().getByRole('cell', { name: '470 kt' })).toBeTruthy();
});

it('stays with its signal when another row is looked at while the form is open', () => {
  open(small());
  act(() => rows()[0].focus());
  key(' ');
  const [first] = rows().map((r) => r.dataset.record!);
  push('Edit several...');
  type('What to change', 'max');
  type(/^New value/, '500');
  act(() => { fireEvent.click(rows()[4]); });
  push('Review the change');
  push('Change 1 signal');
  expect(store.project.signals.filter((s) => s.max === 500).map((s) => s.id)).toEqual([first]);
});

it('reads a value from one column only, the one that was chosen last', () => {
  open(small());
  push('Edit several...');
  type('Paste rows from a spreadsheet', 'Signal\tMaximum\tNew\nSignal 1\t500\t600');
  type('Column 3, New', 'max');
  expect((screen.getByLabelText('Column 2, Maximum') as HTMLSelectElement).value).toBe('skip');
  push('Review the change');
  push('Change 1 signal');
  expect(store.project.signals[0].max).toBe(600);
});
