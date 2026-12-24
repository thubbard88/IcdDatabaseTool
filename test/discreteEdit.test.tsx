import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { JsonRepository } from '../src/storage/jsonRepository';
import { EMPTY } from '../src/storage/repository';
import { Shell } from '../src/webview/App';
import { pendingItems } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { AS_WRITTEN, emptied, emptyForm, formOf, formProblems, freePins, NEW, nextDiscreteId, notSet, removal, removeDiscrete, saveDiscrete, withDevice, without, type DiscreteForm, type EndForm } from '../src/webview/lib/discreteEdit';
import { portsWithoutPins } from '../src/webview/lib/pins';
import { topology } from '../src/webview/lib/topology';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { beforeAnalog } from './analogFixture';
import { named } from '../src/storage/names';

/** The sample without its analog links, which use the last pins of J4 on FCC-A. */
const p = beforeAnalog();

/** A filled-in form between two LRUs, with pins on new connectors unless told otherwise. */
function form(q: Project, from: string, to: string, x: Partial<DiscreteForm> = {}, ends: { from?: Partial<EndForm>; to?: Partial<EndForm> } = {}): DiscreteForm {
  const f = withDevice(q, withDevice(q, emptyForm(q), 'from', from), 'to', to);
  const pin = { connector: NEW, pin: '1' };
  return { ...f, name: 'Weight On Wheels', activeState: 'Ground', unpoweredSource: 'Open', trueLabel: 'On ground', falseLabel: 'In air', ...x, from: { ...f.from, ...pin, ...ends.from }, to: { ...f.to, ...pin, ...ends.to } };
}
const pinOf = (q: Project, dev: string, ref: string, pin: string) => q.connectors.find((c) => c.dev === dev && c.ref === ref)?.pins[pin];
const errors = (q: Project) => runChecks(q).findings.filter((f) => f.level === 'Error').map((f) => f.id).sort();

describe('a discrete on a new link', () => {
  const f = form(p, 'DCU', 'EICAS', { source: { Output: 'Switch to ground', 'Maximum sink current': ' 200 mA ' } });
  const q = saveDiscrete(p, f);

  it('makes the link, its bus, a port at each end, and connectors with the pins', () => {
    expect(formProblems(p, f)).toEqual({});
    expect(q.discreteLinks.at(-1)).toMatchObject({
      bus: 'DISC-A', from: 'DCU', to: 'EICAS',
      discretes: [{ id: 'ICD-DSC-100000', name: '[Weight On Wheels]', type: 'Open / ground', activeState: 'Ground', unpoweredSource: 'Open', pins: 'J1-1 to J1-1', trueLabel: 'On ground', falseLabel: 'In air' }],
    });
    expect(q.discreteLinks.at(-1)!.source).toEqual([['Output', 'Switch to ground'], ['Maximum sink current', '200 mA'], ['Voltage when closed', ''], ['Leakage when open', '']]);
    expect(q.buses.at(-1)).toMatchObject({ name: 'DISC-A', id: 'ICD-BUS-100000', protocol: 'Discrete' });
    expect(q.devices.find((d) => d.id === 'DCU')!.ports.at(-1)).toEqual({ name: 'DISC OUT', bus: 'DISC-A' });
    expect(q.devices.find((d) => d.id === 'EICAS')!.ports.at(-1)).toEqual({ name: 'DISC IN', bus: 'DISC-A' });
    expect(pinOf(q, 'DCU', 'J1', '1')).toEqual(['WEIGHT_ON_WHEELS', 'DISC-A', 'Out', '', 'EICAS J1-1']);
    expect(pinOf(q, 'EICAS', 'J1', '1')).toEqual(['WEIGHT_ON_WHEELS', 'DISC-A', 'In', '', 'DCU J1-1']);
  });

  it('adds no error to the checks, and no port without pins', () => {
    expect(errors(q)).toEqual(errors(p));
    for (const d of p.devices) expect(portsWithoutPins(q, d.id)).toEqual(portsWithoutPins(p, d.id));
  });

  it('says what was left out, and can be created without it', () => {
    const bare = form(p, 'DCU', 'EICAS', {}, { to: { connector: '', pin: '' } });
    expect(formProblems(p, bare)).toEqual({});
    expect(notSet(p, bare)).toEqual(expect.arrayContaining(['a pin on EICAS', 'source leakage when open', 'receiver debounce']));
    const r = saveDiscrete(p, bare);
    expect(r.discreteLinks.at(-1)!.discretes[0].pins).toBe('J1-1 to not assigned');
    expect(portsWithoutPins(r, 'EICAS')).toContain('DISC-A');
  });

  it('is drawn straight only where nothing is in the way', () => {
    // FCC-A and FCC-B already have a straight line between them; the DCU line would miss EICAS.
    expect(q.buses.at(-1)!.diagram.kind).toBe('bar');
    expect(saveDiscrete(p, form(p, 'FCC-B', 'FCC-A')).buses.at(-1)!.diagram.kind).toBe('bar');
    const near = saveDiscrete(p, form(p, 'ADC-1', 'FCC-A'));
    expect(near.buses.at(-1)!.diagram).toEqual({ kind: 'link', route: 'straight' });
    expect(topology(near).entries.at(-1)).toMatchObject({ from: 'ADC-1', to: 'FCC-A' });
  });
});

describe('a discrete on a link that exists', () => {
  it('has to be told which link, then changes only what is missing there', () => {
    expect(formProblems(p, form(p, 'FCC-A', 'FCC-B')).link).toMatch(/Choose the link/);
    const f = form(p, 'FCC-A', 'FCC-B', { link: 'DISC-J4', source: { Output: 'Something else', 'Maximum sink current': '100 mA' } }, { from: { connector: 'J4', pin: '4' }, to: { newRef: 'J4', pin: '4' } });
    expect(formProblems(p, f)).toEqual({});
    const q = saveDiscrete(p, f);
    expect(q.buses).toBe(p.buses);
    expect(q.devices).toBe(p.devices);
    const [link] = q.discreteLinks;
    expect(link.discretes.map((d) => d.id)).toEqual(['ICD-DSC-0001', 'ICD-DSC-0002', 'ICD-DSC-100000']);
    expect(link.source.slice(0, 2)).toEqual([['Output', 'Switch to ground'], ['Maximum sink current', '100 mA']]);
    expect(link.receiver).toEqual(p.discreteLinks[0].receiver);
    expect(pinOf(q, 'FCC-A', 'J4', '1')).toEqual(pinOf(p, 'FCC-A', 'J4', '1'));
  });
});

describe('pins', () => {
  const end = (device: string, connector: string, x: Partial<EndForm> = {}): EndForm => ({ device, port: '', connector, newRef: 'J4', newType: '9-35', pin: '', ...x });

  it('in use are neither offered nor accepted', () => {
    expect(freePins(p, end('FCC-A', 'J4'))).toEqual(['4', '5', '6']);
    // FCC-B has no J4 in the project, but two discretes say they arrive on its pins 1 and 2.
    expect(freePins(p, end('FCC-B', NEW))).toEqual(['3', '4', '5', '6']);
    const f = form(p, 'FCC-A', 'FCC-B', { link: NEW }, { from: { connector: 'J4', pin: '3' }, to: { newRef: 'J4', newType: '9-35', pin: '1' } });
    expect(formProblems(p, f)).toMatchObject({ 'from.pin': expect.stringMatching(/J4-3 is already used/), 'to.pin': expect.stringMatching(/J4-1 is already used/) });
    expect(saveDiscrete(p, f)).toBe(p);
  });

  it('taken by an analog link are not offered for a discrete, nor its LRUs disturbed', () => {
    const s = sampleProject();
    expect(freePins(s, end('FCC-A', 'J4'))).toEqual(['6']);
    const q = saveDiscrete(s, form(s, 'FCC-A', 'PTA', {}, { from: { connector: 'J4', pin: '6' } }));
    expect(q.buses.at(-1)).toMatchObject({ protocol: 'Discrete', id: 'ICD-BUS-100000' });
    expect([pinOf(q, 'FCC-A', 'J4', '4'), pinOf(q, 'FCC-A', 'J4', '5')]).toEqual([pinOf(s, 'FCC-A', 'J4', '4'), pinOf(s, 'FCC-A', 'J4', '5')]);
    expect(q.realizations).toBe(s.realizations);
    expect(errors(q)).toEqual(errors(s));
  });

  it('of one connector never share a name', () => {
    const f = form(p, 'FCC-A', 'FCC-B', { name: 'CH A Healthy', link: 'DISC-J4' }, { from: { connector: 'J4', pin: '4' } });
    const q = saveDiscrete(p, f);
    expect(pinOf(q, 'FCC-A', 'J4', '4')![0]).toBe('CH_A_HEALTHY_2');
    expect(errors(q)).toEqual(errors(p));
  });

  it('need a new connector to have a free name', () => {
    expect(formProblems(p, form(p, 'FCC-A', 'DCU', {}, { from: { newRef: 'j4' } }))['from.newRef']).toMatch(/already has a connector/);
  });
});

describe('what is refused', () => {
  const problems = (x: Partial<DiscreteForm>) => formProblems(p, form(p, 'DCU', 'EICAS', x));

  it('an empty form, naming everything that has to be given', () => {
    expect(Object.keys(formProblems(p, emptyForm(p))).sort()).toEqual(['activeState', 'falseLabel', 'from.device', 'name', 'to.device', 'trueLabel', 'unpoweredSource']);
  });

  it('a name in use, the same LRU twice, equal meanings, and a link name that is taken', () => {
    expect(problems({ name: 'channel_a healthy' }).name).toContain('ICD-DSC-0001');
    expect(formProblems(p, form(p, 'DCU', 'DCU'))['to.device']).toMatch(/another LRU/);
    expect(problems({ falseLabel: 'on ground' }).falseLabel).toMatch(/different/);
    expect(problems({ busName: 'can-a' }).busName).toMatch(/already exists/);
  });

  it('limits without a unit, or that cannot work together', () => {
    expect(problems({ source: { 'Maximum sink current': '200' } })['source.Maximum sink current']).toMatch(/current with its unit/);
    expect(problems({ receiver: { Debounce: '3 V' } })['receiver.Debounce']).toMatch(/time with its unit/);
    expect(problems({ receiver: { 'Reads ground below': '4 V', 'Reads open above': '3500 mV' } })['receiver.Reads open above']).toMatch(/overlaps/);
    expect(problems({ source: { 'Voltage when closed': '2 V' }, receiver: { 'Reads ground below': '1.5 V' } })['receiver.Reads ground below']).toMatch(/closed output is at 2 V/);
    expect(problems({ receiver: { Debounce: '60 ms', 'Max latency': '50 ms' } })['receiver.Max latency']).toMatch(/longer/);
    expect(problems({ source: { 'Voltage when closed': '0.5 V' }, receiver: { 'Reads ground below': '1.5 V', 'Reads open above': '3.5 V', Debounce: '20 ms', 'Max latency': '0.05 s' } })).toEqual({});
  });

  it('a port the LRU type says cannot do it', () => {
    const typed: Project = {
      ...p, deviceTypes: [{ id: 'T', name: 'DCU type', ports: [{ id: 'DI1', protocol: 'Discrete', direction: 'Receive' }, { id: 'DO1', protocol: 'Discrete', direction: 'Transmit' }, { id: 'SER9', protocol: 'RS-422' }] }],
      devices: p.devices.map((d) => (d.id === 'DCU' ? { ...d, typeId: 'T' } : d)),
    };
    const port = (name: string) => formProblems(typed, form(typed, 'DCU', 'EICAS', {}, { from: { port: name } }))['from.port'];
    expect(withDevice(typed, emptyForm(typed), 'from', 'DCU').from.port).toBe('DO1');
    expect(port('DI1')).toMatch(/can only receive/);
    expect(port('SER9')).toMatch(/RS-422 port/);
    expect(port('CAN2')).toMatch(/already has a port/);
    expect(port('DO1')).toBeUndefined();
    expect(saveDiscrete(typed, form(typed, 'DCU', 'EICAS')).devices.find((d) => d.id === 'DCU')!.ports.at(-1)).toEqual({ name: 'DO1', bus: 'DISC-A', portId: 'DO1' });
  });
});

describe('editing', () => {
  const A = 'ICD-DSC-0001';
  const edit = (q: Project, id: string, change: (f: DiscreteForm) => DiscreteForm) => saveDiscrete(q, change(formOf(q, id)!));
  const get = (q: Project, id: string) => q.discreteLinks.flatMap((l) => l.discretes).find((d) => d.id === id)!;

  it('changes nothing when nothing was changed, even where the data is incomplete', () => {
    for (const d of p.discreteLinks[0].discretes) expect(edit(p, d.id, (f) => f)).toBe(p);
    // Its pin at FCC-B is only text: no connector has it.
    expect(formOf(p, A)).toMatchObject({ from: { connector: 'J4', pin: '1' }, to: { connector: AS_WRITTEN, written: 'J4-1' } });
    const odd: Project = { ...p, discreteLinks: [{ ...p.discreteLinks[0], receiver: [['Debounce', 'about 20'], ['Note', 'see report']] }] };
    expect(edit(odd, A, (f) => f)).toBe(odd);
    expect(edit(odd, A, (f) => ({ ...f, trueLabel: 'Good' })).discreteLinks[0].receiver).toEqual(odd.discreteLinks[0].receiver);
  });

  it('sets the states and values in place, for the link too', () => {
    const q = edit(p, A, (f) => ({ ...f, name: 'Channel A OK', activeState: 'Open', unpoweredSource: 'Ground', trueLabel: 'OK', falseLabel: 'Failed', source: { ...f.source, Output: 'Relay', 'Maximum sink current': '200 mA' }, receiver: { ...f.receiver, Input: '' } }));
    expect(get(q, A)).toEqual({ ...get(p, A), name: '[Channel A OK]', activeState: 'Open', unpoweredSource: 'Ground', trueLabel: 'OK', falseLabel: 'Failed' });
    expect(q.discreteLinks[0].discretes.map((d) => d.id)).toEqual(p.discreteLinks[0].discretes.map((d) => d.id));
    expect(q.discreteLinks[0].source.slice(0, 2)).toEqual([['Output', 'Relay'], ['Maximum sink current', '200 mA']]);
    expect(q.discreteLinks[0].receiver[0]).toEqual(['Input', '']);
    // The name on the pin was chosen by someone, so it does not follow.
    expect(q.connectors).toEqual(p.connectors);
  });

  it('moves the pin with what is written for it, and frees the old one', () => {
    const wired: Project = { ...p, connectors: p.connectors.map((c) => (c.ref === 'J4' ? { ...c, pins: { ...c.pins, '1': ['CH_A_HEALTHY', 'DISC-J4', 'Out', '22 AWG', 'FCC-B J4-1'] } } : c)) };
    const q = edit(wired, A, (f) => ({ ...f, from: { ...f.from, pin: '5' }, to: { ...f.to, connector: NEW, newRef: 'J4', newType: '9-35', pin: '1' } }));
    expect(pinOf(q, 'FCC-A', 'J4', '1')).toBeUndefined();
    expect(pinOf(q, 'FCC-A', 'J4', '5')).toEqual(['CH_A_HEALTHY', 'DISC-J4', 'Out', '22 AWG', 'FCC-B J4-1']);
    expect(pinOf(q, 'FCC-B', 'J4', '1')).toEqual(['CHANNEL_A_HEALTHY', 'DISC-J4', 'In', '', 'FCC-A J4-5']);
    expect(get(q, A).pins).toBe('J4-5 to J4-1');
    expect(errors(q)).toEqual(errors(p));
    // A name made here follows the discrete.
    expect(pinOf(edit(q, A, (f) => ({ ...f, name: 'Channel A OK' })), 'FCC-B', 'J4', '1')![0]).toBe('CHANNEL_A_OK');
  });

  it('is refused on a pin or name of another discrete, but not on its own', () => {
    const f = formOf(p, A)!;
    const q = without(p, A);
    expect(formProblems(q, f)).toEqual({});
    expect(formProblems(q, { ...f, name: 'Channel A In Control' }).name).toContain('ICD-DSC-0002');
    expect(formProblems(q, { ...f, from: { ...f.from, pin: '2' } })['from.pin']).toMatch(/already used/);
    expect(saveDiscrete(p, { ...f, from: { ...f.from, pin: '2' } })).toBe(p);
  });

  it('to another LRU moves it to another link, and deletes one left empty', () => {
    const start = saveDiscrete(p, form(p, 'DCU', 'EICAS'));
    const id = 'ICD-DSC-100000';
    const pin = { connector: NEW, newRef: 'J9', pin: '1' };
    const f = withDevice(without(start, id), formOf(start, id)!, 'to', 'FCC-B');
    expect(emptied(without(start, id), f)).toBe('DISC-A');
    const q = saveDiscrete(start, { ...f, busName: 'DISC-WOW', to: { ...f.to, ...pin } });
    expect(q.discreteLinks.map((l) => [l.bus, l.from, l.to, l.discretes.length])).toEqual([['DISC-J4', 'FCC-A', 'FCC-B', 2], ['DISC-WOW', 'DCU', 'FCC-B', 1]]);
    expect(get(q, id).id).toBe(id);
    expect(q.buses.some((b) => b.name === 'DISC-A')).toBe(false);
    expect(JSON.stringify([q.devices, q.connectors, q.discreteLinks])).not.toContain('DISC-A"');
    expect(errors(q)).toEqual(errors(p));
    // The other discrete keeps DISC-J4 alive.
    const g = withDevice(without(p, A), formOf(p, A)!, 'to', 'DCU');
    expect(emptied(without(p, A), g)).toBeUndefined();
    expect(saveDiscrete(p, g).discreteLinks.map((l) => l.discretes.length)).toEqual([1, 1]);
  });
});

describe('deleting', () => {
  it('a discrete frees its pins and leaves the link', () => {
    expect(removal(p, 'DISC-J4', 'ICD-DSC-0001')).toMatchObject({ whole: false, pins: ['FCC-A J4-1'], ports: [], inUse: [] });
    const q = removeDiscrete(p, 'DISC-J4', 'ICD-DSC-0001');
    expect(q.discreteLinks[0].discretes.map((d) => d.id)).toEqual(['ICD-DSC-0002']);
    expect(Object.keys(q.connectors.find((c) => c.ref === 'J4')!.pins)).toEqual(['2', '3']);
    expect(q.buses).toBe(p.buses);
  });

  it('a link, or its last discrete, takes the bus, the ports and every pin on it', () => {
    expect(removal(p, 'DISC-J4')).toMatchObject({ whole: true, pins: ['FCC-A J4-1', 'FCC-A J4-2', 'FCC-A J4-3'], ports: ['FCC-A DISC OUT', 'FCC-B DISC IN'], inUse: [] });
    const q = removeDiscrete(p, 'DISC-J4');
    expect(q.discreteLinks).toEqual([]);
    expect(JSON.stringify([q.buses, q.devices, q.connectors])).not.toContain('DISC-J4');
    expect(q.connectors.map((c) => c.ref)).toEqual(p.connectors.map((c) => c.ref));
    expect(errors(q)).toEqual(errors(p));
    const one = removeDiscrete(p, 'DISC-J4', 'ICD-DSC-0001');
    expect(removeDiscrete(one, 'DISC-J4', 'ICD-DSC-0002').discreteLinks).toEqual([]);
  });

  it('a link does not free its bus ID for the next one', () => {
    const made = saveDiscrete(p, form(p, 'DCU', 'EICAS'));
    const id = made.buses.at(-1)!.id;
    const again = saveDiscrete(removeDiscrete(made, 'DISC-A'), form(p, 'DCU', 'EICAS'));
    expect(again.buses.at(-1)!.id).not.toBe(id);
  });

  it('is refused while something else refers to the link, and says what', () => {
    const q: Project = {
      ...p, realizations: [...p.realizations, { ...p.realizations[0], id: 'ICD-PHY-0900', bus: 'DISC-J4' }],
      devices: p.devices.map((d) => (d.id === 'DCU' ? { ...d, ports: [...d.ports, { name: 'DI1', bus: 'DISC-J4' }] } : d)),
      connectors: [...p.connectors, { dev: 'DCU', ref: 'J1', type: 'DE-9', gender: 'pin', pins: { '1': ['X', 'DISC-J4', 'In', '', ''] } }],
    };
    expect(removal(q, 'DISC-J4')!.inUse).toEqual(['1 realization on it: ICD-PHY-0900', 'a port on DCU', '1 pin on other LRUs: DCU J1-1']);
    expect(removeDiscrete(q, 'DISC-J4')).toBe(q);
  });
});

it('IDs are none ever used, also in what was committed, released or removed since', () => {
  const link = (id: string) => [{ ...p.discreteLinks[0], discretes: [{ ...p.discreteLinks[0].discretes[0], id }] }];
  expect(nextDiscreteId(p)).toBe('ICD-DSC-100000');
  expect(nextDiscreteId({ ...p, committed: { ...p.committed, discreteLinks: link('ICD-DSC-100000') } })).toBe('ICD-DSC-100001');
  expect(nextDiscreteId({ ...p, baselines: [{ label: 'X', state: 'Released', snapshot: { ...p.committed, discreteLinks: link('ICD-DSC-100000') } }] })).toBe('ICD-DSC-100001');
  expect(nextDiscreteId({ ...p, history: [{ rev: 'r', message: 'm', changes: [{ path: ['discreteLinks', 'DISC-J4', 'discretes', 'ICD-DSC-100000'], before: {} }] }] })).toBe('ICD-DSC-100001');
});

describe('the form on Discretes', () => {
  let now: ReturnType<typeof useProject>;
  const Spy = () => { now = useProject(); return null; };
  const open = (hash = '#/discretes') => {
    window.location.hash = hash;
    render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>);
  };
  const add = () => screen.getByRole('button', { name: 'Add discrete' });
  const box = (label: string, inside: HTMLElement = document.body) => within(inside).getByLabelText(label);
  const fill = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
  const side = (name: string) => screen.getByRole('group', { name });

  it('creates the discrete in one undoable edit that survives saving and shows in Changes', async () => {
    open();
    fireEvent.click(add());
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(screen.getByText('Give the discrete a name.')).toBeTruthy();
    expect(document.activeElement).toBe(box('Name'));
    expect(now.edits).toBe(0);

    fill(box('Name'), 'Weight On Wheels');
    fill(box('Active when the wire is'), 'Ground');
    fill(box('Active means'), 'On ground');
    fill(box('Otherwise it means'), 'In air');
    fill(box('With the source unpowered it is'), 'Open');
    for (const [name, device] of [['Source', 'DCU'], ['Receiver', 'EICAS']]) {
      fill(box('LRU', side(name)), device);
      fill(box('Connector', side(name)), NEW);
      fill(box('Pin', side(name)), '2');
    }
    fill(box('Debounce'), '20 ms');
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(now.edits).toBe(1);
    expect(screen.queryByRole('form', { name: 'Add a discrete' })).toBeNull();
    expect(document.activeElement).toBe(add());
    const said = screen.getAllByRole('status').map((x) => x.textContent).join(' ');
    expect(said).toContain('Added ICD-DSC-100000. Not set: source maximum sink current');
    expect(said).not.toContain('debounce');
    expect(screen.getByRole('button', { name: '[Weight On Wheels]' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('J1-2 to J1-2')).toBeTruthy();
    const before = pendingItems(p).map((x) => x.key);
    expect(pendingItems(now.project).map((x) => x.key).filter((k) => !before.includes(k)).sort()).toEqual(
      ['buses/ICD-BUS-100000', 'connectors/ICD-DEV-0002|J1', 'connectors/ICD-DEV-0003|J1', 'devices/ICD-DEV-0002', 'devices/ICD-DEV-0003', 'discreteLinks/ICD-BUS-100000']);

    const dir = mkdtempSync(join(tmpdir(), 'discrete-'));
    try {
      await new JsonRepository(dir).save(now.project, EMPTY);
      const back = named((await new JsonRepository(dir).load())!.project!);
      expect(back.discreteLinks).toEqual(now.project.discreteLinks);
      expect(back.connectors).toEqual(now.project.connectors);
    } finally {
      rmSync(dir, { recursive: true });
    }

    fireEvent.click(screen.getByRole('link', { name: 'Changes' }));
    expect(screen.getAllByText('DISC-A').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }));
    expect(now.project).toBe(p);
  });

  it('changes nothing on Cancel or Escape, and gives the focus back', () => {
    open();
    for (const leave of [() => fireEvent.click(within(screen.getByRole('form', { name: 'Add a discrete' })).getByRole('button', { name: 'Cancel' })), () => fireEvent.keyDown(box('Name'), { key: 'Escape' })]) {
      fireEvent.click(add());
      fill(box('Name'), 'X');
      leave();
      expect(screen.queryByRole('form', { name: 'Add a discrete' })).toBeNull();
      expect(document.activeElement).toBe(add());
    }
    expect(now.project).toBe(p);
  });

  it('shows what the chosen link already has, and asks only for the rest', () => {
    open();
    fireEvent.click(add());
    fill(box('LRU', side('Source')), 'FCC-A');
    fill(box('LRU', side('Receiver')), 'FCC-B');
    fill(box('Link from FCC-A to FCC-B'), 'DISC-J4');
    expect(within(side('Receiver input')).getByText('Pulled up internally')).toBeTruthy();
    expect(within(side('Receiver input')).queryByLabelText('Input')).toBeNull();
    expect(box('Debounce')).toBeTruthy();
    expect(screen.queryByLabelText('Port on the LRU')).toBeNull();
  });

  it('edits a discrete with the same form, in one step that survives saving and shows in Changes', async () => {
    open('#/discretes/ICD-DSC-0002');
    fireEvent.click(screen.getByRole('button', { name: 'Edit discrete' }));
    const f = screen.getByRole('form', { name: 'Edit discrete' });
    expect((box('Name') as HTMLInputElement).value).toBe('[Channel A In Control]');
    expect(within(f).getByText(/also applies to 1 other discrete on DISC-J4/)).toBeTruthy();
    fill(box('Active means'), 'Commanding');
    fill(box('With the source unpowered it is'), 'Ground');
    fill(box('Pin', side('Source')), '6');
    fill(box('Input'), 'Pulled up, 10 kΩ');
    fill(box('Max latency'), '50');
    fireEvent.click(within(f).getByRole('button', { name: 'Apply' }));
    expect(now.edits).toBe(0);
    expect(document.activeElement).toBe(box('Max latency'));
    fill(box('Max latency'), '50 ms');
    fireEvent.click(within(f).getByRole('button', { name: 'Apply' }));
    expect(now.edits).toBe(1);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit discrete' }));

    const dir = mkdtempSync(join(tmpdir(), 'discrete-'));
    try {
      await new JsonRepository(dir).save(now.project, EMPTY);
      const [link] = (await new JsonRepository(dir).load())!.project!.discreteLinks;
      expect(link.discretes[1]).toMatchObject({ trueLabel: 'Commanding', unpoweredSource: 'Ground', pins: 'J4-6 to J4-2' });
      expect(link.receiver).toEqual([['Input', 'Pulled up, 10 kΩ'], ['Reads ground below', ''], ['Reads open above', ''], ['Debounce', ''], ['Max latency', '50 ms']]);
    } finally {
      rmSync(dir, { recursive: true });
    }
    expect(pendingItems(now.project).map((x) => x.key)).toEqual(expect.arrayContaining(['discreteLinks/ICD-BUS-0005', 'connectors/ICD-DEV-0004|J4']));
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }));
    expect(now.project).toBe(p);
  });

  it('asks before deleting a link, saying what goes, and Undo brings it back', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Delete link DISC-J4' }));
    const ask = screen.getByRole('group', { name: 'Delete DISC-J4' });
    expect(ask.textContent).toContain('Frees 3 pins: FCC-A J4-1, FCC-A J4-2, FCC-A J4-3');
    expect(ask.textContent).toContain('Removes 2 ports: FCC-A DISC OUT, FCC-B DISC IN');
    expect(now.edits).toBe(0);
    fireEvent.click(within(ask).getByRole('button', { name: 'Delete' }));
    expect(now.edits).toBe(1);
    expect(now.project.discreteLinks).toEqual([]);
    expect(screen.getByText('Deleted DISC-J4. Undo brings it back.')).toBeTruthy();
    expect(pendingItems(now.project).find((x) => x.key === 'discreteLinks/ICD-BUS-0005')!.kind).toBe('removed');
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }));
    expect(now.project).toBe(p);
    expect(screen.queryByText(/Undo brings it back/)).toBeNull();
  });

  it('opens the link a bus name points at, not the first one', () => {
    window.location.hash = '#/discretes/DISC-A';
    render(<ProjectProvider initial={saveDiscrete(p, form(p, 'DCU', 'EICAS'))}><Shell /></ProjectProvider>);
    expect(screen.getByRole('button', { name: '[Weight On Wheels]' }).getAttribute('aria-pressed')).toBe('true');
  });
});
