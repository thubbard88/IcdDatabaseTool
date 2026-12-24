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
import { addDiscrete, emptyForm, formProblems, freePins, NEW, nextDiscreteId, notSet, withDevice, type DiscreteForm, type EndForm } from '../src/webview/lib/discreteEdit';
import { portsWithoutPins } from '../src/webview/lib/pins';
import { topology } from '../src/webview/lib/topology';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

const p = sampleProject();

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
  const q = addDiscrete(p, f);

  it('makes the link, its bus, a port at each end, and connectors with the pins', () => {
    expect(formProblems(p, f)).toEqual({});
    expect(q.discreteLinks.at(-1)).toMatchObject({
      bus: 'DISC-A', from: 'DCU', to: 'EICAS',
      discretes: [{ id: 'ICD-DSC-0003', name: '[Weight On Wheels]', type: 'Open / ground', activeState: 'Ground', unpoweredSource: 'Open', pins: 'J1-1 to J1-1', trueLabel: 'On ground', falseLabel: 'In air' }],
    });
    expect(q.discreteLinks.at(-1)!.source).toEqual([['Output', 'Switch to ground'], ['Maximum sink current', '200 mA'], ['Voltage when closed', ''], ['Leakage when open', '']]);
    expect(q.buses.at(-1)).toMatchObject({ name: 'DISC-A', id: 'ICD-BUS-0006', protocol: 'Discrete' });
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
    const r = addDiscrete(p, bare);
    expect(r.discreteLinks.at(-1)!.discretes[0].pins).toBe('J1-1 to not assigned');
    expect(portsWithoutPins(r, 'EICAS')).toContain('DISC-A');
  });

  it('is drawn straight only where nothing is in the way', () => {
    // FCC-A and FCC-B already have a straight line between them; the DCU line would miss EICAS.
    expect(q.buses.at(-1)!.diagram.kind).toBe('bar');
    expect(addDiscrete(p, form(p, 'FCC-B', 'FCC-A')).buses.at(-1)!.diagram.kind).toBe('bar');
    const near = addDiscrete(p, form(p, 'ADC-1', 'FCC-A'));
    expect(near.buses.at(-1)!.diagram).toEqual({ kind: 'link', route: 'straight' });
    expect(topology(near).entries.at(-1)).toMatchObject({ from: 'ADC-1', to: 'FCC-A' });
  });
});

describe('a discrete on a link that exists', () => {
  it('has to be told which link, then changes only what is missing there', () => {
    expect(formProblems(p, form(p, 'FCC-A', 'FCC-B')).link).toMatch(/Choose the link/);
    const f = form(p, 'FCC-A', 'FCC-B', { link: 'DISC-J4', source: { Output: 'Something else', 'Maximum sink current': '100 mA' } }, { from: { connector: 'J4', pin: '4' }, to: { newRef: 'J4', pin: '4' } });
    expect(formProblems(p, f)).toEqual({});
    const q = addDiscrete(p, f);
    expect(q.buses).toBe(p.buses);
    expect(q.devices).toBe(p.devices);
    const [link] = q.discreteLinks;
    expect(link.discretes.map((d) => d.id)).toEqual(['ICD-DSC-0001', 'ICD-DSC-0002', 'ICD-DSC-0003']);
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
    expect(addDiscrete(p, f)).toBe(p);
  });

  it('of one connector never share a name', () => {
    const f = form(p, 'FCC-A', 'FCC-B', { name: 'CH A Healthy', link: 'DISC-J4' }, { from: { connector: 'J4', pin: '4' } });
    const q = addDiscrete(p, f);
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
    expect(addDiscrete(typed, form(typed, 'DCU', 'EICAS')).devices.find((d) => d.id === 'DCU')!.ports.at(-1)).toEqual({ name: 'DO1', bus: 'DISC-A', portId: 'DO1' });
  });
});

it('IDs follow the highest ever used, also in what was committed, released or removed since', () => {
  const link = (id: string) => [{ ...p.discreteLinks[0], discretes: [{ ...p.discreteLinks[0].discretes[0], id }] }];
  expect(nextDiscreteId(p)).toBe('ICD-DSC-0003');
  expect(nextDiscreteId({ ...p, committed: { ...p.committed, discreteLinks: link('ICD-DSC-0010') } })).toBe('ICD-DSC-0011');
  expect(nextDiscreteId({ ...p, baselines: [{ label: 'X', state: 'Released', snapshot: { ...p.committed, discreteLinks: link('ICD-DSC-0020') } }] })).toBe('ICD-DSC-0021');
  expect(nextDiscreteId({ ...p, history: [{ rev: 'r', message: 'm', changes: [{ path: ['discreteLinks', 'DISC-J4', 'discretes', 'ICD-DSC-0030'], before: {} }] }] })).toBe('ICD-DSC-0031');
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
    expect(said).toContain('Added [Weight On Wheels] as ICD-DSC-0003. Not set: source maximum sink current');
    expect(said).not.toContain('debounce');
    expect(screen.getByRole('button', { name: '[Weight On Wheels]' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('J1-2 to J1-2')).toBeTruthy();
    const before = pendingItems(p).map((x) => x.key);
    expect(pendingItems(now.project).map((x) => x.key).filter((k) => !before.includes(k)).sort()).toEqual(
      ['buses/ICD-BUS-0006', 'connectors/DCU|J1', 'connectors/EICAS|J1', 'devices/DCU', 'devices/EICAS', 'discreteLinks/DISC-A']);

    const dir = mkdtempSync(join(tmpdir(), 'discrete-'));
    try {
      await new JsonRepository(dir).save(now.project, EMPTY);
      const back = (await new JsonRepository(dir).load())!.project!;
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

  it('opens the link a bus name points at, not the first one', () => {
    window.location.hash = '#/discretes/DISC-A';
    render(<ProjectProvider initial={addDiscrete(p, form(p, 'DCU', 'EICAS'))}><Shell /></ProjectProvider>);
    expect(screen.getByRole('button', { name: '[Weight On Wheels]' }).getAttribute('aria-pressed')).toBe('true');
  });
});
