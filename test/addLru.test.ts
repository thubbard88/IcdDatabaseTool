import { describe, expect, it } from 'vitest';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named } from '../src/storage/names';
import { referenceProblems } from '../src/storage/validate';
import {
  applyLru, blankPort, confirmLru, deviceProblems, editsOf, lruStates, newLru, NEW_TYPE, portChoices, portLike, portProblems, problemsByStep, rebaseLru, reviewLru, timingInputs, typeOfDraft, wiringProblems, withCopy,
  type LruDraft, type PortForm,
} from '../src/webview/lib/addLru';
import { addBus } from '../src/webview/lib/busEdit';
import { deviceRows } from '../src/webview/lib/deviceCatalogue';
import { addDevice } from '../src/webview/lib/deviceEdit';
import { deleteSubsystem, subsystemUses } from '../src/webview/lib/editMessage';
import { unstage, withStaged } from '../src/webview/lib/guided/hardware';
import { saveType } from '../src/webview/lib/interfaces';
import { ADC, FCC, hardware } from './addSignalFixture';
import type { Project } from '../src/webview/model/types';

/* Issue #135: a new LRU, the hardware it is, and what its ports are wired to. */

const port = (key: string, part: Partial<PortForm>): PortForm => ({ ...blankPort([]), key, protocol: 'CAN', ...part });
const CAN1 = port('#1', { id: 'CAN1', variant: 'CAN 2.0B', direction: 'Bidirectional', rates: '250, 500 kbit/s', connectorPins: 'J1 / 1-2' });
const CAN2 = port('#2', { id: 'CAN2', variant: 'CAN 2.0B', direction: 'Receive', rates: '500 kbit/s', connectorPins: 'J1 / 3-4', capacity: '32' });

/** A new device of a new type with two CAN ports, the second of which can only receive. */
function heater(p: Project, change: Partial<LruDraft> = {}): LruDraft {
  const d = newLru(p, { name: 'HMU-1' });
  return {
    ...d, device: { ...d.device, title: 'Heater monitor', subsystem: 'air' }, typeId: NEW_TYPE, type: { name: 'Heater monitor unit', manufacturer: 'Acme', partNumber: 'HM-10', revision: 'A' },
    ports: [CAN1, CAN2], sampling: { rateHz: '50', method: 'zoh' }, ...change,
  };
}
const installed = (p: Project, typeId: string, name: string, wires: LruDraft['wires'] = {}): LruDraft => {
  const d = newLru(p, { name, typeId });
  return { ...d, device: { ...d.device, title: 'One more' }, wires };
};
const apply = (p: Project, d: LruDraft): Project => {
  const got = applyLru(true, p, d, reviewLru(p, d).evidence);
  if (!got.ok) throw new Error(got.text);
  return got.project;
};
const texts = (p: Project, d: LruDraft) => Object.values(problemsByStep(p, d)).flat().map((x) => x.text);
const reopened = (p: Project) => named(fromFiles(toFiles(p)));

describe('the device that is made', () => {
  it('has the promised IDs, its type and its ports, and is the same after saving and opening', () => {
    const p = hardware();
    const d = heater(p, { wires: { '#1': 'CAN-B' } });
    expect(texts(p, d)).toEqual([]);
    const q = apply(p, d);
    const made = q.devices.find((x) => x.id === 'HMU-1')!;
    expect(made).toMatchObject({ uid: d.ids.device, title: 'Heater monitor', subsystemId: 'air', typeId: d.ids.type, sampling: { rateHz: 50, method: 'zoh' } });
    expect(made.ports.map((x) => [x.name, x.bus])).toEqual([['CAN1', 'CAN-B']]);
    expect(q.deviceTypes!.find((t) => t.id === d.ids.type)).toEqual({
      id: d.ids.type, name: 'Heater monitor unit', manufacturer: 'Acme', partNumber: 'HM-10', revision: 'A',
      ports: [
        { id: 'CAN1', protocol: 'CAN', variant: 'CAN 2.0B', direction: 'Bidirectional', rates: [250_000, 500_000], connectorPins: 'J1 / 1-2' },
        { id: 'CAN2', protocol: 'CAN', variant: 'CAN 2.0B', direction: 'Receive', rates: [500_000], connectorPins: 'J1 / 3-4', capacity: 32 },
      ],
    });
    // Opening adds what requirement IDs are made of, as it does for every new device.
    expect(reopened(q)).toEqual({ ...q, devices: q.devices.map((x) => (x.id === 'HMU-1' ? { ...x, code: 'HMU-1' } : x)) });
    expect(referenceProblems(q)).toEqual(referenceProblems(p));
  });
  it('leaves every other device, type and bus as it was', () => {
    const p = hardware();
    const before = JSON.stringify(p);
    const q = apply(p, installed(p, FCC.id, 'FCC-C', { CAN1: 'CAN-B' }));
    expect(q.devices.slice(0, -1)).toEqual(p.devices);
    expect(q.deviceTypes).toEqual(p.deviceTypes);
    expect(q.buses).toEqual(p.buses);
    expect(JSON.stringify(p)).toBe(before);
  });
  it('is one of two of the same type, each wired on its own', () => {
    let p = addBus(hardware(), 'CAN-C', 'CAN');
    p = apply(p, installed(p, FCC.id, 'FCC-C', { CAN1: 'CAN-B' }));
    p = reopened(p);
    const first = p.devices.at(-1)!;
    p = reopened(apply(p, installed(p, FCC.id, 'FCC-D', { CAN2: 'CAN-C' })));
    const wiring = (id: string) => p.devices.find((x) => x.id === id)!.ports.map((x) => [x.name, x.bus]);
    expect([wiring('FCC-C'), wiring('FCC-D')]).toEqual([[['CAN1', 'CAN-B']], [['CAN2', 'CAN-C']]]);
    expect(p.devices.find((x) => x.id === 'FCC-C')).toEqual(first);
    expect(p.deviceTypes!.filter((t) => t.id === FCC.id)).toHaveLength(1);
  });
  it('keeps a part number of its own only where the type gives none', () => {
    const p = hardware();
    const own = (typeId: string, name: string) => { const d = installed(p, typeId, name); return apply(p, { ...d, device: { ...d.device, hardwarePart: 'X-1' } }).devices.at(-1)!.hardwarePart; };
    expect([own(ADC.id, 'ADC-9'), own(FCC.id, 'FCC-9')]).toEqual(['X-1', undefined]);
  });
  it('can bring a new subsystem', () => {
    const p = hardware();
    const d = heater(p);
    const q = apply(p, { ...d, device: { ...d.device, subsystem: '+', newSubsystem: 'Ice protection' } });
    expect(q.subsystems.at(-1)).toEqual({ id: 'ice-protection', name: 'Ice protection' });
    expect(q.devices.at(-1)!.subsystemId).toBe('ice-protection');
    expect(texts(p, { ...d, device: { ...d.device, subsystem: '+', newSubsystem: p.subsystems[0].name } })).toHaveLength(1);
  });
});

describe('what is refused', () => {
  const p = hardware();
  it('a name that is taken, and a type nobody chose', () => {
    expect(deviceProblems(p, newLru(p, { name: 'fcc-a' })).map((x) => x.field)).toEqual(['name', 'title', 'typeId']);
  });
  it('a type that is defined already', () => {
    const d = heater(p, { type: { name: FCC.name, manufacturer: '', partNumber: FCC.partNumber!, revision: FCC.revision! } });
    expect(deviceProblems(p, d).map((x) => x.text)).toEqual([expect.stringMatching(/already defined/)]);
  });
  it('two ports of one name, whatever the case, and a port without one', () => {
    const d = heater(p, { ports: [CAN1, port('#2', { id: 'can1' }), port('#3', {})] });
    expect(portProblems(d).map((x) => [x.field, x.text])).toEqual([['port-#2-id', 'More than one port is called CAN1. Give each its own ID.'], ['port-#3-id', 'Port 3 needs an ID, such as CAN1.']]);
    expect(applyLru(true, p, d).ok).toBe(false);
  });
  it('rates and limits that cannot be read', () => {
    const d = heater(p, { ports: [{ ...CAN1, rates: 'fast', capacity: '1.5' }] });
    expect(portProblems(d).map((x) => x.field)).toEqual(['port-#1-rates', 'port-#1-capacity']);
    expect(portProblems(heater(p, { ports: [] }))).toHaveLength(1);
  });
  it('a bus of another protocol, and a rate the port does not have', () => {
    const a429 = p.buses.find((b) => b.protocol === 'ARINC 429')!.name;
    expect(wiringProblems(p, heater(p, { wires: { '#1': a429 } }))).toHaveLength(1);
    const slow = heater(p, { ports: [{ ...CAN1, rates: '125 kbit/s' }], wires: { '#1': 'CAN-B' } });
    expect(wiringProblems(p, slow).map((x) => x.field)).toEqual(['wire-#1']);
    expect(portChoices(p, slow)[0].buses.find((b) => b.bus === 'CAN-B')!.why).toBeTruthy();
  });
  it('a second transmitter on a link that takes one', () => {
    const link = p.buses.find((b) => b.protocol === 'ARINC 429')!.name;
    const tx = heater(p, { ports: [port('#1', { id: 'TX1', protocol: 'ARINC 429', direction: 'Transmit' })], wires: { '#1': link } });
    const rx = heater(p, { ports: [port('#1', { id: 'RX1', protocol: 'ARINC 429', direction: 'Receive' })], wires: { '#1': link } });
    expect(wiringProblems(p, tx)).toHaveLength(1);
    expect(wiringProblems(p, rx)).toEqual([]);
  });
  it('two wires on the same connector pins', () => {
    const q = addBus(p, 'CAN-C', 'CAN');
    const d = heater(q, { ports: [CAN1, { ...CAN2, connectorPins: 'J1 / 2-3' }], wires: { '#1': 'CAN-B', '#2': 'CAN-C' } });
    expect(wiringProblems(q, d).map((x) => x.text)).toEqual([expect.stringMatching(/connector pin J1 2/)]);
  });
});

describe('the review', () => {
  it('names the first type of a project as added', () => {
    const { deviceTypes: _none, ...rest } = hardware();
    const p = { ...rest, devices: rest.devices.map(({ typeId: _type, ...d }) => ({ ...d, ports: d.ports.map(({ portId: _port, ...x }) => x) })) } as Project;
    const items = reviewLru(p, heater(p)).items;
    expect(items.map((i) => [i.collection, i.kind, i.name])).toEqual(expect.arrayContaining([['deviceTypes', 'added', 'Heater monitor unit'], ['devices', 'added', 'HMU-1']]));
    expect(items).toHaveLength(2);
  });
});

describe('what is not known', () => {
  const p = hardware();
  it('stays unknown: no rate, no direction, no zero', () => {
    const d = heater(p, { ports: [port('#1', { id: 'CAN1' })], sampling: { rateHz: '', method: '' }, wires: { '#1': 'CAN-B' } });
    expect(typeOfDraft(p, d)!.ports).toEqual([{ id: 'CAN1', protocol: 'CAN' }]);
    expect(timingInputs(p, d).map((x) => x.known)).toEqual([false, false]);
    expect(timingInputs(p, d)[0].value).toBe('Not known');
    const q = apply(p, d);
    expect(q.devices.at(-1)!.sampling).toBeUndefined();
    expect(reviewLru(p, d).ports[0].open).toEqual(expect.arrayContaining(['direction', 'supported rates']));
    expect(texts(p, { ...d, sampling: { rateHz: '0', method: '' } })).toHaveLength(1);
  });
});

describe('the draft', () => {
  it('asks to confirm the wiring again when the ports of the type changed under it', () => {
    const p = hardware();
    const d = installed(p, FCC.id, 'FCC-C', { CAN1: 'CAN-B' });
    const so = ([1, 2, 3] as const).reduce((a, step) => confirmLru(p, d, step, a), {});
    expect(lruStates(p, d, so)[4].open).toBe(true);
    const q = saveType(p, { ...FCC, ports: [FCC.ports[1]] });
    const { draft, notes } = rebaseLru(q, d);
    const states = lruStates(q, draft, so);
    expect([states[2].changed, states[3].changed]).toEqual([['the ports of the type'], ['the ports']]);
    expect(notes).toEqual([expect.stringMatching(/no port CAN1 any more\. It was to be wired to CAN-B/)]);
    expect(draft.wires).toEqual({});
  });
  it('gets new IDs when its own were taken, and says so', () => {
    const p = hardware();
    const d = heater(p);
    const q = addDevice(p, 'OTHER', 'Other', undefined, { uid: d.ids.device });
    expect(q.devices.at(-1)!.uid).toBe(d.ids.device);
    const { draft, notes } = rebaseLru(q, d);
    expect(draft.ids.device).not.toBe(d.ids.device);
    expect(notes).toHaveLength(1);
    expect(apply(q, draft).devices.at(-1)!.uid).toBe(draft.ids.device);
  });
  it('is refused when the project is not the one it was checked against', () => {
    const p = hardware();
    expect(applyLru(false, p, heater(p)).ok).toBe(false);
  });
  it('starts a new type as a copy, without touching the first', () => {
    const p = hardware();
    const d = withCopy(installed(p, FCC.id, 'FCC-C', { CAN2: 'CAN-B' }), FCC);
    expect(d.wires).toEqual({ '#2': 'CAN-B' });
    expect(typeOfDraft(p, d)!.ports).toEqual(FCC.ports);
    const q = apply(p, { ...d, type: { ...d.type, revision: 'C' } });
    expect(q.deviceTypes!.find((t) => t.id === FCC.id)).toEqual(FCC);
    expect(q.devices.at(-1)!.typeId).toBe(d.ids.type);
  });
  it('repeats a port without its ID and pins', () => {
    expect(portLike([CAN1, CAN2], CAN2)).toMatchObject({ key: '#3', id: '', connectorPins: '', direction: 'Receive', capacity: '32' });
  });
});

describe('the edits staged for another draft', () => {
  it('make the same device, and go away together', () => {
    const p = hardware();
    const d = heater(p, { wires: { '#1': 'CAN-B' } });
    const edits = editsOf(p, { ...d, device: { ...d.device, subsystem: '+', newSubsystem: 'Ice protection' } });
    expect(edits.map((e) => e.kind)).toEqual(['subsystem', 'type', 'device', 'sampling', 'wire']);
    expect(withStaged(p, edits).problems).toEqual([]);
    expect(unstage(p, edits, 2)).toEqual([]);
  });
  it('never replace a type that took the ID in the meantime', () => {
    const p = hardware();
    const d = heater(p);
    const q = saveType(p, { id: d.ids.type, name: 'Other box', ports: [] });
    const got = withStaged(q, editsOf(p, d));
    expect(got.problems[0].text).toMatch(/is taken now/);
    expect(got.project.deviceTypes!.at(-1)!.name).toBe('Other box');
  });
});

describe('the subsystem of a device', () => {
  it('has to exist, is found by a search, and is not deleted while it is used', () => {
    const p = hardware();
    const q = apply(p, heater(p, { device: { ...heater(p).device, subsystem: '+', newSubsystem: 'Ice protection' } }));
    expect(subsystemUses(q, 'ice-protection')).toEqual({ messages: 0, devices: 1 });
    expect(deleteSubsystem(q, 'ice-protection')).toBe(q);
    expect(deviceRows(q, []).filter((r) => JSON.stringify(r).toLowerCase().includes('ice protection')).map((r) => r.device.id)).toEqual(['HMU-1']);
    const broken = { ...q, subsystems: q.subsystems.filter((s) => s.id !== 'ice-protection') };
    expect(referenceProblems(broken).length).toBe(referenceProblems(q).length + 1);
  });
});
