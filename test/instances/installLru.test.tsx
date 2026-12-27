import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keptDesign } from '../../src/storage/records';
import { Shell } from '../../src/webview/App';
import { lruGuide } from '../../src/webview/lib/addLruSession';
import { removeDevice } from '../../src/webview/lib/instances/installations';
import { instanceFindings } from '../../src/webview/lib/instances/findings';
import { deviceName, messageLabel } from '../../src/webview/lib/instances/values';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { INSTALL_LRU, installGuide } from '../../src/webview/lib/installLruSession';
import { navigate } from '../../src/webview/lib/router';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/webview/model/types';
import { hardware } from '../addSignalFixture';
import { done, threeAdcs, withConfiguration } from './fixtures';
import { projectOf, renumbered } from './project';

/* Section 1 of docs/design/redundancy.md, made by hand in the app. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project, param?: string) => {
  act(() => navigate('devices', param));
  return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string, at: HTMLElement = document.body) => fireEvent.change(within(at).getByLabelText(label), { target: { value } });
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const option = (label: string | RegExp, text: string) => [...(screen.getByLabelText(label) as HTMLSelectElement).options].find((o) => o.textContent!.startsWith(text))!.value;
const acceptErrors = () => { const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box) fireEvent.click(box); };
const without = (d: InstanceDesign, ids: string[]) => ids.reduce((x, id) => done(removeDevice(x, id)), d);
/** The panel of one LRU, by its heading. */
const panel = (name: string) => screen.getByRole('heading', { level: 2, name: new RegExp(`^${name}`) }).closest('section, .panel') as HTMLElement;

const nameThree = (group = 'ADC') => {
  type('Redundancy group, optional', group);
  press('Add another LRU'); press('Add another LRU');
  ['L', 'C', 'R'].forEach((channel, i) => {
    const card = document.querySelectorAll<HTMLElement>('[data-lru]')[i];
    type('Name', `ADC-${channel}`, card); type('What it is', 'Air data computer', card);
    if (group) type(`Channel of ${group}`, channel, card);
  });
  press('Continue');
};
const wireAll = (buses: string[]) => {
  ['L', 'C', 'R'].forEach((x, i) => { const select = within(panel(`ADC-${x}`)).getByLabelText('CAN1, CAN') as HTMLSelectElement; fireEvent.change(select, { target: { value: [...select.options].find((o) => o.textContent === buses[i])!.value } }); });
  press('Continue');
};
const readBy = (adc: string, fccs: string[]) => { const box = screen.getByRole('group', { name: `Received by, AirData_Status from ${adc}` }); for (const f of fccs) fireEvent.click(within(box).getByRole('checkbox', { name: f })); };

beforeEach(() => { installGuide.end(); lruGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); installGuide.end(); lruGuide.end(); vi.restoreAllMocks(); });

describe('three air data computers, installed by hand', () => {
  it('give the data of the scenario, in one edit that Undo takes back', () => {
    const s = threeAdcs();
    const p = projectOf(without(s.d, s.adcs));
    open(p);
    press('Add LRU');
    press('Install from a description');
    expect(title()).toBe('Choose the description and name the LRUs');
    nameThree();
    wireAll(['CAN-A', 'CAN-B', 'CAN-C']);
    expect(screen.queryByText(/used twice/)).toBeNull();
    readBy('ADC-L', ['FCC-1', 'FCC-2']); readBy('ADC-C', ['FCC-2', 'FCC-3']); readBy('ADC-R', ['FCC-3', 'FCC-4']);
    press('Continue to review');
    expect(within(screen.getByRole('table', { name: 'What each sends' })).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual([
      'ADC-LAirData_StatusCAN1CAN-A0x18F from 1.250 HzFCC-1 and FCC-2', 'ADC-CAirData_StatusCAN1CAN-B0x18F from 1.250 HzFCC-2 and FCC-3', 'ADC-RAirData_StatusCAN1CAN-C0x18F from 1.250 HzFCC-3 and FCC-4',
    ]);
    expect(now.project).toBe(p);
    acceptErrors();
    press('Apply to working copy');
    expect(title()).toBe('ADC-L, ADC-C and ADC-R are in the working copy');
    expect(now.edits).toBe(1);
    const strip = (d: InstanceDesign) => {
      const { devices, definitions, interfaces, messages, subscriptions, realizations } = d;
      return renumbered({ definitions, interfaces, devices: devices.map(({ diagram: _d, code: _c, ...x }) => x), messages, realizations, subscriptions });
    };
    expect(strip(keptDesign(now.project))).toEqual(strip(s.d));
    press('Undo these LRUs');
    expect(now.project).toBe(p);
  });

  it('on one bus: says which addresses clash, and each can be given its own', () => {
    const s = threeAdcs({ shared: true });
    open(projectOf(without(s.d, s.adcs)), INSTALL_LRU);
    nameThree('');
    wireAll(['CAN-A', 'CAN-A', 'CAN-A']);
    expect(screen.getByText('Addresses are used twice on one bus')).toBeTruthy();
    expect(screen.getByText(/ADC-L would send AirData_Status with .* on CAN-A, as does ADC-C\.AirData_Status, ADC-R\.AirData_Status/)).toBeTruthy();
    press(/^Use 0x\w+ for AirData_Status from ADC-C/);
    press(/^Use 0x\w+ for AirData_Status from ADC-R/);
    expect(screen.queryByText(/used twice/)).toBeNull();
    press('Continue to review');
    acceptErrors();
    press('Apply to working copy');
    expect(keptDesign(now.project).realizations.map((r) => r.frames[0].address)).toEqual([undefined, '0x190', '0x191']);
    expect(now.project.realizations.map((r) => r.frames[0].address)).toEqual(['0x18F', '0x190', '0x191']);
  });

  it('on one bus, where the interface lets nobody set an address: says what to do, and offers no field yet', () => {
    const s = threeAdcs({ shared: true, configurable: [] });
    open(projectOf(without(s.d, s.adcs)), INSTALL_LRU);
    nameThree('');
    wireAll(['CAN-A', 'CAN-A', 'CAN-A']);
    expect(screen.getByText(/does not let an LRU set its own address\. Wire the LRUs to different buses, or let each LRU set its own here/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Use 0x/ })).toBeNull();
    press('Continue to review');
    // It can be applied knowingly, as every other error.
    expect((screen.getByRole('button', { name: 'Apply to working copy' }) as HTMLButtonElement).disabled).toBe(true);
    acceptErrors();
    press('Apply to working copy');
    expect(now.edits).toBe(1);
  });

  const ALLOW = /^Let each LRU set its own .+ for AirData_Status$/;
  it('the description can let each LRU set its own address there: a released one gets a new draft revision, in the one edit', () => {
    const s = threeAdcs({ shared: true, configurable: [] });
    const p = projectOf(without(s.d, s.adcs));
    open(p, INSTALL_LRU);
    nameThree('');
    wireAll(['CAN-A', 'CAN-A', 'CAN-A']);
    const [from] = keptDesign(p).interfaces.find((x) => x.revisions[0].outputs.length)!.revisions;
    expect(from.state).toBe('released');
    expect(screen.getByText(new RegExp(`${from.label} is released and stays as it is\\. A new draft revision`))).toBeTruthy();
    press(ALLOW);
    expect(title()).toBe('Set what each sends and reads');
    expect(now.edits).toBe(0);
    expect(document.activeElement!.textContent).toContain('lets each LRU set its own address for AirData_Status');
    // It can be taken back, and given again.
    press('Do not allow it for AirData_Status');
    expect(screen.queryByRole('button', { name: /^Use 0x/ })).toBeNull();
    press(ALLOW);
    press(/^Use 0x\w+ for AirData_Status from ADC-C/);
    press(/^Use 0x\w+ for AirData_Status from ADC-R/);
    expect(screen.queryByText(/used twice/)).toBeNull();
    press('Continue to review');
    expect(screen.getByText(/is a new draft revision: each LRU may set its own address for AirData_Status/)).toBeTruthy();
    acceptErrors();
    press('Apply to working copy');
    expect(now.edits).toBe(1);
    const d = keptDesign(now.project);
    const { revisions } = d.interfaces.find((x) => x.revisions.some((r) => r.id === from.id))!;
    expect(revisions[0]).toEqual(from);
    expect(revisions.slice(1).map((r) => [r.state, r.basedOn, r.outputs[0].configurable])).toEqual([['working', from.id, ['address']]]);
    expect(d.devices.filter((x) => x.name?.startsWith('ADC-')).map((x) => x.interfaceRevision)).toEqual(Array(3).fill(revisions[1].id));
    expect(now.project.realizations.map((r) => r.frames[0].address)).toEqual(['0x18F', '0x190', '0x191']);
    press('Undo these LRUs');
    expect(now.project).toBe(p);
  });

  it('a draft revision is changed as it is, and the LRUs that use it are named', () => {
    const s = threeAdcs({ shared: true, configurable: [], released: false });
    // One stays installed from it.
    const p = projectOf(without(s.d, s.adcs.slice(1)));
    open(p, INSTALL_LRU);
    type('Name', 'ADC-X'); type('What it is', 'Air data computer'); press('Continue');
    type('CAN1, CAN', option('CAN1, CAN', 'CAN-A')); press('Continue');
    expect(screen.getByText(/^It changes the draft revision .* ADC-L uses it too: it may then set its own, and keeps the address it has\.$/)).toBeTruthy();
    press(ALLOW);
    press(/^Use 0x\w+ for AirData_Status from ADC-X/);
    press('Continue to review');
    acceptErrors();
    press('Apply to working copy');
    expect(now.edits).toBe(1);
    const before = keptDesign(p).interfaces;
    const after = keptDesign(now.project).interfaces;
    expect(after.map((x) => x.revisions.length)).toEqual(before.map((x) => x.revisions.length));
    expect(now.project.realizations.map((r) => r.frames[0].address)).toEqual(['0x18F', '0x190']);
    press('Undo this LRU');
    expect(now.project).toBe(p);
  });
});

describe('sources of the inputs', () => {
  it('are chosen for each LRU, and one that is required and has none is said', () => {
    const s = withConfiguration();
    const p = projectOf(without(s.d, [s.adcs[2]]));
    open(p, INSTALL_LRU);
    type('Name', 'ADC-R'); type('What it is', 'Air data computer'); press('Continue');
    type('CAN1, CAN', option('CAN1, CAN', 'CAN-B')); press('Continue');
    expect(screen.getByText('Required. It is an error until it has a source')).toBeTruthy();
    const source = 'Source of Configuration';
    expect([...(screen.getByLabelText(source) as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['Not assigned', 'CFG-2.Aircraft_Configuration, on CAN-B: can be delivered', 'CFG-1.Aircraft_Configuration, on CAN-A: not on a bus of ADC-R']);
    press('Continue to review');
    expect(screen.getByText('No source is assigned')).toBeTruthy();
    press('Back');
    type(source, s.sources[1]);
    press('Continue to review');
    acceptErrors();
    press('Apply to working copy');
    const d = keptDesign(now.project);
    const mine = d.subscriptions.filter((x) => deviceName(d, x.device) === 'ADC-R');
    expect(mine.map((x) => [messageLabel(d, d.messages.find((m) => m.id === x.messageId)!), x.input])).toEqual([['CFG-2.Aircraft_Configuration', s.inputs[0]]]);
    expect(instanceFindings(d).filter((f) => f.level === 'Error')).toEqual([]);
  });
});

describe('the draft', () => {
  it('refuses two LRUs of one name, and one that is there', () => {
    const s = threeAdcs();
    open(projectOf(s.d), INSTALL_LRU);
    press('Add another LRU');
    const cards = document.querySelectorAll<HTMLElement>('[data-lru]');
    type('Name', 'ADC-L', cards[0]); type('Name', 'adc-l', cards[1]);
    press('Continue');
    expect(title()).toBe('Choose the description and name the LRUs');
    expect(screen.getAllByText('An LRU named ADC-L already exists.').length).toBeGreaterThan(0);
    type('Name', 'ADC-X', cards[0]); type('Name', 'adc-x', cards[1]); press('Continue');
    expect(screen.getAllByText('LRU 1 is called adc-x too.').length).toBeGreaterThan(0);
  });
  it('leaves out a source that went away in the meantime, and says so', () => {
    const s = withConfiguration();
    const p = projectOf(without(s.d, [s.adcs[2]]));
    open(p, INSTALL_LRU);
    type('Name', 'ADC-R'); type('What it is', 'x'); press('Continue');
    type('CAN1, CAN', option('CAN1, CAN', 'CAN-B')); press('Continue');
    type('Source of Configuration', s.sources[1]);
    act(() => now.update(() => projectOf(without(s.d, [s.adcs[2], s.units[1]]))));
    press('Check against the project now');
    expect(screen.getByText('A source of ADC-R is no longer in the project, and is left out.')).toBeTruthy();
    expect(installGuide.current()!.draft.lrus[0].sources).toEqual({});
  });
});

it('a project without interfaces is offered nothing new', () => {
  open(hardware());
  press('Add LRU');
  expect(title()).toBe('Name the LRU and its hardware');
  expect(screen.queryByRole('button', { name: 'Install from a description' })).toBeNull();
});
