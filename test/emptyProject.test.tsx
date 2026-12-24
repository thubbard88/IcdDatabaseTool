import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { SCREENS } from '../src/webview/lib/router';
import { addBus } from '../src/webview/lib/busEdit';
import { coverage } from '../src/webview/lib/coverage';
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
    expect(start()!.querySelector('h2')!.textContent).toMatch(id === 'philosophy' || id === 'health' ? /^This project is empty$/ : /yet$|^No devices to give connectors to$/);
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

  it('offers no connector for a device that does not exist', () => {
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

  it('sends people to Devices to make a device', () => {
    const { unmount } = open('#/devices', emptyProject());
    expect(start()!.textContent).toContain('Press Add LRU');
    expect(screen.getByRole('button', { name: 'Quick add: basics only' })).toBeTruthy();
    unmount();
    for (const id of ['discretes', 'connectors', 'topology', 'routing', 'software']) {
      const { unmount: close } = open(`#/${id}`, emptyProject());
      expect(within(start()!).getByRole('link', { name: 'Devices' }).getAttribute('href')).toBe('#/devices');
      close();
    }
  });

  it('says where messages are made, on Messages and on Routing', () => {
    const { unmount } = open('#/messages', emptyProject());
    expect(start()!.textContent).toMatch(/Create one here with Add message/);
    expect(screen.getByRole('button', { name: 'Quick add: basics only' })).toBeTruthy();
    unmount();
    open('#/routing', emptyProject());
    expect(within(start()!).getByRole('link', { name: 'Messages' })).toBeTruthy();
    // With a device there, only the messages are missing.
    act(() => store.update((p) => ({ ...p, devices: sampleProject().devices })));
    expect(start()!.textContent).toMatch(/Create messages on Messages\.$/);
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

describe('a project without a device named FCC-A', () => {
  it('opens Software on the first device, with its real coverage, and Devices on all of them', () => {
    const p = renamed();
    const first = p.devices[0].id;
    const { mapped, total } = coverage(p, first);
    expect(total).toBeGreaterThan(0);
    const { unmount } = open('#/software', p);
    expect(screen.getByRole('button', { name: first, pressed: true })).toBeTruthy();
    expect(screen.getByTestId('coverage-total').textContent).toBe(`${mapped} of ${total}`);
    unmount();
    open('#/devices', p);
    const table = within(screen.getByRole('table', { name: 'Devices' }));
    expect(p.devices.every((d) => table.getByRole('link', { name: d.id }))).toBe(true);
    expect(table.getByRole('row', { name: new RegExp(`^${first} `) }).textContent).toContain(`${mapped} of ${total}`);
  });

  it('shows software mapping for each device that uses the message, and only those', () => {
    const p = renamed();
    open('#/messages/ICD-MSG-0142', p);
    const shown = screen.getAllByRole('group', { name: /^Software mapping of / }).map((g) => g.getAttribute('aria-label')!.replace('Software mapping of ', ''));
    expect(shown).toEqual(p.devices.filter((d) => p.roles['ICD-MSG-0142'][d.id]).map((d) => d.id));
    expect(shown).toContain('NAV-1');
    expect(screen.getByRole('group', { name: 'Software mapping of NAV-1' }).textContent).toContain('adc_in.cas_kt');
  });

  it('says when the device a link names is not there, and offers the others', () => {
    open('#/software/FCC-A', renamed());
    expect(screen.getByText('FCC-A is not a device in this project. Choose one below.')).toBeTruthy();
    expect(screen.queryByTestId('coverage-total')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'NAV-1' }));
    expect(screen.getByTestId('coverage-total').textContent).toBe('5 of 16');
  });
});

it('lists no connector parts the model has no field for', () => {
  open('#/connectors', sampleProject());
  expect(screen.getByRole('heading', { name: 'J1 hardware' })).toBeTruthy();
  for (const label of ['Connector', 'Mating part', 'Backshell']) expect(screen.queryByText(label, { selector: 'dt' })).toBeNull();
});
