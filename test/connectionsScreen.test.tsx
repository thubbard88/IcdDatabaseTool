import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { portsProject } from './portsProject';

let now: Project;
function Spy() {
  now = useProject().project;
  return null;
}
const open = (hash: string) => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  window.location.hash = hash;
  render(<ProjectProvider initial={portsProject(sampleProject())}><Spy /><Shell /></ProjectProvider>);
};
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const set = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const lines = () => screen.getByRole('list', { name: 'Whether the ports agree' }).textContent;
const WHY = 'B IN is ARINC 429, but CAN-A is CAN.';

describe('a port that does not fit', () => {
  it('is refused on a bus with the reason, shown before Attach is pressed', () => {
    open('#/buses/CAN-A');
    press('Attach LRU');
    set('LRU', 'B');
    set('Port on the LRU', 'IN');
    expect(lines()).toContain(WHY);
    press('Attach');
    expect(screen.getByRole('alert').textContent).toContain(`Not added. ${WHY}`);
    expect(now.devices.find((d) => d.id === 'B')!.ports).toEqual([]);
  });

  it('is refused in Add connection too', () => {
    open('#/buses');
    press('Add connection');
    set('From LRU', 'B');
    set('From port', 'IN');
    set('Connect to', 'CAN-A');
    expect(lines()).toContain(WHY);
    fireEvent.click(screen.getAllByRole('button', { name: 'Add connection' })[0]);
    expect(screen.getByRole('alert').textContent).toContain(WHY);
    expect(now.devices.find((d) => d.id === 'B')!.ports).toEqual([]);
  });

  it('can be joined to one that fits', () => {
    open('#/buses');
    press('Add connection');
    set('From LRU', 'A');
    set('From port', 'OUT');
    set('To LRU', 'B');
    set('To port', 'IN');
    fireEvent.click(screen.getAllByRole('button', { name: 'Add connection' })[0]);
    const bus = now.buses.at(-1)!;
    expect(bus.protocol).toBe('ARINC 429');
    expect(now.devices.find((d) => d.id === 'B')!.ports).toEqual([{ name: 'IN', bus: bus.name, portId: 'IN' }]);
    expect(within(screen.getByRole('group', { name: 'Buses' })).getByRole('button', { name: new RegExp(`^${bus.name}`) }).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Connections', () => {
  it('names the ports on no bus', () => {
    open('#/buses');
    expect(screen.getByRole('row', { name: /^Unconnected/ }).textContent).toContain('A OUT');
  });

  it.each([
    ['#/buses', 'Buses', 'CAN-A · settings'],
    ['#/buses/A429-TX3', 'Buses', 'A429-TX3 · settings'],
    ['#/connectors', 'Connectors and pins', 'Connectors on '],
    ['#/connectors/FCC-B', 'Connectors and pins', 'Connectors on FCC-B'],
  ])('opens the address %s of before at the part %s', (hash, part, heading) => {
    open(hash);
    expect(screen.getByRole('heading', { level: 1, name: 'Connections' })).toBeTruthy();
    expect(within(screen.getByRole('navigation', { name: 'Parts of Connections' })).getByRole('link', { current: 'page' }).textContent).toBe(part);
    expect(screen.getByRole('heading', { name: new RegExp(`^${heading}`) })).toBeTruthy();
  });

  it('goes to the pins of a port from its row', () => {
    open('#/buses');
    fireEvent.click(screen.getByRole('button', { name: 'Add connection' }));
    set('From LRU', 'A');
    set('From port', 'OUT');
    set('Connect to', 'A429-TX3');
    expect(lines()).toContain('already has a transmitter');
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Parts of Connections' })).getByRole('link', { name: 'Connectors and pins' }));
    // What was typed is asked about before it is lost.
    fireEvent.click(screen.getByRole('button', { name: 'Discard the edits' }));
    expect(window.location.hash).toBe('#/connectors');
  });
});
