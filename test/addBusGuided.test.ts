import { describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { referenceProblems } from '../src/storage/validate';
import {
  applyBus, busStates, confirmBus, connected, definedElsewhere, deviceOptions, editsOf, freePorts, looseEnds, newBus, problemsByStep, rebaseBus, reviewBus, takeBack, takeMade, unavailable, withProtocol,
  type BusDraft, type Wire,
} from '../src/webview/lib/addBus';
import { busWanted, checkRoutes } from '../src/webview/lib/addSignalRoutes';
import { newLru, takeBack as lruTakeBack, takeBus, wiringProblems, editsOf as lruEdits, type LruDraft } from '../src/webview/lib/addLru';
import { addBus } from '../src/webview/lib/busEdit';
import { busLoad } from '../src/webview/lib/busLoad';
import { withStaged } from '../src/webview/lib/guided/hardware';
import { installType, saveType } from '../src/webview/lib/interfaces';
import { endpointsOf } from '../src/webview/lib/ports';
import { devicesOn } from '../src/webview/lib/routing';
import { topology } from '../src/webview/lib/topology';
import type { DeviceType, Project } from '../src/webview/model/types';
import { ADC, FCC, hardware, logical } from './addSignalFixture';
import { fromFiles, toFiles, byHand } from './present';

/* Issue #136: a new bus, its settings, and the free ports that are wired to it. */

const reopened = (p: Project) => named(fromFiles(toFiles(p)));
const apply = (p: Project, d: BusDraft): Project => {
  const got = applyBus(true, p, d, reviewBus(p, d).evidence);
  if (!got.ok) throw new Error(got.text);
  return got.project;
};
const wire = (device: string, port: string): Wire => ({ device, port });
const texts = (p: Project, d: BusDraft) => Object.values(problemsByStep(p, d)).flat().map((x) => x.text);
const ports = (p: Project, d: BusDraft, device: string) => deviceOptions(p, d).find((x) => x.device.id === device)!;

/** ADC-1, FCC-A and FCC-B with every port free, and a unit with RS-422 and ARINC 429 ports in two of them. */
const BOX: DeviceType = {
  id: 'ICD-LRU-0009', name: 'Box', ports: [
    { id: 'TX1', protocol: 'ARINC 429', direction: 'Transmit', rates: [100_000] }, { id: 'RX1', protocol: 'ARINC 429', direction: 'Receive', rates: [100_000] },
    { id: 'S1', protocol: 'RS-422', direction: 'Bidirectional', rates: [115_200] },
  ],
};
function free(): Project {
  let p = hardware({ without: ['ADC-1', 'FCC-A', 'FCC-B'] });
  p = saveType(p, BOX);
  for (const id of ['BOX-1', 'BOX-2']) p = installType(named(fromFiles(toFiles({ ...p, devices: [...p.devices, { id, title: id, ports: [], diagram: { x: 0, y: 0 } }] }))), id, BOX.id);
  return p;
}

describe('a CAN bus', () => {
  const p = free();
  const d: BusDraft = { ...newBus(p), wires: [wire('ADC-1', 'CAN2'), wire('FCC-A', 'CAN2')] };
  it('is made with its connections, and Topology and Devices agree on them after saving and opening', () => {
    expect(texts(p, d)).toEqual([]);
    const q = reopened(apply(p, d));
    const bus = q.buses.find((b) => b.id === d.id)!;
    expect(bus).toMatchObject({ name: d.name, protocol: 'CAN', bitRate: 500_000 });
    const onDevices = q.devices.filter((x) => endpointsOf(q, x).some((e) => e.bus === bus.name)).map((x) => x.id);
    expect(onDevices).toEqual(['ADC-1', 'FCC-A']);
    expect(topology(q).entries.find((e) => e.bus === bus.name)!.devices).toEqual(onDevices);
    expect(devicesOn(q, bus.name).map((x) => x.id)).toEqual(onDevices);
    expect(referenceProblems(q)).toEqual(referenceProblems(p));
  });
  it('changes nothing but the devices it connects', () => {
    const q = apply(p, d);
    expect(q.devices.filter((x) => !['ADC-1', 'FCC-A'].includes(x.id))).toEqual(p.devices.filter((x) => !['ADC-1', 'FCC-A'].includes(x.id)));
    expect(q.deviceTypes).toEqual(p.deviceTypes);
    expect(q.buses.slice(0, -1)).toEqual(p.buses);
  });
  it('never takes a port that is in use, and says why', () => {
    const q = apply(p, d);
    const next = newBus(q);
    const adc = ports(q, next, 'ADC-1');
    expect(adc.ruledOut.find((x) => x.end.name === 'CAN2')!.why).toMatch(new RegExp(`already wired to ${d.name}`));
    expect(texts(q, { ...next, wires: [wire('ADC-1', 'CAN2')] })).toEqual([expect.stringMatching(/already wired/)]);
  });
  it('explains a port of another protocol, and a rate a port does not have', () => {
    expect(ports(p, d, 'BOX-1').ports).toEqual([]);
    expect(ports(p, d, 'BOX-1').ruledOut[0].why).toMatch(/is ARINC 429, but .* is CAN/);
    const slow = { ...d, settings: { ...d.settings, 'Bit rate': '125 kbit/s' } };
    expect(texts(p, slow)).toHaveLength(2);
    expect(texts(p, slow)[0]).toMatch(/runs at 125 kbit\/s, but ADC-1 CAN2 supports only/);
  });
  it('does not make up a port for a device that lists none', () => {
    const dcu = ports(p, d, 'DCU');
    expect(dcu.unknown).toMatch(/DCU has no LRU type/);
    expect(texts(p, { ...d, wires: [wire('DCU', 'CAN9')] })).toEqual(['DCU has no port CAN9.']);
  });
  it('names the free ports that stay free', () => {
    expect(freePorts(p, d)).toContain('FCC-B CAN2');
    expect(freePorts(p, d)).not.toContain('FCC-A CAN2');
  });
});

describe('an ARINC 429 link', () => {
  const p = free();
  const d = withProtocol(p, newBus(p), 'ARINC 429');
  it('takes one transmitter: the second is ruled out, and refused when it is chosen all the same', () => {
    const one = { ...d, wires: [wire('BOX-1', 'TX1'), wire('BOX-2', 'RX1')] };
    expect(texts(p, one)).toEqual([]);
    expect(ports(p, one, 'BOX-2').ruledOut.find((x) => x.end.name === 'TX1')!.why).toMatch(/already has a transmitter, BOX-1 TX1/);
    const two = { ...d, wires: [wire('BOX-1', 'TX1'), wire('BOX-2', 'TX1')] };
    expect(texts(p, two)).toEqual([expect.stringMatching(/already has a transmitter/)]);
    expect(applyBus(true, p, two).ok).toBe(false);
  });
  it('says when nothing on it can send', () => {
    expect(looseEnds(connected(p, { ...d, wires: [wire('BOX-1', 'RX1'), wire('BOX-2', 'RX1')] }))).toEqual([expect.stringMatching(/can only receive/)]);
  });
});

describe('an RS-422 link', () => {
  const p = free();
  const d: BusDraft = { ...withProtocol(p, newBus(p), 'RS-422'), wires: [wire('BOX-1', 'S1'), wire('BOX-2', 'S1')] };
  it('keeps its framing, and refuses framing that cannot be read', () => {
    const q = apply(p, { ...d, settings: { ...d.settings, Parity: 'Even', 'Stop bits': '2' } });
    expect(reopened(q).buses.at(-1)!.settings).toEqual(expect.arrayContaining([['Data bits', '8'], ['Parity', 'Even'], ['Stop bits', '2']]));
    expect(problemsByStep(p, { ...d, settings: { ...d.settings, 'Stop bits': '7' } })[1].map((x) => x.field)).toEqual(['setting-Stop bits']);
  });
  it('is not judged while its framing is not known, and shows that', () => {
    const open = { ...d, settings: { ...d.settings, Parity: '' } };
    expect(texts(p, open)).toEqual([]);
    const got = connected(p, open);
    expect(got.bus!.settings.find(([l]) => l === 'Parity')).toEqual(['Parity', 'Not set']);
    expect(unavailable(got).find((x) => x.what === 'Bus load')!.why).toMatch(/Parity of .* is not set/);
    const load = busLoad(got.project, got.bus!);
    expect([load.text, load.unassessed]).toEqual(['Unassessed', expect.stringMatching(/Parity/)]);
  });
});

describe('what is not known', () => {
  const p = free();
  it('includes the capacity of every new bus, and the delay at a device with no read rate', () => {
    const d: BusDraft = { ...newBus(p), wires: [wire('ADC-1', 'CAN2'), wire('FCC-A', 'CAN2')] };
    const what = unavailable(connected(p, d));
    expect(what.map((x) => x.what)).toEqual(['Bus load', 'Message delay', 'Delay at ADC-1']);
    expect(what[0].why).toMatch(/capacity is enough is not known/);
  });
  it('includes a bus without a speed', () => {
    const d = newBus(p);
    const got = connected(p, { ...d, settings: { ...d.settings, 'Bit rate': '' } });
    expect(got.bus!.bitRate).toBeUndefined();
    expect(busLoad(got.project, got.bus!).text).toBe('Unassessed');
  });
});

describe('the draft', () => {
  const p = free();
  const d: BusDraft = { ...newBus(p), wires: [wire('ADC-1', 'CAN2')] };
  it('gets a new ID and name when they were taken, and says so', () => {
    const q = addBus(p, d.name, 'CAN', d.id);
    expect(q.buses.at(-1)!.id).toBe(d.id);
    const { draft, notes } = rebaseBus(q, d);
    expect(notes).toHaveLength(2);
    expect(apply(q, draft).buses.at(-1)).toMatchObject({ id: draft.id, name: draft.name });
    // A name somebody typed is theirs to change.
    expect(problemsByStep(q, rebaseBus(q, { ...d, named: true }).draft)[1].map((x) => x.field)).toEqual(['name']);
  });
  it('leaves out a port that is gone, and says so', () => {
    const { draft, notes } = rebaseBus({ ...p, devices: p.devices.filter((x) => x.id !== 'ADC-1') }, d);
    expect(draft.wires).toEqual([]);
    expect(notes).toEqual(['ADC-1 CAN2 is no longer in the project, and left out.']);
  });
  it('asks to confirm the connections again after the protocol changed', () => {
    const so = ([1, 2, 3] as const).reduce((a, step) => confirmBus(p, d, step, a), {});
    expect(busStates(p, d, so)[4].open).toBe(true);
    const other = withProtocol(p, d, 'RS-422');
    expect(busStates(p, other, so)[2].changed).toEqual(['the protocol', 'the settings']);
    expect(other.name).not.toBe(d.name);
    expect(texts(p, other)).toEqual([expect.stringMatching(/is CAN, but/)]);
  });
  it('keeps a missing LRU that was defined for it, with the port it was wired by', () => {
    const lru: LruDraft = { ...newLru(p, { name: 'FCC-C', typeId: FCC.id }), wires: { CAN1: d.name } };
    lru.device.title = 'Third';
    const base = withStaged(p, editsOf(d)).project;
    const made = takeMade(d, lruEdits(base, lru));
    expect(made.wires).toEqual([wire('ADC-1', 'CAN2'), wire('FCC-C', 'CAN1')]);
    expect(texts(p, made)).toEqual([]);
    expect(devicesOn(apply(p, made), d.name).map((x) => x.id)).toEqual(['ADC-1', 'FCC-C']);
    // Taken back, the port goes with it.
    expect(takeBack(p, made, made.staged.findIndex((e) => e.kind === 'device')).wires).toEqual(d.wires);
  });
  it('leaves hardware of the calling draft to that draft', () => {
    const base = installType({ ...p, devices: [...p.devices, { id: 'FCC-C', title: 'Third', ports: [], diagram: { x: 0, y: 0 } }] }, 'FCC-C', FCC.id);
    const by = (id: string) => definedElsewhere(base, p, base.devices.find((x) => x.id === id)!);
    expect([by('FCC-C'), by('FCC-A'), by('ADC-1')]).toEqual([expect.stringMatching(/is being defined/), expect.stringMatching(/same LRU type/), undefined]);
  });
});

describe('a bus made for an LRU draft', () => {
  it('is staged there, and its own port is wired as if chosen there', () => {
    const p = free();
    const lru: LruDraft = newLru(p, { name: 'FCC-C', typeId: FCC.id });
    lru.device.title = 'Third';
    const base = withStaged(p, lruEdits(p, lru)).project;
    const bus: BusDraft = { ...newBus(base, { protocol: 'CAN', bitRate: 250_000 }), wires: [wire('FCC-C', 'CAN1'), wire('ADC-1', 'CAN2')] };
    expect(bus.settings['Bit rate']).toBe('250 kbit/s');
    const got = takeBus(lru, editsOf(bus));
    expect(got.wires).toEqual({ CAN1: bus.name });
    expect(wiringProblems(p, got)).toEqual([]);
    const q = withStaged(p, lruEdits(p, got)).project;
    expect(devicesOn(q, bus.name).map((x) => x.id).sort()).toEqual(['ADC-1', 'FCC-C']);
    const back = lruTakeBack(p, got, 0);
    expect([back.staged, back.wires]).toEqual([[], {}]);
  });
});

describe('what a signal asks for', () => {
  it('is the protocol and the free ports at both ends', () => {
    const p = free();
    const none = { ...byHand(p), buses: p.buses.filter((b) => b.protocol !== 'CAN'), devices: p.devices.map((d) => ({ ...d, ports: d.ports.filter((x) => !p.buses.some((b) => b.name === x.bus && b.protocol === 'CAN')) })), realizations: [] };
    const how = busWanted(checkRoutes(none, logical(none)), 'FCC-A')!;
    expect(how.protocol).toBe('CAN');
    expect(how.wires!.map((w) => w.device)).toEqual(['ADC-1', 'FCC-A', 'FCC-B']);
    expect(problemsByStep(none, newBus(none, how))[2]).toEqual([]);
    expect(ADC.ports.some((x) => x.id === how.wires![0].port)).toBe(true);
  });
});
