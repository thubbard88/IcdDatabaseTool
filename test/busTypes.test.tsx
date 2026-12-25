import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { designOf } from '../src/storage/migrate';
import { named, stored, settled } from '../src/storage/names';
import { referenceProblems } from '../src/storage/validate';
import { Shell } from '../src/webview/App';
import { applyAssignment, proposeAssignment } from '../src/webview/lib/autoAssign';
import { setBusSetting } from '../src/webview/lib/busEdit';
import { busBounds } from '../src/webview/lib/busBound';
import { busLoad } from '../src/webview/lib/busLoad';
import { busTypeInUse, draftForUnknown, draftOfType, newBusType, readBusType, removeBusType, saveBusType, settingDraft } from '../src/webview/lib/busTypes';
import { deliveriesOf, frameRows, latencyRow } from '../src/webview/lib/delivered';
import { editSent, sentOf, shapeOf } from '../src/webview/lib/deliveredEdit';
import { settingHint } from '../src/webview/lib/hints';
import { commitChanges, coupled, discardChanges, pendingItems } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { generateHeader } from '../src/webview/lib/codegen';
import { changeId } from '../src/webview/lib/diff';
import { setFrameAddress } from '../src/webview/lib/frames';
import { impactOf } from '../src/webview/lib/impact';
import { evaluateRoute } from '../src/webview/lib/interfaces';
import { busProtocols, protocolNames, withBusTypes } from '../src/webview/lib/protocols';
import { projectRequirements } from '../src/webview/lib/requirements';
import { SCREENS } from '../src/webview/lib/router';
import { timingPaths, untimed } from '../src/webview/lib/timing';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { BusType, Project } from '../src/webview/model/types';
import { setFrame } from './setFrame';
import { byHand, fromFiles, toFiles } from './present';

/** Bus types a project defines itself (#80). */

afterEach(cleanup);
let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const open = (hash: string, project: Project) => {
  window.location.hash = hash;
  return render(<ProjectProvider initial={project}><Spy /><Shell /></ProjectProvider>);
};
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

const M = 'ICD-MSG-NEW';
/** Every figure is made up for the test. */
const OWN: BusType = {
  name: 'House bus', base: 'shared', settings: [{ name: 'Bit rate', value: '1 Mbit/s' }, { name: 'Load limit', value: '40%' }, { name: 'Round', unit: 'ms', value: '5', description: 'Time for every node to send once' }],
  maxPayloadBytes: 16, overheadBits: 72, bitsPerByte: 8, address: { kind: 'number', noun: 'slot', max: 63 }, color: '#c792ea', fill: '#3a3044',
};
const busOf = (p: Project, name = 'NEW-1') => p.buses.find((b) => b.name === name)!;
const own = (p: Project) => p.realizations.find((r) => r.messageId === M)!;
const reload = (p: Project) => named(fromFiles(toFiles(p)));

/** A bus of the type between two LRUs, and a message of two 16-bit numbers at 50 Hz on it. */
function using(t: BusType, frames = true): Project {
  const p = addBusOf(saveBusType(sampleProject(), t), t.name);
  const at = (id: string, role: 'Transmitter' | 'Receiver') => ({ id, uid: role === 'Receiver' ? 'ICD-DEV-0902' : 'ICD-DEV-0901', code: id, title: id, diagram: { x: 0, y: 0 }, ports: [{ name: 'P1', bus: 'NEW-1', role }], ...(role === 'Receiver' ? { sampling: { method: 'zoh', rateHz: 200 } } : {}) });
  const number = (n: number) => ({ id: `ICD-SIG-9${n}`, name: `[Value ${n}]`, type: 'uint' as const, min: 0, max: 65535, range: '0 to 65535', resolution: '1', rateHz: 50, latencyMs: 60 });
  const q: Project = {
    ...byHand(p), devices: [...p.devices, at('TX-9', 'Transmitter'), at('RX-9', 'Receiver')], signals: [...p.signals, number(1), number(2)],
    messages: [...p.messages, { id: M, name: 'New_Message', subsystemId: p.subsystems[0].id, signalIds: ['ICD-SIG-91', 'ICD-SIG-92'], requirements: [] }], roles: { ...p.roles, [M]: { 'TX-9': 'P', 'RX-9': 'S' } },
  };
  return frames ? applyAssignment(q, proposeAssignment(q, M)) : q;
}
/** As the store does it: the edit runs with the bus types of the project it changes. */
function addBusOf(p: Project, protocol: string): Project {
  open('#/buses', p);
  fireEvent.click(screen.getByRole('button', { name: 'Quick add: basics only' }));
  type('Protocol', protocol);
  type('Name', 'NEW-1');
  press('Create bus');
  const made = store.project;
  cleanup();
  return made;
}

describe('defining a bus type', () => {
  it('is done from the panel for a new bus, without a figure being made up', () => {
    open('#/buses', sampleProject());
    press('Quick add: basics only');
    press('New bus type');
    const form = screen.getByRole('form', { name: 'New bus type' });
    expect(document.activeElement).toBe(within(form).getByLabelText('Bus type name'));
    type('Bus type name', 'TTP');
    type('Start from', 'time-triggered');
    press('Add setting');
    type('Name of setting 3', 'Round');
    type('Unit of Round', 'ms');
    type('Description of Round', 'Time for one round');
    expect(within(form).getByText(/Load and delay are not worked out without the overhead of a frame and the bits sent for each payload byte/)).toBeTruthy();
    press('Create bus type');
    expect(store.edits).toBe(1);
    expect(store.project.busTypes).toMatchObject([{ name: 'TTP', base: 'time-triggered', settings: [{ name: 'Bit rate' }, { name: 'Load limit' }, { name: 'Round', unit: 'ms', description: 'Time for one round' }] }]);
    for (const k of ['maxPayloadBytes', 'overheadBits', 'bitsPerByte', 'address']) expect(store.project.busTypes![0]).not.toHaveProperty(k);
    // The new bus starts with it.
    expect((screen.getByLabelText('Protocol') as HTMLSelectElement).value).toBe('TTP');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('TTP-A');
    press('Create bus');
    const bus = busOf(store.project, 'TTP-A');
    expect(bus).toMatchObject({ protocol: 'TTP', kind: 'TTP', settings: [['Bit rate', 'Not set'], ['Round', 'Not set'], ['Load limit', 'Not set']] });
    expect(bus.bitRate).toBeUndefined();
    const about = (l: string) => document.getElementById(screen.getByRole('button', { name: `About ${l}` }).getAttribute('aria-describedby')!)!.textContent;
    expect(about('Round')).toMatch(/Time for one round.*Nothing\. It is only recorded/);
    expect(about('Bit rate')).toMatch(/not worked out until the bus type gives the overhead of a frame and the bits/);
    expect(busLoad(store.project, bus)).toMatchObject({ text: 'Unassessed', unassessed: expect.stringMatching(/Bit rate of TTP-A is not set/) });
    fireEvent.change(screen.getByLabelText('Bit rate'), { target: { value: '2 Mbit/s' } });
    expect(busLoad(store.project, busOf(store.project, 'TTP-A')).unassessed).toMatch(/bus type TTP does not give the overhead of a frame or the bits/);
  });
  it('keeps the name typed for the bus, and chooses the new type in that form', () => {
    open('#/buses', sampleProject());
    const make = (name: string) => { press('New bus type'); type('Bus type name', name); press('Create bus type'); };
    const now = () => ['Protocol', 'Name'].map((l) => (screen.getByLabelText(l) as HTMLInputElement).value);
    press('Quick add: basics only');
    const box = screen.getByLabelText('Name');
    type('Name', 'BACKUP-1');
    make('TTP');
    expect(now()).toEqual(['TTP', 'BACKUP-1']);
    expect(screen.getByLabelText('Name')).toBe(box);
    // Another one while the first is chosen.
    make('SPACEWIRE');
    expect(now()).toEqual(['SPACEWIRE', 'BACKUP-1']);
    // What is chosen by hand afterwards counts.
    type('Protocol', 'CAN');
    press('Create bus');
    expect(busOf(store.project, 'BACKUP-1').protocol).toBe('CAN');
  });
  it('says what is wrong, and saves nothing until it is put right', () => {
    const p = saveBusType(sampleProject(), OWN);
    const read = (change: Partial<ReturnType<typeof newBusType>>) => readBusType(p, { ...newBusType('shared', 'New'), ...change }).problems.join(' ');
    expect(read({})).toBe('');
    expect(read({ name: ' ' })).toMatch(/Give the bus type a name/);
    expect(read({ name: 'can' })).toMatch(/already a bus type CAN/);
    expect(read({ name: 'house BUS' })).toMatch(/already a bus type House bus/);
    expect(read({ overhead: 'some' })).toMatch(/Overhead of a frame: Enter a whole number/);
    expect(read({ maxPayload: '0' })).toMatch(/Largest payload/);
    expect(read({ bitsPerByte: '1' })).toMatch(/from 8 up/);
    expect(read({ address: 'number', max: 'lots' })).toMatch(/Largest ID/);
    expect(read({ settings: [settingDraft({ name: 'Bit rate', value: 'fast' }, true)] })).toMatch(/Bit rate: Enter a speed/);
    expect(read({ settings: [settingDraft({ name: 'Load limit', value: '140%' }, true)] })).toMatch(/Load limit: Enter a percentage/);
    expect(read({ settings: [settingDraft({ name: 'Round', unit: 'ms', value: 'long' })] })).toMatch(/Round: Enter a number in ms/);
    expect(read({ settings: [settingDraft({ name: 'A' }), settingDraft({ name: 'a' }), settingDraft()] })).toMatch(/Give every setting a name.*two settings named a/);
    open('#/buses', p);
    press('Bus types');
    press('Define a bus type');
    press('Create bus type');
    expect(screen.getByRole('alert').textContent).toMatch(/Give the bus type a name/);
    expect(store.edits).toBe(0);
  });
  it('comes back as it was typed when it is edited', () => {
    const p = saveBusType(sampleProject(), OWN);
    expect(readBusType(p, draftOfType(OWN), OWN.name)).toMatchObject({ problems: [], open: [] });
    const { fill: _f, ...rest } = readBusType(p, draftOfType(OWN), OWN.name).type;
    const { fill: _g, ...was } = OWN;
    expect(rest).toEqual(was);
  });
});

describe('a bus of a type the project defines', () => {
  it('is saved with the project, committed and discarded like any other record', () => {
    const p = settled(using(OWN));
    expect(reload(p)).toEqual(p);
    expect(JSON.parse(toFiles(p)['project.json']).busTypes).toEqual([OWN]);
    expect(pendingItems(p).find((i) => i.collection === 'busTypes')).toMatchObject({ changes: [{ after: [OWN] }] });
    // A second one is a record of its own.
    const two = saveBusType({ ...p, committed: { ...p.committed, busTypes: [OWN] } }, { ...OWN, name: 'Other bus' });
    expect(pendingItems(two).find((i) => i.collection === 'busTypes')).toMatchObject({ id: 'Other bus', kind: 'added' });
    // The bus cannot be committed without its type.
    const bus = pendingItems(p).find((i) => i.collection === 'buses')!.changes.map(changeId);
    expect(coupled(p, bus, 'commit').reasons.join()).toMatch(/House bus, which this project does not define/);
    const all = pendingItems(p).flatMap((i) => i.changes.map(changeId));
    expect(commitChanges(p, all, { message: 'x', author: 'y', date: '2026-01-01' }).committed.busTypes).toEqual([OWN]);
    expect(discardChanges(p, all).busTypes).toBeUndefined();
  });
  it('has its load worked out from what the type says', () => {
    const p = using(OWN);
    const [f] = own(p).frames;
    expect(f).toMatchObject({ payloadBytes: 4, rateHz: 50 });
    // (72 + 4 × 8) bits, 50 times a second, at 1 Mbit/s.
    expect(busLoad(p, busOf(p))).toMatchObject({ bitsPerSecond: 5200, pct: 0.52, over: false });
    expect(busOf(p)).toMatchObject({ kind: 'House bus, 1 Mbit/s', bitRate: 1_000_000, loadLimitPct: 40, color: OWN.color, fill: OWN.fill });
    // Alone on the bus, so it waits for nothing.
    expect(busBounds(p, busOf(p)).get(f.id)).toEqual({ status: 'bounded', ms: 0.104 });
    expect(timingPaths(p).filter((t) => t.message.id === M)).toHaveLength(2);
    expect(runChecks(p).findings.filter((x) => x.item.includes('NEW-1') || x.item.includes(own(p).id))).toEqual([]);
  });
  it('is judged by its limits', () => {
    const p = using(OWN);
    const [f] = own(p).frames;
    const errors = (q: Project) => runChecks(q).findings.filter((x) => x.level === 'Error').map((x) => x.text).join(' ');
    expect(errors(setFrame(p, f.id, { payloadBytes: 17 }))).toMatch(/Payload is 17 bytes, but a House bus frame carries at most 16/);
    expect(errors(setFrameAddress(p, f.id, '64'))).toMatch(/Slot 64 is above the largest value, 0x3F/);
    expect(errors(setFrameAddress(p, f.id, '63'))).not.toMatch(/[Ss]lot/);
    expect(generateHeader(setFrameAddress(p, f.id, '63'), 'NEW-1', 'c', 'values')).toMatchObject({ ready: true, context: { messages: [{ id: '63' }] } });
  });
  it.each(['text', 'none'] as const)('gets no header when its frames are told apart by %s', (kind) => {
    const p = using({ ...OWN, address: { kind } });
    const q = kind === 'text' ? setFrameAddress(p, own(p).frames[0].id, 'Left door') : p;
    expect(generateHeader(q, 'NEW-1', 'c', 'values')).toMatchObject({ ready: false, context: { messages: [] } });
    const said = runChecks(q);
    expect(said.findings.filter((x) => x.item.includes(own(q).id))).toEqual([]);
    expect(said.unassessed.filter((x) => /no frame ID|IDs of its frames/.test(x.text) && x.item === 'NEW-1')).toEqual([]);
  });
  it('has no figure where the type leaves something open, and says why', () => {
    const { overheadBits: _o, address: _a, maxPayloadBytes: _m, ...bare } = OWN;
    const p = using(OWN);
    const q = saveBusType(p, bare, OWN.name);
    expect(busLoad(q, busOf(q))).toMatchObject({ text: 'Unassessed', pct: 0 });
    expect(timingPaths(q).filter((t) => t.message.id === M)).toEqual([]);
    expect(untimed(q).filter((x) => x.realization.messageId === M).map((x) => x.reason)[0]).toMatch(/does not give the overhead of a frame$/);
    const checks = runChecks(q);
    expect(checks.unassessed.map((x) => x.text).join(' ')).toMatch(/House bus does not say how frames are addressed/);
    for (const rule of ['Every bus is under its load limit', 'Every frame ID set is valid and used once', 'Every signal with an end-to-end limit is proven to arrive in time']) expect(checks.passing).not.toContain(rule);
    expect(proposeAssignment(using(bare, false), M).empty).toMatch(/House bus does not say how large a payload can be/);
  });
  it('has no delay when a schedule decides and nobody described it, though its load is known', () => {
    const p = using({ ...OWN, base: 'time-triggered' });
    expect(busLoad(p, busOf(p)).pct).toBeCloseTo(0.52);
    expect(timingPaths(p).filter((t) => t.message.id === M)).toEqual([]);
    expect(untimed(p).find((x) => x.realization.messageId === M)!.reason).toMatch(/wait for their place in a schedule, which the bus type does not describe/);
  });
  it('is offered for ports and routes, and drawn on every screen', () => {
    const p = using(OWN);
    const port = (id: string, direction: 'Transmit' | 'Receive') => ({ id, name: id, ports: [{ id: 'P1', protocol: 'House bus', direction, rates: [1_000_000] }] });
    const typed: Project = { ...p, deviceTypes: [port('T-TX', 'Transmit'), port('T-RX', 'Receive')], devices: p.devices.map((d) => (d.id === 'TX-9' || d.id === 'RX-9' ? { ...d, typeId: d.id === 'TX-9' ? 'T-TX' : 'T-RX', ports: [{ ...d.ports[0], portId: 'P1' }] } : d)) };
    expect(evaluateRoute(typed, M, 'RX-9').status).toBe('Realized');
    open('#/devices/TX-9', typed);
    press('Edit this type');
    const choice = screen.getByLabelText('Protocol of P1') as HTMLSelectElement;
    expect(choice.value).toBe('House bus');
    expect([...choice.options].map((o) => o.value)).toEqual(protocolNames());
    cleanup();
    open('#/topology', typed);
    expect(screen.getAllByText(/House bus/).length).toBeGreaterThan(0);
    cleanup();
    for (const { id } of SCREENS) {
      const { container } = open(`#/${id}`, typed);
      expect(container.querySelector('h1'), id).toBeTruthy();
      cleanup();
    }
  });
  it('is gone from the lists when another project is opened', () => {
    open('#/buses', using(OWN));
    expect(busProtocols()).toContain('House bus');
    cleanup();
    open('#/buses', sampleProject());
    expect(busProtocols()).not.toContain('House bus');
  });
});

describe('a type that follows a protocol', () => {
  const LIKE: BusType = { name: 'Cabin CAN', base: 'CAN', settings: [{ name: 'Bit rate', value: '250 kbit/s' }, { name: 'Zone' }], color: '#6cb0ff', fill: '#243a55' };
  it('has the figures of that protocol, and says so', () => {
    const p = using(LIKE);
    const bus = busOf(p);
    expect(bus).toMatchObject({ kind: 'Cabin CAN, 250 kbit/s', bitRate: 250_000 });
    expect(bus.settings.map(([l]) => l)).toEqual(['Bit rate', 'Identifier length', 'Variant', 'Sample point', 'Termination', 'Zone', 'Load limit']);
    const asCan: Project = { ...p, buses: p.buses.map((b) => (b === bus ? { ...b, protocol: 'CAN' } : b)) };
    expect(busLoad(p, bus).pct).toBeGreaterThan(0);
    expect(busLoad(p, bus)).toEqual(busLoad(asCan, busOf(asCan)));
    expect(busBounds(p, bus)).toEqual(busBounds(asCan, busOf(asCan)));
    const { container } = open('#/buses/NEW-1', p);
    expect(container.textContent).toMatch(/Worked out as CAN\. Assumes 11-bit identifiers/);
  });
  it('does not take the ports of that protocol', () => {
    const p = using(LIKE);
    const q: Project = { ...p, deviceTypes: [{ id: 'T', name: 'T', ports: [{ id: 'P1', protocol: 'CAN', direction: 'Receive' }] }], devices: p.devices.map((d) => (d.id === 'RX-9' ? { ...d, typeId: 'T', ports: [{ ...d.ports[0], portId: 'P1' }] } : d)) };
    expect(evaluateRoute(q, M, 'RX-9').status).not.toBe('Realized');
  });
});

describe('changing and deleting a type', () => {
  it('takes the buses and ports along when it is renamed, and keeps what they hold', () => {
    const p = { ...using(OWN), deviceTypes: [{ id: 'T', name: 'T', ports: [{ id: 'P1', protocol: 'House bus' }] }] };
    const q = saveBusType(p, { ...OWN, name: 'Cabin bus', color: '#112233', settings: [...OWN.settings, { name: 'Nodes', value: '8' }] }, 'House bus');
    expect(busOf(q)).toMatchObject({ protocol: 'Cabin bus', kind: 'Cabin bus, 1 Mbit/s', color: '#112233', bitRate: 1_000_000 });
    expect(busOf(q).settings).toEqual([['Bit rate', '1 Mbit/s'], ['Round', '5 ms'], ['Nodes', '8'], ['Load limit', '40%']]);
    expect(q.deviceTypes![0].ports[0].protocol).toBe('Cabin bus');
    expect(referenceProblems(q)).toEqual(referenceProblems(sampleProject()));
  });
  it('is refused while a bus or a port has it', () => {
    const p = using(OWN);
    expect(removeBusType(p, OWN.name)).toBe(p);
    const ports: Project = { ...saveBusType(sampleProject(), OWN), deviceTypes: [{ id: 'T', name: 'T', ports: [{ id: 'P1', protocol: 'House bus' }] }] };
    expect(busTypeInUse(ports, OWN.name)).toEqual(['1 port of LRU types has it']);
    expect(removeBusType(ports, OWN.name)).toBe(ports);
    open('#/buses', p);
    press('Bus types');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Delete House bus' }).disabled).toBe(true);
    expect(screen.getByRole('table', { name: 'Bus types' }).textContent).toMatch(/NEW-1 has it/);
    cleanup();
    open('#/buses', saveBusType(sampleProject(), OWN));
    press('Bus types');
    press('Delete House bus');
    expect(store.project.busTypes).toBeUndefined();
  });
  it('shows the effect on load, each version by its own rules', () => {
    const before = settled(using(OWN));
    const p: Project = saveBusType({ ...before, committed: designOf(stored(before)) }, { ...OWN, overheadBits: 1072 }, OWN.name);
    const items = pendingItems(p);
    expect(items.map((i) => i.collection)).toEqual(['busTypes']);
    const { rows } = impactOf(p, items);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]).toMatchObject({ before: { loadText: '0.5%' }, after: { loadText: '5.5%' }, natures: ['Rate and timing'] });
  });
});

describe('a type nobody here knows', () => {
  /** As a newer version, or someone who left the definition out, would have written it. */
  const files = () => { const { busTypes: _gone, ...p } = using(OWN); return toFiles({ ...p, committed: { ...p.committed }, deviceTypes: [{ id: 'T', name: 'T', ports: [{ id: 'P1', protocol: 'House bus' }] }] }); };
  it('opens, is written back as it was, and is listed in Checks', () => {
    const had = files();
    const p = named(fromFiles(had));
    expect(toFiles(p)).toEqual(had);
    expect(busOf(p)).toMatchObject({ protocol: 'House bus', kind: 'House bus, 1 Mbit/s', bitRate: 1_000_000 });
    expect(busLoad(p, busOf(p)).unassessed).toBe('House bus is an unknown bus type');
    expect(timingPaths(p).filter((t) => t.message.id === M)).toEqual([]);
    expect(projectRequirements(p)).toBeTruthy();
    expect(referenceProblems(p).filter((x) => /House bus/.test(x.text)).map((x) => x.item)).toEqual(['NEW-1', 'T P1']);
    for (const { id } of SCREENS) {
      const { container } = open(`#/${id}`, p);
      expect(container.querySelector('h1'), id).toBeTruthy();
      cleanup();
    }
  });
  it('is shown as unknown, and loses nothing when it is looked at or something else is edited', () => {
    const p = named(fromFiles(files()));
    open('#/buses/NEW-1', p);
    expect(screen.getByText(/House bus is an unknown bus type\. It may come from a newer version/)).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Bit rate' }).disabled).toBe(true);
    store.update((q) => setBusSetting(q, 'CAN-A', 'Load limit', '45%'));
    expect(busOf(store.project)).toBe(busOf(p));
    cleanup();
    open('#/devices', p);
    press('LRU types');
    press('Edit T');
    expect((screen.getByLabelText('Protocol of P1') as HTMLSelectElement).value).toBe('House bus');
    expect((screen.getByLabelText('Protocol of P1') as HTMLSelectElement).selectedOptions[0].textContent).toBe('House bus (unknown type)');
  });
  it('can be defined from the bus, which keeps its settings and its rate', () => {
    const p = named(fromFiles(files()));
    open('#/buses/NEW-1', p);
    press('Define House bus');
    type('Overhead of a frame, bits', '72');
    type('Bits for each payload byte', '8');
    press('Create bus type');
    expect(busOf(store.project)).toMatchObject({ settings: busOf(p).settings, bitRate: 1_000_000, loadLimitPct: 40 });
    expect(busLoad(store.project, busOf(store.project)).pct).toBeCloseTo(0.52);
    expect(draftForUnknown(p, 'House bus').settings.map((s) => s.name)).toEqual(['Bit rate', 'Load limit', 'Round']);
  });
  it('follows a protocol of a newer version, and says that it cannot be worked out here', () => {
    const p = saveBusType(sampleProject(), { ...OWN, base: 'CAN XL' });
    const q = reload({ ...p, buses: [...p.buses, { ...p.buses[0], name: 'NEW-1', id: 'ICD-BUS-0099', protocol: 'House bus' }] });
    expect(q.busTypes![0].base).toBe('CAN XL');
    expect(busLoad(q, busOf(q)).unassessed).toMatch(/follows CAN XL, which this version does not know/);
  });
});

describe('the "?" beside a setting of such a type', () => {
  const hint = (t: BusType, label: string) => withBusTypes([t], () => settingHint(t.name, label));
  it('shows what the type says about it, and says so when it says nothing', () => {
    expect(hint(OWN, 'Round')).toMatchObject({ title: 'Round', text: 'Time for every node to send once', changes: expect.stringMatching(/^Nothing\./) });
    expect(hint({ ...OWN, settings: [{ name: 'Nodes' }] }, 'Nodes').text).toBe('The bus type House bus does not describe this setting.');
    expect(hint(OWN, 'Cable colour').text).toMatch(/came with the data/);
  });
  it('puts the type\'s own words before those of the protocol it follows, and keeps what the setting changes', () => {
    const like = (description?: string): BusType => ({ ...OWN, base: 'CAN', settings: [{ name: 'Bit rate', value: '250 kbit/s', ...(description ? { description } : {}) }] });
    const can = withBusTypes(undefined, () => settingHint('CAN', 'Bit rate'));
    expect(hint(like(), 'Bit rate')).toEqual(can);
    expect(hint(like('Fixed in the cabin'), 'Bit rate')).toEqual({ ...can, text: 'Fixed in the cabin' });
  });
});

describe('what is needed and sent, on such a bus', () => {
  const S = 'ICD-SIG-91';
  const rows = (p: Project) => { const s = p.signals.find((x) => x.id === S)!; const [d] = deliveriesOf(p, M, s); return [...d.rows, latencyRow(timingPaths(p), s, d, untimed(p))]; };
  const row = (p: Project, key: string) => rows(p).find((x) => x?.key === key);
  const show = (p: Project) => {
    open(`#/messages/${M}`, p);
    press('Edit [Value 1]');
    return within(screen.getByRole('group', { name: /^Sent on NEW-1/ }));
  };
  it('shows every value when the type says enough', () => {
    const p = using(OWN);
    expect(rows(p).map((x) => [x?.key, x?.sent !== undefined])).toEqual([['rate', true], ['range', true], ['resolution', true], ['error', true], ['latency', true]]);
    expect(show(p).queryByText('Not known')).toBeNull();
  });
  it.each([
    ['the overhead is not given', { ...OWN, overheadBits: undefined }, /Not worked out: The bus type House bus does not give the overhead of a frame\./],
    ['the schedule is not described', { ...OWN, base: 'time-triggered' }, /Not worked out: .*schedule, which the bus type does not describe\./],
  ])('says that the arrival is not known when %s', (_what, t, why) => {
    const p = using(OWN);
    const q = saveBusType(p, Object.fromEntries(Object.entries({ ...t, settings: OWN.settings }).filter(([, v]) => v !== undefined)) as unknown as BusType, OWN.name) as Project;
    const base = { ...q, busTypes: q.busTypes!.map((x) => ({ ...x, base: t.base })) };
    expect(row(base, 'latency')).toMatchObject({ verdict: 'unknown', text: expect.stringMatching(why) });
    expect(row(base, 'latency')).not.toHaveProperty('sent');
    const on = show(base);
    expect(within(on.getByRole('row', { name: /Slowest arrival/ })).getByText('Not known')).toBeTruthy();
    press(on.getByRole('button', { name: /^Change what is sent on/ }).getAttribute('aria-label')!);
    type('Send rate (Hz)', '100');
    expect(screen.getByRole('group', { name: 'Result of the change' }).textContent).toMatch(/There is no proven figure for this frame/);
  });
  it('says so for a type nobody here knows', () => {
    const { busTypes: _gone, ...p } = using(OWN);
    expect(row(p, 'latency')?.text).toBe('Not worked out: House bus is an unknown bus type.');
    expect(row(p, 'rate')?.sent).toBe('50 Hz');
  });
  it('asks for the byte order when a layout is started, because the type does not give one', () => {
    const p = using(OWN);
    const f = own(p).frames[0].id;
    const bare: Project = { ...byHand(p), realizations: p.realizations.map((r) => (r.messageId !== M ? r : { ...r, frames: r.frames.map(({ layout: _l, code: _c, ...x }) => x) })) };
    withBusTypes(p.busTypes, () => {
      expect(shapeOf(bare, f, S)).toMatchObject({ asksOrder: true, startsLayout: true });
      const draft = { ...sentOf(bare, f, S)!, place: true };
      expect(editSent(bare, f, S, draft).problems.byteOrder).toMatch(/Choose the byte order/);
      const done = editSent(bare, f, S, { ...draft, byteOrder: 'big' });
      expect(done.problems).toEqual({});
      const frame = own(done.project).frames[0];
      expect(frame.layout).toMatchObject({ byteOrder: 'big', bitNumbering: 'msb0' });
      expect(frameRows(p.signals.find((x) => x.id === S)!, frame).every((x) => x.sent)).toBe(true);
    });
  });
  it('holds a type that follows ARINC 429 to the data bits of a word', () => {
    const p = saveBusType(sampleProject(), { name: 'House 429', base: 'ARINC 429', settings: [], color: '#112233', fill: '#112233' });
    const q: Project = { ...p, buses: p.buses.map((b) => (b.protocol === 'ARINC 429' ? { ...b, protocol: 'House 429' } : b)) };
    const [r, s] = ['ICD-PHY-0302-F1', 'ICD-SIG-0611'];
    const as = (x: Project) => withBusTypes(x.busTypes, () => { const d = { ...sentOf(x, r, s)!, width: '17' }; const e = editSent(x, r, s, d); return [shapeOf(x, r, s), e.problems, e.offers, e.project.realizations]; });
    expect(as(q)).toEqual(as(p));
  });
});
