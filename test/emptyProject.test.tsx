import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { navigate, SCREENS } from '../src/webview/lib/router';
import { addBus } from '../src/webview/lib/busEdit';
import { currentDraft, editDraft, endDraft, signalGuide } from '../src/webview/lib/addSignalSession';
import { ADD_BUS } from '../src/webview/lib/addBusSession';
import { pathRows } from '../src/webview/lib/bindings/rows';
import { coverage } from '../src/webview/lib/coverage';
import { STEPS } from '../src/webview/lib/steps';
import { emptyProject } from '../src/webview/model/empty';
import { exampleProject, sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

let store: ReturnType<typeof useProject>;
function Spy() {
  store = useProject();
  return null;
}
const open = (hash: string, project: Project) => {
  window.location.hash = hash;
  return render(<ProjectProvider initial={project}><Spy /><Shell /></ProjectProvider>);
};
const LOAD = { name: 'Load the example project' };
const start = () => document.querySelector<HTMLElement>('.start-here');

describe('an empty project', () => {
  it.each(SCREENS)('shows $label without an error, what to create first and the example', ({ id }) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { container } = open(`#/${id}`, emptyProject());
    // Philosophy explains the layers and Health counts nothing. Neither lacks a record of its own, so each only says where things stand.
    expect(start()!.querySelector('h2')!.textContent).toMatch(id === 'philosophy' || id === 'health' ? /^This project is empty$/ : /yet$|^No LRUs to give connectors to$/);
    expect(within(start()!).getByRole('button', LOAD)).toBeTruthy();
    expect(container.textContent).not.toMatch(/undefined|NaN|FCC-A|ICD-SIG-0611/);
    expect(errors.mock.calls).toEqual([]);
    errors.mockRestore();
  });

  it('makes a latency report panel without an error', () => {
    open('#/timing', emptyProject());
    fireEvent.click(screen.getByRole('button', { name: 'Generate latency report' }));
    expect(screen.getByRole('group', { name: 'Latency report' })).toBeTruthy();
  });

  it('offers no connector for an LRU that does not exist', () => {
    open('#/connectors', emptyProject());
    expect(screen.queryByRole('button', { name: 'Add connector' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Connector library' })).toBeTruthy();
  });

  it('loads the example as one edit that Undo takes back', () => {
    open('#/signals', emptyProject());
    fireEvent.click(screen.getByRole('button', LOAD));
    expect(store.project).toEqual(exampleProject());
    expect([store.dirty, store.edits, store.saved.signals.length]).toEqual([true, 1, 0]);
    expect(start()).toBeNull();
    expect(document.activeElement?.tagName).toBe('H1');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(store.project).toEqual(emptyProject());
    expect(store.dirty).toBe(false);
    expect(screen.getByRole('button', LOAD)).toBeTruthy();
  });

  it('sends people to LRUs to make an LRU', () => {
    const { unmount } = open('#/devices', emptyProject());
    expect(start()!.textContent).toContain('Press Add LRU');
    expect(screen.getByRole('button', { name: 'Quick add: basics only' })).toBeTruthy();
    unmount();
    for (const id of ['discretes', 'connectors', 'topology', 'routing', 'software']) {
      const { unmount: close } = open(`#/${id}`, emptyProject());
      expect(within(start()!).getByRole('link', { name: 'Installed LRUs' }).getAttribute('href')).toBe('#/devices');
      close();
    }
  });

  it('says where messages are made, on Messages and on Routing', () => {
    const { unmount } = open('#/messages', emptyProject());
    expect(start()!.textContent).toMatch(/create one here with Add message/);
    expect(screen.getByRole('button', { name: 'Quick add: basics only' })).toBeTruthy();
    unmount();
    open('#/routing', emptyProject());
    expect(within(start()!).getByRole('link', { name: 'Describe an LRU' })).toBeTruthy();
    // With a device there, only the messages are missing.
    act(() => store.update((p) => ({ ...p, devices: sampleProject().devices })));
    expect(start()!.textContent).toMatch(/Messages are entered with the LRU that sends them: Describe an LRU\.$/);
  });

  it('offers to describe an LRU first, and names the four steps', () => {
    open('#/philosophy', emptyProject());
    expect(within(start()!).getAllByRole('button').slice(0, 3).map((b) => b.textContent)).toEqual(['Describe an LRU', 'Use an existing description', 'Start with a signal']);
    expect(within(within(start()!).getByRole('list', { name: 'The four steps' })).getAllByRole('listitem').map((x) => x.textContent)).toEqual(Object.values(STEPS));
  });

  it.each([['Describe an LRU', 'Start with the part and its ports'], ['Use an existing description', 'Import package']])('%s leads to Descriptions with "%s" open, and edits nothing', (action, way) => {
    open('#/philosophy', emptyProject());
    fireEvent.click(within(start()!).getByRole('button', { name: action }));
    expect(screen.getByRole('button', { name: way }).getAttribute('aria-expanded')).toBe('true');
    expect(start()).toBeNull();
    expect([store.dirty, store.edits]).toEqual([false, 0]);
  });

  it('begins with a signal from the first page, and keeps out of the way of the steps and of the draft', () => {
    open('#/philosophy', emptyProject());
    fireEvent.click(within(start()!).getByRole('button', { name: 'Start with a signal' }));
    expect(window.location.hash).toBe('#/signals/add-signal');
    expect(screen.getByRole('heading', { level: 1, name: 'Define the signal' })).toBeTruthy();
    expect(start()).toBeNull();
    // Another screen, while the draft is kept: the bar leads back to it.
    act(() => editDraft((d) => ({ ...d, signal: { ...d.signal, name: 'Airspeed' } })));
    act(() => navigate('buses'));
    expect(start()).toBeNull();
    expect(screen.getByRole('button', { name: 'Back to the draft' })).toBeTruthy();
    act(endDraft);
    expect(start()).not.toBeNull();
    expect(currentDraft()).toBeUndefined();
  });

  it('is not above any other guided steps either, also when only one kind of record is missing', () => {
    open(`#/buses/${ADD_BUS}`, { ...emptyProject(), devices: sampleProject().devices });
    expect(start()).toBeNull();
  });

  it('can be folded away, and stays so on every screen', () => {
    open('#/devices', emptyProject());
    fireEvent.click(screen.getByRole('button', { name: 'Hide the ways to start' }));
    act(() => navigate('buses'));
    expect(screen.queryByRole('button', LOAD)).toBeNull();
    expect(start()!.textContent).toContain('No buses yet');
    fireEvent.click(screen.getByRole('button', { name: 'Ways to start' }));
    expect(screen.getByRole('button', LOAD)).toBeTruthy();
  });

  it('has the name of an LRU open where there is none to choose, and leaves it open for the next', () => {
    open('#/signals/add-signal', emptyProject());
    act(() => signalGuide.go(2));
    fireEvent.click(screen.getByRole('button', { name: 'Create a message' }));
    const name = screen.getByLabelText('Short name of the LRU');
    const box = name.closest('details')!;
    expect(box.open).toBe(true);
    fireEvent.change(name, { target: { value: 'ADC-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add as publisher' }));
    expect((screen.getByLabelText('Publisher') as HTMLSelectElement).value).toBe('ADC-1');
    expect(box.open).toBe(true);
    act(endDraft);
  });

  it('withdraws the example with the first record, and keeps saying what is missing', () => {
    open('#/messages', emptyProject());
    act(() => store.update((p) => addBus(p, 'CAN-1', 'CAN')));
    expect(screen.queryByRole('button', LOAD)).toBeNull();
    expect(screen.getByRole('heading', { name: 'No messages yet' })).toBeTruthy();
  });
});

it.each(SCREENS)('shows no first steps on $label of a filled project', ({ id }) => {
  open(`#/${id}`, sampleProject());
  expect(start()).toBeNull();
});

/** The sample with its FCC-A called NAV-1 everywhere. */
const renamed = (): Project => JSON.parse(JSON.stringify(sampleProject()).replaceAll('FCC-A', 'NAV-1'));

/** As the column of flight software says it. */
const unbound = () => document.querySelector('[data-head="fsw"] .bd-count')!.textContent;

describe('a project without an LRU named FCC-A', () => {
  it('opens Signal bindings on the first LRU, with its real coverage, and LRUs on all of them', () => {
    const p = renamed();
    const first = p.devices[0].id;
    const { mapped, total } = coverage(p, first);
    expect(total).toBeGreaterThan(0);
    const { unmount } = open('#/software', p);
    expect(screen.getByRole('button', { name: first, pressed: true })).toBeTruthy();
    // Of each path one, as each has a name of its own.
    const without = pathRows(p, first).filter((r) => r.path && !r.mapping?.variable).length;
    expect(without).toBeGreaterThanOrEqual(total - mapped);
    expect(unbound()).toBe(`${without} unbound`);
    unmount();
    open('#/devices', p);
    const table = within(screen.getByRole('table', { name: 'LRUs' }));
    expect(p.devices.every((d) => table.getByRole('link', { name: d.id }))).toBe(true);
    expect(table.getByRole('row', { name: new RegExp(`^${first} `) }).textContent).toContain(`${mapped} of ${total}`);
  });

  it('shows software mapping for each LRU that uses the message, and only those', () => {
    const p = renamed();
    open('#/messages/ICD-MSG-0142', p);
    const shown = screen.getAllByRole('group', { name: /^Software mapping of / }).map((g) => g.getAttribute('aria-label')!.replace('Software mapping of ', ''));
    expect(shown).toEqual(p.devices.filter((d) => p.roles['ICD-MSG-0142'][d.id]).map((d) => d.id));
    expect(shown).toContain('NAV-1');
    expect(screen.getByRole('group', { name: 'Software mapping of NAV-1' }).textContent).toContain('adc_in.cas_kt');
  });

  it('says when the LRU a link names is not there, and offers the others', () => {
    open('#/software/FCC-A', renamed());
    expect(screen.getByText('FCC-A is not an LRU in this project. Choose one below.')).toBeTruthy();
    expect(screen.queryByRole('grid')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'NAV-1' }));
    expect(unbound()).toBe('11 unbound');
  });
});

it('lists no connector parts the model has no field for', () => {
  open('#/connectors', sampleProject());
  expect(screen.getByRole('heading', { name: 'J1 hardware' })).toBeTruthy();
  for (const label of ['Connector', 'Mating part', 'Backshell']) expect(screen.queryByText(label, { selector: 'dt' })).toBeNull();
});
