import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { installType, saveType } from '../src/core/interfaces';
import { consequences, setRole, setRoles } from '../src/core/roleEdit';
import { navigate } from '../src/webview/lib/router';
import type { Target } from '../src/core/places';
import { publishersOf, roleOf } from '../src/core/routing';
import { passesFilter } from '../src/webview/lib/routingMatrix';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';
import { manyDevices } from './largeProject';

const AIR = 'ICD-MSG-0142';
const p = sampleProject();
const big = manyDevices();
let store: ReturnType<typeof useProject>;
const Peek = () => { store = useProject(); return null; };
const open = (q: Project = p, param?: string, target?: Target) => {
  act(() => navigate('routing', param, target));
  return render(<ProjectProvider initial={q}><Peek /><Shell /></ProjectProvider>);
};
const grid = () => screen.getByRole('grid');
const inGrid = (name: string | RegExp) => within(grid()).getByRole('button', { name });
const press = (name: string | RegExp, more = {}) => fireEvent.click(screen.getByRole('button', { name }), more);
const key = (k: string, more = {}) => fireEvent.keyDown(document.activeElement!, { key: k, ...more });
const focused = () => document.activeElement!.getAttribute('aria-label') ?? document.activeElement!.textContent;
const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const inspected = () => document.querySelector('#route-inspector')?.textContent;
const bar = (name: string) => within(screen.getByRole('group', { name }));
const role = (device: string, id = AIR) => roleOf(store.project, id, device);

beforeEach(() => { window.scrollTo = () => {}; });
afterEach(cleanup);

describe('one role', () => {
  it('is set and taken away without touching anything else', () => {
    const cell = { messageId: AIR, device: 'DCU' };
    const next = setRole(p, cell, 'S');
    expect({ ...next, roles: p.roles }).toEqual(p);
    expect(roleOf(next, AIR, 'DCU')).toBe('S');
    expect(setRole(next, cell, 'S')).toBe(next);
    expect(setRole(next, cell, '').roles).toEqual(p.roles);
    expect(setRole(p, { messageId: AIR, device: 'NOBODY' }, 'S')).toBe(p);
  });
  it('says what is lost with the only publisher', () => {
    const lines = consequences(p, { messageId: AIR, device: 'ADC-1' }, '').join(' ');
    expect(lines).toContain('ADC-1 no longer publishes AirData_Status on CAN-A and A429-TX3.');
    expect(lines).toContain('It is the only publisher. AirData_Status then has none, and FCC-A, FCC-B and EICAS receive nothing.');
  });
  it('asks nothing when nothing is lost', () => {
    expect(consequences(p, { messageId: AIR, device: 'DCU' }, 'S')).toEqual([]);
    expect(consequences(p, { messageId: AIR, device: 'FCC-A' }, '')).toEqual(['FCC-A no longer receives AirData_Status, which reaches it on CAN-A.']);
  });
});

describe('many roles', () => {
  const cells = (devices: string[], id = AIR) => devices.map((device) => ({ messageId: id, device }));
  it('are counted, and refused where a message would lose its publisher or get a second', () => {
    const none = setRoles(p, cells(['ADC-1', 'FCC-A', 'DCU']), '');
    expect(none).toMatchObject({ changed: 1, same: 1, refused: 1 });
    expect(none.rows.map((r) => r.why)).toEqual(['It is the only publisher of this message. Change it by itself.', undefined, 'It has this role already.']);
    expect(setRoles(p, cells(['DCU']), 'P').rows[0].why).toContain('ADC-1 publishes this message already.');
    const free = { ...p, roles: { ...p.roles, [AIR]: {} } };
    const two = setRoles(free, cells(['DCU', 'ADC-1']), 'P');
    expect(two.project).toBe(free);
    expect(two.rows.map((r) => r.why)).toEqual(Array(2).fill('2 LRUs would publish this message. Select one.'));
  });
  it('reduce several publishers, but not to none', () => {
    const two = setRole(p, { messageId: AIR, device: 'DCU' }, 'P');
    expect(setRoles(two, cells(['DCU']), '').changed).toBe(1);
    expect(setRoles(two, cells(['DCU', 'ADC-1']), 'S')).toMatchObject({ changed: 0, refused: 2 });
  });
  it('make no receiver where nothing carries the message to the LRU', () => {
    const change = setRoles(p, cells(['SPT-L']), 'S');
    expect([change.changed, change.pending, change.refused]).toEqual([0, 0, 1]);
    expect(change.rows[0].why).toContain('SPT-L is not connected to');
  });
});

describe('View', () => {
  it('only selects, with a click, Enter and the arrow keys', () => {
    open();
    expect(screen.getByRole('button', { name: 'View' }).getAttribute('aria-pressed')).toBe('true');
    expect(grid().getAttribute('aria-readonly')).toBe('true');
    const cell = inGrid(/^ADC-1 publishes AirData_Status/);
    act(() => cell.focus());
    fireEvent.click(cell);
    expect(inspected()).toBe('AirData_Status at ADC-1');
    key('ArrowRight');
    expect(inspected()).toBe('AirData_Status at FCC-A');
    expect(focused()).toMatch(/^FCC-A receives AirData_Status/);
    fireEvent.click(document.activeElement!, { shiftKey: true });
    key('ArrowDown', { shiftKey: true });
    key(' ', { ctrlKey: true });
    const td = document.activeElement!.closest('td')!;
    expect(td.getAttribute('aria-selected')).toBe('true');
    expect(td.parentElement!.className).toBe('selected');
    expect(within(grid()).getByRole('columnheader', { name: 'FCC-A' }).className).toBe('lit');
    expect(screen.queryByRole('group', { name: /^Role of/ })).toBeNull();
    expect(store.dirty).toBe(false);
  });
});

describe('Edit', () => {
  /** AirData_Status with no publisher: a publisher is what the matrix sets (issue 307). */
  const unsent = { ...p, roles: { ...p.roles, [AIR]: {} } };
  it('sets nothing until a role is chosen, and Escape goes back to the cell', () => {
    open(unsent);
    press('Edit');
    fireEvent.click(inGrid('DCU no role AirData_Status'));
    expect(focused()).toBe('None');
    key('ArrowDown'); key('ArrowDown');
    expect(focused()).toBe('Receive');
    key('Escape');
    expect(focused()).toBe('DCU no role AirData_Status');
    expect(store.dirty).toBe(false);
    fireEvent.click(inGrid('DCU no role AirData_Status'));
    press('Publish');
    expect(role('DCU')).toBe('P');
    expect(focused()).toMatch(/^DCU publishes AirData_Status/);
    expect(store.edits).toBe(1);
  });

  it('makes a receiver where the guard permits it, and else says why', () => {
    open();
    press('Edit');
    fireEvent.click(inGrid(/^SPT-L no role AirData_Status/));
    press('Receive');
    expect(screen.getByRole('group', { name: 'The role was not set' }).textContent).toContain('SPT-L cannot be a receiver of AirData_Status. SPT-L is not connected to');
    expect(store.dirty).toBe(false);
  });

  it('asks before the only publisher goes, and cancels with Escape', () => {
    open();
    press('Edit');
    fireEvent.click(inGrid(/^ADC-1 publishes AirData_Status/));
    press('None');
    expect(bar('Confirm the role').getByText(/It is the only publisher/)).toBeTruthy();
    expect(focused()).toBe('Remove the role of ADC-1 in AirData_Status?');
    key('Escape');
    expect(screen.queryByRole('group', { name: 'Confirm the role' })).toBeNull();
    expect(focused()).toMatch(/^ADC-1 publishes AirData_Status/);
    expect(store.dirty).toBe(false);
  });

  it('refuses a second publisher, offers a message of its own, and undo takes that back', () => {
    open();
    press('Edit');
    fireEvent.click(inGrid('DCU no role AirData_Status'));
    press('Publish');
    expect(store.dirty).toBe(false);
    press('Add AirData_Status from DCU');
    expect([role('ADC-1'), role('DCU')]).toEqual(['P', '']);
    const own = store.project.messages.at(-1)!;
    expect([own.name, publishersOf(store.project, own), store.edits]).toEqual(['AirData_Status', ['DCU'], 1]);
    expect(inspected()).toBe('DCU.AirData_Status at DCU');
    act(() => store.undo());
    expect(store.dirty).toBe(false);
  });

  it('shows the publishers of an old message that has several, and leads to each of them', () => {
    open({ ...p, roles: { ...p.roles, [AIR]: { ...p.roles[AIR], DCU: 'P' } } });
    press('Edit');
    fireEvent.click(inGrid(/^FCC-A receives AirData_Status/));
    press('Publish');
    const b = bar('Several publishers');
    expect(b.getByText(/^ADC-1 and DCU publish it/)).toBeTruthy();
    expect(store.dirty).toBe(false);
    fireEvent.click(b.getByRole('link', { name: 'go to DCU' }));
    expect(inspected()).toBe('AirData_Status at DCU');
    const side = within(screen.getByRole('region', { name: 'AirData_Status at DCU' }));
    expect(side.getByText(/^It needs exactly one publisher/)).toBeTruthy();
    fireEvent.click(inGrid(/^DCU publishes AirData_Status/));
    press('None');
    press('Remove the role');
    expect(publishersOf(store.project, store.project.messages.find((m) => m.id === AIR)!)).toEqual(['ADC-1']);
    expect(side.queryByText(/^It needs exactly one publisher/)).toBeNull();
    act(() => store.undo());
    expect(role('DCU')).toBe('P');
  });

  it('ends with the switch, and is off again after a visit elsewhere', () => {
    open();
    press('Edit');
    fireEvent.click(inGrid('DCU no role AirData_Status'));
    press('View');
    expect(screen.queryByRole('group', { name: /^Role of/ })).toBeNull();
    press('Edit');
    act(() => navigate('topology'));
    act(() => navigate('routing'));
    expect(screen.getByRole('button', { name: 'View' }).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('a narrow window', () => {
  afterEach(() => vi.restoreAllMocks());
  it('leaves the matrix the width: the properties are closed and the filters fold (#370)', () => {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1100);
    open();
    fireEvent.click(inGrid(/^ADC-1 publishes AirData_Status/));
    expect(screen.queryByRole('region', { name: 'AirData_Status at ADC-1' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Properties' })).toBeTruthy();
    expect(screen.getByText('Filters').closest('details')!.open).toBe(false);
  });
});

describe('several cells', () => {
  const select = () => {
    open();
    press('Edit');
    fireEvent.click(inGrid(/^ADC-1 publishes AirData_Status/));
    fireEvent.click(inGrid('DCU no role AirData_Status'), { shiftKey: true });
  };
  it('are previewed one by one, receivers included', () => {
    select();
    const between = p.devices.findIndex((d) => d.id === 'DCU') + 1;
    const b = bar('Change several roles');
    expect(b.getByText(`${between} cells selected`)).toBeTruthy();
    expect(b.queryByRole('table')).toBeNull();
    fireEvent.click(b.getByRole('button', { name: 'Receive' }));
    expect(b.getAllByRole('row')).toHaveLength(between + 1);
    expect(b.getByText(/^\d+ cells? changes?.* refused$/)).toBeTruthy();
    expect(store.dirty).toBe(false);
  });

  it('offer no Publish for cells of one message, which has one publisher', () => {
    select();
    expect(bar('Change several roles').queryByRole('button', { name: 'Publish' })).toBeNull();
  });

  it('change publishers as one step', () => {
    open({ ...p, roles: { ...p.roles, [AIR]: {}, 'ICD-MSG-0170': {} } });
    press('Edit');
    fireEvent.click(inGrid('DCU no role AirData_Status'));
    fireEvent.click(inGrid('DCU no role Crew_Alerts'), { ctrlKey: true });
    const b = bar('Change several roles');
    fireEvent.click(b.getByRole('button', { name: 'Publish' }));
    fireEvent.click(b.getByRole('button', { name: 'Set 2 cells to Publish' }));
    expect([role('DCU'), role('DCU', 'ICD-MSG-0170')]).toEqual(['P', 'P']);
    expect(store.edits).toBe(1);
    expect(screen.getByText(/^Set 2 cells to Publish\./)).toBeTruthy();
    act(() => store.undo());
    expect(store.dirty).toBe(false);
    expect(screen.queryByText(/^Set 2 cells to Publish\./)).toBeNull();
  });

  it('that a filter hides stay selected, are said to be hidden, and are left out unless asked for', () => {
    select();
    choose('LRU', 'DCU');
    const b = bar('Change several roles');
    fireEvent.click(b.getByRole('button', { name: 'None' }));
    expect(b.getAllByRole('row')).toHaveLength(2);
    const box = b.getByRole('checkbox');
    expect(box.parentElement!.textContent).toContain('The filters hide 4 of them. They are left out.');
    fireEvent.click(box);
    expect(b.getAllByRole('row')).toHaveLength(6);
    expect(b.getAllByText('(hidden)')).toHaveLength(4);
    // Another filter starts without them again.
    choose('LRU', 'FCC-A');
    expect(b.getAllByRole('row')).toHaveLength(2);
    expect((b.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  });

  it('can be picked one at a time and with the keyboard', () => {
    open();
    press('Edit');
    const cell = inGrid(/^FCC-A receives AirData_Status/);
    act(() => cell.focus());
    key('ArrowRight', { shiftKey: true });
    expect(screen.getByText('2 cells selected')).toBeTruthy();
    fireEvent.click(inGrid('DCU no role AirData_Status'), { ctrlKey: true });
    expect(screen.getByText('3 cells selected')).toBeTruthy();
    fireEvent.click(inGrid('DCU no role AirData_Status'), { metaKey: true });
    expect(screen.getByText('2 cells selected')).toBeTruthy();
    act(() => inGrid(/^FCC-A receives AirData_Status/).focus());
    key('Escape');
    expect(screen.queryByText(/cells selected/)).toBeNull();
  });

  it('are not selected at all when there are too many to look through', () => {
    open(big);
    press('Edit');
    act(() => inGrid(/^ADC-1 publishes Message_1 /).focus());
    key('End', { shiftKey: true, ctrlKey: true });
    expect(screen.getByText(/That would select 600000 cells/)).toBeTruthy();
    expect(screen.queryByText(/cells selected/)).toBeNull();
  });
});

describe('the selected cell', () => {
  it.each<[string, Project]>([['a small', p], ['a large', big]])('stays selected in %s project when the matrix is turned', (_, q) => {
    const [m, d] = [q.messages[2], q.devices[4]];
    open(q);
    press(new RegExp(`^${d.id} (no role|publishes|receives) ${m.name}\\b`));
    press('LRUs as rows');
    expect(inspected()).toBe(`${m.name} at ${d.id}`);
    expect([grid().getAttribute('aria-rowcount'), grid().getAttribute('aria-colcount')]).toEqual([String(q.devices.length + 1), String(q.messages.length + 1)]);
    const td = grid().querySelector('td.here')!;
    expect([td.parentElement!.getAttribute('aria-rowindex'), td.getAttribute('aria-colindex')]).toEqual(['6', '4']);
    act(() => td.querySelector('button')!.focus());
    key('ArrowDown');
    expect(inspected()).toBe(`${m.name} at ${q.devices[5].id}`);
  });

  it('stays selected behind a filter, and can be shown again', () => {
    open();
    press(/^FCC-A receives AirData_Status/);
    choose('LRU', 'DCU');
    expect(inspected()).toBe('AirData_Status at FCC-A');
    expect(screen.getByText(/The filters hide the selected cell/)).toBeTruthy();
    press('Show it');
    expect(focused()).toMatch(/^FCC-A receives AirData_Status/);
  });

  it('is there with the filters after a visit to Topology', () => {
    open();
    press(/^FCC-A receives AirData_Status/);
    choose('Protocol', 'CAN');
    fireEvent.click(within(screen.getByRole('region', { name: 'AirData_Status at FCC-A' })).getByRole('link', { name: 'Show on Topology' }));
    fireEvent.click(screen.getByRole('link', { name: 'Roles on Routing' }));
    expect(inspected()).toBe('AirData_Status at FCC-A');
    expect((screen.getByLabelText('Protocol') as HTMLSelectElement).value).toBe('CAN');
    expect(focused()).toMatch(/^FCC-A receives AirData_Status/);
  });

  it('is not carried over to another project', () => {
    const { unmount } = open();
    press(/^FCC-A receives AirData_Status/);
    unmount();
    open();
    expect(inspected()).toBeUndefined();
  });
});

describe('filters and ports', () => {
  it('narrow by protocol and subsystem', () => {
    const none = { bus: '', protocol: '', subsystem: '' };
    const names = (f: Partial<typeof none>) => p.messages.filter((m) => passesFilter(p, m, { ...none, ...f })).map((m) => m.id);
    expect(names({})).toHaveLength(p.messages.length);
    const a429 = names({ protocol: 'ARINC 429' });
    expect(a429).toContain(AIR);
    expect(a429.length).toBeLessThan(p.messages.length);
    // Both have to hold for the same bus.
    expect(names({ protocol: 'ARINC 429', bus: 'CAN-A' })).toEqual([]);
    const { subsystemId } = p.messages[0];
    expect(names({ subsystem: subsystemId })).toEqual(p.messages.filter((m) => m.subsystemId === subsystemId).map((m) => m.id));
  });

  it('refuse an incompatible connection with a link to the port, and add no port', () => {
    const only = (id: string, port: string, direction: 'Transmit' | 'Receive') => ({ id, name: id, ports: [{ id: port, protocol: 'CAN', direction }] });
    let q = saveType(saveType(p, only('A', 'CAN1', 'Transmit')), only('B', 'CAN1', 'Transmit'));
    q = installType(installType(q, 'ADC-1', 'A'), 'FCC-A', 'B');
    open(q);
    press(/^FCC-A receives AirData_Status, pending/);
    const panel = within(screen.getByRole('region', { name: 'AirData_Status at FCC-A' }));
    expect(panel.getByText(/FCC-A CAN1 can only transmit/)).toBeTruthy();
    fireEvent.click(panel.getAllByRole('link', { name: 'Port FCC-A CAN1' })[0]);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('FCC-A');
    expect(within(screen.getByRole('table', { name: 'Ports of FCC-A' })).getByRole('rowheader', { name: /CAN1/ }).closest('tr')!.className).toBe('selected');
    expect(store.project.devices).toBe(q.devices);
  });
});
