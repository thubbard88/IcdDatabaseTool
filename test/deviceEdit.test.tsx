import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { named, stored } from '../src/core/stored/names';
import { designOf } from '../src/core/stored/migrate';
import { referenceProblems } from '../src/core/stored/validate';
import { fieldOf, pendingItems } from '../src/core/changes';
import { addDevice, deviceNameProblem, deviceUses, removeDevice, setDevicePower } from '../src/core/deviceEdit';
import { addBus, busNameProblem } from '../src/core/busEdit';
import { emptyForm, NEW, removeDiscrete, saveDiscrete, withDevice } from '../src/core/discreteEdit';
import { endpointsOf } from '../src/core/ports';
import { BAR_H, CARD_H, CARD_W } from '../src/core/topology';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';
import { Shell } from '../src/webview/App';
import { navigate } from '../src/webview/lib/router';
import { fromFiles, toFiles } from './present';

const TYPE = { id: 'LRU-0001', name: 'ADC 3000', manufacturer: 'Acme', partNumber: 'P-1', ports: [{ id: 'CAN-1', protocol: 'CAN' as const }, { id: 'TX-1', protocol: 'ARINC 429' as const }] };
/** The sample with nothing pending and one LRU type. */
function start(): Project {
  const p = { ...sampleProject(), deviceTypes: [TYPE] };
  return { ...p, committed: designOf(stored(p)) };
}
let now: ReturnType<typeof useProject>;
function Spy() {
  now = useProject();
  return null;
}
const open = (p: Project, param?: string) => { act(() => navigate('devices', param)); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('editing an LRU', () => {
  it('sets title, identity and power on the screen, keeps them through a save, and lists them as changes', () => {
    open(start(), 'DCU');
    const values: [string, string, string][] = [
      ['Title', 'Concentrator', 'title'], ['Supplier', 'Maker', 'supplier'], ['Hardware part', 'HW-9', 'hardwarePart'], ['Software part', 'SW-9', 'softwarePart'], ['Assurance level', 'DAL B', 'assuranceLevel'],
      ['Supply', '28 V DC', 'power.supply'], ['Power, typical', '18 W', 'power.typical'], ['Power, maximum', '25 W', 'power.maximum'], ['Hold-up time', '50 ms', 'power.holdUp'], ['Power-up to first message', '800 ms', 'power.powerUp'],
    ];
    for (const [label, value] of values) type(label, value);
    const p = named(fromFiles(toFiles(now.project)));
    expect(p.devices.find((d) => d.id === 'DCU')).toMatchObject({
      title: 'Concentrator', supplier: 'Maker', hardwarePart: 'HW-9', softwarePart: 'SW-9', assuranceLevel: 'DAL B',
      power: { supply: '28 V DC', typical: '18 W', maximum: '25 W', holdUp: '50 ms', powerUp: '800 ms' },
    });
    const items = pendingItems(p);
    expect(items.map((i) => i.key)).toEqual(['devices/ICD-DEV-0002']);
    expect(items[0].changes.map(fieldOf).sort()).toEqual(['assuranceLevel', 'hardwarePart', 'power', 'softwarePart', 'supplier', 'title']);
  });

  it('shows an empty value as not set beside its control, with no bracketed placeholder', () => {
    const { container } = open(start(), 'FCC-A');
    expect((screen.getByLabelText('Supplier') as HTMLInputElement).placeholder).toBe('Not set');
    expect(container.textContent).not.toMatch(/\[(SUPPLIER|PART NUMBER|DAL|VOLTAGE|WATTS|MS)\]/);
    expect(screen.getByText(/Rename it at the top of its page/)).toBeTruthy();
  });

  it('leaves no trace of a value that is cleared again', () => {
    const p = start();
    const q = setDevicePower(setDevicePower(p, 'DCU', 'supply', '28 V'), 'DCU', 'supply', ' ');
    expect(q.devices).toEqual(p.devices);
    expect(setDevicePower(p, 'DCU', 'supply', '')).toBe(p);
  });

  it('shows what the LRU type says as fixed, and says when the LRU disagrees', () => {
    const p = start();
    p.devices = p.devices.map((d) => (d.id === 'DCU' ? { ...d, typeId: TYPE.id, supplier: 'Other' } : d));
    open(p, 'DCU');
    expect(screen.queryByLabelText('Supplier')).toBeNull();
    expect(screen.getByText(/Other is recorded on the LRU itself and is not used/)).toBeTruthy();
    click('Clear the supplier on the LRU');
    expect(now.project.devices.find((d) => d.id === 'DCU')!.supplier).toBeUndefined();
  });
});

describe('creating an LRU', () => {
  it('makes one from an LRU type, as one Undo step, and shows it', () => {
    open(start());
    click('Quick add: basics only');
    click('Create LRU');
    expect(screen.getByText('Give the LRU a name.')).toBeTruthy();
    const form = within(screen.getByRole('form', { name: 'Add an LRU: basics only' }));
    fireEvent.change(form.getByLabelText('Name'), { target: { value: 'fcc-a' } });
    expect(form.getByText('An LRU named FCC-A already exists.')).toBeTruthy();
    fireEvent.change(form.getByLabelText('Name'), { target: { value: 'ADC-2' } });
    fireEvent.change(form.getByLabelText('LRU type'), { target: { value: TYPE.id } });
    expect(form.getByText(/2 ports of ADC 3000/)).toBeTruthy();
    click('Create LRU');
    expect(screen.getByText('Created ADC-2.')).toBeTruthy();
    expect(screen.getByText('ADC-2 · ports')).toBeTruthy();
    const p = named(fromFiles(toFiles(now.project)));
    const d = p.devices.at(-1)!;
    expect(endpointsOf(p, d).map((e) => [e.name, e.bus])).toEqual([['CAN-1', ''], ['TX-1', '']]);
    expect(pendingItems(p).map((i) => [i.key, i.kind])).toEqual([['devices/ICD-DEV-100000', 'added']]);
    expect(now.edits).toBe(1);
  });

  it('refuses names that would break what refers to an LRU', () => {
    for (const bad of ['', 'A B', 'A/B', 'A|B', '-A', 'constructor']) expect(deviceNameProblem(start(), bad)).toBeTruthy();
    expect(deviceNameProblem(start(), 'ADC-2')).toBeUndefined();
  });

  it('puts new LRUs where nothing is drawn yet', () => {
    let p = start();
    for (let i = 1; i <= 12; i++) p = addDevice(p, `NEW-${i}`, '');
    const boxes = [...p.devices.map((d) => ({ ...d.diagram, w: CARD_W, h: CARD_H })), ...p.buses.flatMap((b) => (b.diagram.kind === 'link' ? [] : [{ x: b.diagram.x, y: b.diagram.y, w: b.diagram.w, h: BAR_H }]))];
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false)));
    expect(addDevice({ ...start(), devices: [], buses: [] }, 'A', '').devices).toHaveLength(1);
  });
});

describe('deleting an LRU', () => {
  it('is refused with what something else needs, and nothing changes', () => {
    open(start(), 'FCC-A');
    click('Delete FCC-A');
    const box = screen.getByRole('alertdialog', { name: 'FCC-A cannot be deleted yet' });
    for (const text of ['It publishes FCC_ModeCmd', 'It is a receiver of AirData_Status', 'Its port CAN1 is wired to CAN-A', 'Its connector J1 has 5 pins in use']) expect(within(box).queryByText(text)).toBeNull();
    expect(within(box).getByRole('link', { name: /^Discrete link DISC-J4 runs from it to FCC-B\. Deleting the link/ }).getAttribute('href')).toBe('#/discretes/DISC-J4');
    expect(within(box).queryByRole('button', { name: /Confirm/ })).toBeNull();
    const p = now.project;
    expect(removeDevice(p, 'FCC-A')).toBe(p);
  });

  it('is possible once the discrete link is deleted and nothing else refers to it', () => {
    const q = addDevice(start(), 'WOW-1', '');
    const form = withDevice(q, withDevice(q, emptyForm(q), 'from', 'WOW-1'), 'to', 'EICAS');
    const pin = { connector: NEW, pin: '1' };
    const p = saveDiscrete(q, { ...form, name: 'Weight On Wheels', activeState: 'Ground', unpoweredSource: 'Open', trueLabel: 'On ground', falseLabel: 'In air', from: { ...form.from, ...pin }, to: { ...form.to, ...pin } });
    expect(deviceUses(p, 'WOW-1').map((u) => u.screen)).toEqual(['buses', 'connectors', 'connectors', 'discretes']);
    const freed = removeDiscrete(p, p.discreteLinks.at(-1)!.bus);
    expect(deviceUses(freed, 'WOW-1')).toEqual([]);
    expect(removeDevice(freed, 'WOW-1').devices.some((d) => d.id === 'WOW-1')).toBe(false);
  });

  it('names pins and bus settings on other records that point at the LRU', () => {
    expect(deviceUses(start(), 'FCC-B').map((u) => u.text)).toContain('FCC-A J4 pins 1, 2 and 3 go to it');
    expect(deviceUses(start(), 'ADC-1').map((u) => u.text)).toContain('The settings of A429-TX3 name it under Transmitter');
  });

  it('removes an unused LRU after asking, and Undo brings it back', () => {
    const p = addDevice(start(), 'SPARE', 'Spare');
    p.roles = { ...p.roles, 'ICD-MSG-0170': { ...p.roles['ICD-MSG-0170'], SPARE: '' } };
    p.connectors = [...p.connectors, { dev: 'SPARE', ref: 'J1', type: 'DE-9', gender: 'pin', pins: {} }];
    open({ ...p, committed: designOf(stored(p)) }, 'SPARE');
    click('Delete SPARE');
    expect(now.edits).toBe(0);
    click('Confirm delete');
    expect(screen.getByText(/Deleted SPARE/)).toBeTruthy();
    const q = named(fromFiles(toFiles(now.project)));
    expect(q.devices.some((d) => d.id === 'SPARE')).toBe(false);
    expect(referenceProblems(q)).toEqual([]);
    expect(JSON.stringify(q.roles) + JSON.stringify(q.connectors)).not.toContain('SPARE');
    expect(pendingItems(q).find((i) => i.key === 'devices/ICD-DEV-100000')!.kind).toBe('removed');
    act(() => now.undo());
    expect(now.project.devices.some((d) => d.id === 'SPARE')).toBe(true);
    expect(screen.queryByText(/Deleted SPARE/)).toBeNull();
  });
});

it('does not give a new LRU the name of a bus, nor a new bus the name of an LRU', () => {
  const p = sampleProject();
  expect(deviceNameProblem(p, 'can-a')).toMatch(/^A bus is named CAN-A\. Give the LRU another name/);
  expect(addDevice(p, 'CAN-A', 'An LRU')).toBe(p);
  expect(busNameProblem(p, 'adc-1')).toMatch(/^An LRU is named ADC-1\. Give the bus another name/);
  expect(addBus(p, 'ADC-1', 'CAN 2.0B')).toBe(p);
});
