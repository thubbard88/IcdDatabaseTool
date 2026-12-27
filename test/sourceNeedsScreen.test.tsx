import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rename } from '../src/core/rename';
import { setSourceNeed, type SourceNeedFields } from '../src/core/sourceNeeds';
import { named } from '../src/core/stored/names';
import type { Project } from '../src/core/model/types';
import { Shell } from '../src/webview/App';
import { TypeToChoose } from '../src/webview/components/TypeToChoose';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { fromFiles, toFiles } from './present';

/** The screen of the needs for independent sources (issue 406, package 3 of docs/design/source-loss.md). */

let store: ReturnType<typeof useProject>;
const Grab = () => { store = useProject(); return null; };
const SIG = 'ICD-SIG-0611';
const opened = (p: Project) => named(fromFiles(toFiles(p)));
const example = () => opened(redundantExample());
const withNeed = (p: Project, more: Partial<SourceNeedFields> = {}) => setSourceNeed(p, { signalId: SIG, receiver: 'FCC-2', nominal: 2, minimum: 2, ...more }).project!;
function open(p: Project, hash = `#/signals/${SIG}`) {
  window.location.hash = hash;
  render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
}
const onLru = (p: Project, name: string) => `#/devices/${p.devices.find((d) => d.id === name)!.uid}`;
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const press = (name: string | RegExp) => act(() => { button(name).focus(); fireEvent.click(button(name)); });
const type = (label: string | RegExp, value: string) => act(() => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); });
const later = () => act(async () => { await new Promise((done) => setTimeout(done, 5)); });
const region = (name = `Independent sources of [Calibrated Airspeed]`) => screen.getByRole('group', { name });
const NOMINAL = 'Sources while nothing is lost';
const MINIMUM = 'Sources left after any one loss';

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.location.hash = ''; });

describe('a project without needs', () => {
  it('shows one small way to add one on the page of a signal and of an LRU, and nothing else', () => {
    const p = example();
    open(p);
    expect(button('Add a need for sources')).toBeTruthy();
    expect(screen.queryByText(/safety analysis/)).toBeNull();
    expect(screen.queryByText(/No need for sources/)).toBeNull();
    act(() => { window.location.hash = onLru(p, 'FCC-2'); window.dispatchEvent(new HashChangeEvent('hashchange')); });
    expect(button('Add a need for sources')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Independent sources' })).toBeNull();
  });
});

describe('by keyboard, one act and one Undo', () => {
  it('adds, changes and removes a need on the page of a signal', async () => {
    open(example());
    press('Add a need for sources');
    const form = screen.getByRole('form', { name: /Need for sources/ });
    expect(document.activeElement).toBe(screen.getByLabelText('LRU that receives it'));
    type('LRU that receives it', 'FCC-2');
    type(NOMINAL, '2');
    type(MINIMUM, '1');
    act(() => { fireEvent.submit(form); });
    await later();
    expect(store.project.sourceNeeds).toHaveLength(1);
    expect(document.activeElement!.textContent).toBe('The need was added. Undo takes it back.');
    expect(region().textContent).toContain('Needs 2 sources and 1 after any one loss.');
    expect(region().textContent).toContain('With nothing lost: 2 sources, as modelled: ADC-L and ADC-C.');
    expect(region().textContent).toContain('1 of 2 sources left after the loss of');
    expect(region().textContent).toContain('This is no safety analysis.');
    // The other receivers have a line each.
    expect(button('Add a need for FCC-3')).toBeTruthy();
    // Its form opens under that line, not below the whole list.
    press('Add a need for FCC-1');
    const line = button('Add a need for FCC-1').closest('li')!;
    expect(within(line).getByRole('form', { name: /Need for sources/ })).toBeTruthy();
    fireEvent.keyDown(within(line).getByRole('form'), { key: 'Escape' });
    expect(screen.queryByRole('form', { name: /Need for sources/ })).toBeNull();

    press('Change the need for FCC-2');
    expect(document.activeElement).toBe(screen.getByLabelText(NOMINAL));
    type(MINIMUM, '2');
    press('Change the need');
    await later();
    expect(store.project.sourceNeeds![0].minimum).toBe(2);
    expect(region().textContent).toContain('Not met');
    act(() => store.undo());
    expect(store.project.sourceNeeds![0].minimum).toBe(1);
    act(() => store.undo());
    expect(store.project.sourceNeeds).toBeUndefined();
    act(() => { store.update((p) => withNeed(p)); });
    press('Remove the need for FCC-2');
    await later();
    expect(store.project.sourceNeeds).toBeUndefined();
    expect(document.activeElement!.textContent).toContain('The need for FCC-2 was removed');
    act(() => store.undo());
    expect(store.project.sourceNeeds).toHaveLength(1);
  });

  it('closes the form with Escape and goes back to the button', async () => {
    open(withNeed(example()));
    press('Change the need for FCC-2');
    act(() => { fireEvent.keyDown(screen.getByLabelText(NOMINAL), { key: 'Escape' }); });
    await later();
    expect(screen.queryByRole('form')).toBeNull();
    expect(document.activeElement).toBe(button('Change the need for FCC-2'));
  });

  it('shows what is refused at the field, and keeps what was typed', async () => {
    open(withNeed(example()));
    const before = store.project;
    press('Change the need for FCC-2');
    type(MINIMUM, '3');
    press('Change the need');
    await later();
    const field = screen.getByLabelText<HTMLInputElement>(MINIMUM);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(field.getAttribute('aria-describedby')!)!.textContent).toContain('Enter 2 or less.');
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('3');
    type(NOMINAL, '1.5');
    press('Change the need');
    expect(screen.getByLabelText(NOMINAL).getAttribute('aria-invalid')).toBe('true');
    expect(store.project).toBe(before);
  });
});

describe('every loss, and what is unknown', () => {
  it('opens the list below the line', () => {
    open(withNeed(example()));
    expect(screen.queryByRole('list', { name: 'Every loss that is judged' })).toBeNull();
    press('Every loss for FCC-2');
    const losses = within(screen.getByRole('list', { name: 'Every loss that is judged' })).getAllByRole('listitem');
    expect(losses.some((x) => x.textContent!.includes('1 of 2 sources left after the loss of ADC-L') && x.textContent!.includes('Lost: ADC-L.'))).toBe(true);
  });

  it('settles a source that may only pass the signal on, with a reason that is shown after it', () => {
    // ADC-C also receives what ADC-L sends, at a second port on CAN-A.
    const p = example();
    const devices = p.devices.map((d) => (d.id === 'ADC-C' ? { ...d, ports: [...d.ports, { id: 'P9', name: 'CAN2', bus: 'CAN-A' }] } : d));
    open(withNeed({ ...p, devices, roles: { ...p.roles, 'ICD-MSG-0201': { ...p.roles['ICD-MSG-0201'], 'ADC-C': 'S' } } }));
    const c = () => store.project.sourceNeeds![0];
    press('Every loss for FCC-2');
    expect(screen.getByRole('list', { name: 'Why it is unknown' }).textContent).toContain('ADC-C receives [Calibrated Airspeed] from ADC-L as well, so it may only pass it on.');
    press('ADC-C makes the value itself');
    press('Enter the reason');
    expect(screen.getByRole('alert').textContent).toBe('Give a reason for each LRU that makes the value itself.');
    type('Why ADC-C makes the value itself', 'It has its own probe.');
    press('Enter the reason');
    expect(c().own).toHaveLength(1);
    expect(region().textContent).toContain('ADC-C makes the value itself, as a person states: It has its own probe.');
    expect(screen.queryByRole('list', { name: 'Why it is unknown' })).toBeNull();
    press('Take back the reason for ADC-C, FCC-2');
    expect(c().own).toBeUndefined();
    act(() => store.undo());
    expect(c().own).toHaveLength(1);
  });
});

describe('the page of an LRU', () => {
  it('has a line for each signal with a need, under Receives', async () => {
    const p = withNeed(example());
    open(p, onLru(p, 'FCC-2'));
    const own = region('Independent sources for FCC-2');
    expect(within(screen.getByRole('region', { name: 'Receives' })).getByRole('group', { name: 'Independent sources for FCC-2' })).toBe(own);
    expect(own.textContent).toContain('[Calibrated Airspeed]'.slice(1, -1));
    expect(own.textContent).toContain('Not met');
    press('Add a need for sources');
    type('Signal that it receives', 'ICD-SIG-0612');
    type(NOMINAL, '2');
    type(MINIMUM, '1');
    press('Add the need');
    await later();
    expect(store.project.sourceNeeds).toHaveLength(2);
    press('Remove the need for [Baro Altitude]');
    expect(store.project.sourceNeeds).toHaveLength(1);
  });
});

// The list of every drop-down box is drawn by the App around the Shell.
it.each(['baro', '[Baro', 'ICD-SIG-0612'])('finds a signal to choose by typing "%s", and adds the need by keyboard', async (typed) => {
  const p = example();
  window.location.hash = onLru(p, 'FCC-2');
  render(<ProjectProvider initial={p}><Grab /><Shell /><TypeToChoose /></ProjectProvider>);
  press('Add a need for sources');
  const box = screen.getByLabelText<HTMLSelectElement>('Signal that it receives');
  expect(document.activeElement).toBe(box);
  for (const key of [...typed, 'Enter']) act(() => { fireEvent.keyDown(box, { key }); });
  expect(box.value).toBe('ICD-SIG-0612');
  expect(document.activeElement).toBe(box);
  type(NOMINAL, '2');
  type(MINIMUM, '1');
  act(() => { fireEvent.submit(screen.getByRole('form', { name: /Need for sources/ })); });
  expect(store.project.sourceNeeds!.map((n) => n.signalId)).toEqual(['ICD-SIG-0612']);
});

it('keeps the line of an LRU that is renamed', () => {
  open(withNeed(example()));
  press('Every loss for FCC-2');
  act(() => { store.update((p) => rename(p, 'devices', 'FCC-2', 'FCC-LEFT')); });
  expect(button('Change the need for FCC-LEFT')).toBeTruthy();
  expect(button('Every loss for FCC-LEFT').getAttribute('aria-expanded')).toBe('true');
});

it('offers no control to a read-only project', async () => {
  const p = withNeed(example());
  window.location.hash = `#/signals/${SIG}`;
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: () => {} }));
  vi.resetModules();
  const fresh = await import('../src/webview/model/store');
  const app = await import('../src/webview/App');
  render(<fresh.ProjectProvider><app.Shell /></fresh.ProjectProvider>);
  act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'project', reason: 'load', session: 1, revision: 'r1', project: p, folder: '/work/icd', name: 'icd', kind: 'folder', user: 'Ann', readOnly: 'You can read this project.' } })); });
  for (const name of ['Change the need for FCC-2', 'Remove the need for FCC-2', 'Add a need for FCC-3']) expect(button(name).matches(':disabled')).toBe(true);
  expect(button('Every loss for FCC-2').matches(':disabled')).toBe(false);
  vi.unstubAllGlobals();
});

it('shows the panel Sources for a signal that two LRUs send without a shared description', () => {
  const p = sampleProject();
  const signal = p.messages[0].signalIds[0];
  const two: Project = {
    ...p,
    messages: [...p.messages, { id: 'ICD-MSG-9001', name: 'Backup', subsystemId: p.messages[0].subsystemId, signalIds: [signal], requirements: [] }],
    roles: { ...p.roles, 'ICD-MSG-9001': { EICAS: 'P', 'FCC-A': 'S' } },
  };
  open(two, `#/signals/${signal}`);
  expect(screen.queryByRole('heading', { name: 'Sources' })).toBeNull();
  press('Add a need for sources');
  type('LRU that receives it', 'FCC-A');
  type(NOMINAL, '2');
  type(MINIMUM, '1');
  press('Add the need');
  expect(screen.getByRole('heading', { name: 'Sources' })).toBeTruthy();
});
