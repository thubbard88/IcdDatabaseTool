import { describe, expect, it } from 'vitest';
import { beforeAnalog } from './analogFixture';
import { named, settled } from '../src/storage/names';
import { referenceProblems, shapeProblems } from '../src/storage/validate';
import { openBuses, proposeAssignment } from '../src/webview/lib/autoAssign';
import { releaseBlockers } from '../src/webview/lib/baselines';
import { addBus, attachDevice } from '../src/webview/lib/busEdit';
import { commitChanges, discardChanges, pendingChanges, pendingItems } from '../src/webview/lib/changes';
import { changeId } from '../src/webview/lib/diff';
import { runChecks } from '../src/webview/lib/checks';
import { evaluateRoute, fillFromWiring, installType, parseRates, previewConnection, routeChanges, saveType, typeFromDevice, typeImpact, wirePort } from '../src/webview/lib/interfaces';
import { connectorFor, portsWithoutPins } from '../src/webview/lib/pins';
import { endpointsOf, wiringFaults } from '../src/webview/lib/ports';
import { carrierBuses, receiversOn, routingIssues, sendingBuses, trafficOn } from '../src/webview/lib/routing';
import { timingPaths } from '../src/webview/lib/timing';
import { linkEnds, topology } from '../src/webview/lib/topology';
import { sampleProject } from '../src/webview/model/sample';
import type { DeviceType, Port, PortType, Project } from '../src/webview/model/types';
import { fromFiles, toFiles } from './present';

const MSG = 'ICD-MSG-0142';
const MSG2 = 'ICD-MSG-0143';
const CAN_RATES = [125_000, 250_000, 500_000, 1_000_000];
const can = (id: string, more: Partial<PortType> = {}): PortType => ({ id, protocol: 'CAN', variant: 'CAN 2.0B', direction: 'Bidirectional', rates: CAN_RATES, ...more });
const a429 = (id: string, direction: 'Transmit' | 'Receive', more: Partial<PortType> = {}): PortType => ({ id, protocol: 'ARINC 429', direction, rates: [12_500, 100_000], ...more });
const type = (id: string, ...ports: PortType[]): DeviceType => ({ id, name: `${id} type`, ports });

/** TX publishes both messages, RX subscribes to both. No bus carries anything yet. */
function network(tx: PortType[] | undefined, rx: PortType[] | undefined, wiring: { tx?: Port[]; rx?: Port[] } = {}): Project {
  const s = sampleProject();
  const device = (id: string, typed: boolean, ports: Port[] = []) => ({ id, title: id, ports, diagram: { x: id === 'TX' ? 0 : 600, y: 0 }, ...(typed ? { typeId: `T-${id}` } : {}) });
  const p: Project = {
    ...s, devices: [device('TX', !!tx, wiring.tx), device('RX', !!rx, wiring.rx)], buses: [], realizations: [], connectors: [], discreteLinks: [], mappings: [],
    messages: s.messages.filter((m) => m.id === MSG || m.id === MSG2), roles: { [MSG]: { TX: 'P', RX: 'S' }, [MSG2]: { TX: 'P', RX: 'S' } },
    deviceTypes: [...(tx ? [type('T-TX', ...tx)] : []), ...(rx ? [type('T-RX', ...rx)] : [])],
  };
  return addBus(addBus(p, 'CAN-A', 'CAN'), 'CAN-B', 'CAN');
}
const wired = (id: string, bus: string): Port => ({ name: id, bus, portId: id });
const realize = (p: Project, bus: string, messageId = MSG): Project => ({ ...p, realizations: [...p.realizations, { id: `R-${bus}-${messageId}`, messageId, bus, title: '', frames: [{ id: `F-${bus}-${messageId}`, rateHz: 50, payloadBytes: 8 }] }] });
const port = (p: Project, device: string, name: string) => endpointsOf(p, p.devices.find((d) => d.id === device)!).find((e) => e.name === name)!;
const status = (p: Project, messageId = MSG) => evaluateRoute(p, messageId, 'RX').status;
const reasons = (p: Project) => evaluateRoute(p, MSG, 'RX').rejected.map((x) => x.reason).join(' ');

describe('status of a subscription', () => {
  it('is unknown before there is any hardware, and that blocks release', () => {
    const p = network(undefined, undefined);
    const e = evaluateRoute(p, MSG, 'RX');
    expect(e.status).toBe('Unknown');
    expect(e.unknown.join(' ')).toMatch(/RX has no LRU type.*TX has no LRU type/);
    expect(runChecks(p).findings.some((f) => f.id === `routing-undelivered:${MSG}/RX` && f.level === 'Error')).toBe(true);
    expect(releaseBlockers(p).length).toBeGreaterThan(0);
  });
  it('never counts an undefined capability as incompatible', () => {
    for (const hole of [{ direction: undefined }, { rates: undefined }, { variant: undefined }]) {
      const e = evaluateRoute(network([can('C1', hole)], [can('C1')]), MSG, 'RX');
      expect(e.status, JSON.stringify(Object.keys(hole))).toBe('Unknown');
      expect(e.unknown.join()).toMatch(/TX C1: .* not defined/);
    }
  });
  it('proposes spare ports without changing anything, and wiring alone does not realize it', () => {
    const p = network([a429('A429-TX2', 'Transmit')], [a429('A429-RX3', 'Receive')]);
    const copy = structuredClone(p);
    const e = evaluateRoute(p, MSG, 'RX');
    expect(e.status).toBe('Unrealized');
    expect(e.spare.map((x) => `${x.device} ${x.name}`)).toEqual(['TX A429-TX2', 'RX A429-RX3']);
    const [c] = e.connections;
    expect(c.steps).toEqual(['Add ARINC 429 bus A429-A at 100 kbit/s.', 'Wire TX A429-TX2 to A429-A.', 'Wire RX A429-RX3 to A429-A.', 'Assign the message to A429-A.']);
    const wiredOnly = previewConnection(p, c, false);
    expect(status(wiredOnly.project)).toBe('Unrealized');
    expect(evaluateRoute(wiredOnly.project, MSG, 'RX').missing).toEqual(['Assign the message to A429-A.']);
    const whole = previewConnection(p, c);
    expect(whole.changes).toMatchObject([{ messageId: MSG, receiver: 'RX', before: 'Unrealized', after: 'Realized', gained: ['A429-A'] }]);
    expect(p).toEqual(copy);
    expect(carrierBuses(p, MSG, 'RX')).toEqual([]);
  });
  it('a proposed bus runs at a rate and variant both ports support', () => {
    const fd = { variant: 'CAN FD', rates: [2_000_000] };
    const p = { ...network([can('C', fd)], [can('C', fd)]) };
    const [c] = evaluateRoute(p, MSG, 'RX').connections;
    // CAN FD is a protocol of its own since #46, and no longer a variant of a CAN bus.
    expect(c.newBus).toEqual({ protocol: 'CAN FD', bitRate: 2_000_000 });
    const { project } = previewConnection(p, c);
    expect(status(project)).toBe('Realized');
    expect(project.buses.find((b) => b.name === c.bus)).toMatchObject({ protocol: 'CAN FD', bitRate: 2_000_000 });
  });
  it('compatible ports on separate buses are unrealized, not delivered', () => {
    const p = realize(network([can('C1')], [can('C1')], { tx: [wired('C1', 'CAN-A')], rx: [wired('C1', 'CAN-B')] }), 'CAN-A');
    expect(status(p)).toBe('Unrealized');
    expect(reasons(p)).toMatch(/CAN-A and CAN-B are separate buses/);
  });
});

describe('what cannot work', () => {
  it('an RX-only publisher', () => {
    const p = realize(network([can('C1', { direction: 'Receive' })], [can('C1')], { tx: [wired('C1', 'CAN-A')], rx: [wired('C1', 'CAN-A')] }), 'CAN-A');
    expect(status(p)).toBe('Incompatible');
    expect(reasons(p)).toMatch(/TX C1 can only receive/);
    expect(sendingBuses(p, MSG)).toEqual([]);
    expect(proposeAssignment(p, MSG, { replace: true }).realizations).toEqual([]);
    expect(openBuses(p, MSG2)).toEqual([]);
    expect(timingPaths(p)).toEqual([]);
  });
  it('rates: none in common, or not the one of the bus', () => {
    const p = network([can('C1', { rates: [125_000] })], [can('C1', { rates: [1_000_000] })]);
    expect(status(p)).toBe('Incompatible');
    expect(reasons(p)).toMatch(/no common bit rate/);
    expect(wiringFaults(p, port(p, 'TX', 'C1'), 'CAN-A').join()).toMatch(/CAN-A runs at 500 kbit\/s, but TX C1 supports only 125 kbit\/s/);
    expect(wirePort(p, port(p, 'TX', 'C1'), 'CAN-A')).toBe(p);
    const forced = realize(network([can('C1', { rates: [125_000] })], [can('C1')], { tx: [wired('C1', 'CAN-A')], rx: [wired('C1', 'CAN-A')] }), 'CAN-A');
    expect(receiversOn(forced, forced.messages[0], 'CAN-A')).toEqual([]);
    expect(runChecks(forced).findings.find((f) => f.rule === 'interface')).toMatchObject({ id: 'interface:TX/C1', level: 'Error', where: 'devices' });
  });
  it('protocol and variant mismatches, said once for each port', () => {
    const p = network([can('C1')], [a429('RX1', 'Receive')]);
    expect(evaluateRoute(p, MSG, 'RX')).toMatchObject({ status: 'Incompatible', rejected: [{ option: 'TX C1', reason: 'RX has no CAN port that can receive.' }, { option: 'RX RX1', reason: 'TX has no ARINC 429 port that can transmit.' }] });
    const v = network([can('C1')], [can('C1', { variant: 'CAN FD' })]);
    expect(status(v)).toBe('Incompatible');
    expect(wiringFaults(v, port(v, 'RX', 'C1'), 'CAN-A').join()).toMatch(/is CAN FD, but CAN-A is Classic CAN 2.0/);
  });
  it('a second allocation of a port, a shared resource, or a bus that has its transmitter', () => {
    const p = network([can('C1', { resource: 'controller 1' }), can('C2', { resource: 'controller 1' })], [can('C1')], { tx: [wired('C1', 'CAN-A'), { name: 'again', bus: '', portId: 'C1' }], rx: [wired('C1', 'CAN-A')] });
    expect(wiringFaults(p, port(p, 'TX', 'again'), 'CAN-B').join()).toMatch(/already wired to CAN-A/);
    expect(wirePort(p, port(p, 'TX', 'again'), 'CAN-B')).toBe(p);
    expect(wiringFaults(p, port(p, 'TX', 'C2'), 'CAN-B').join()).toMatch(/shares controller 1 with C1/);
    // Already in the data: neither wiring can be relied on.
    const twice = realize({ ...p, devices: p.devices.map((d) => (d.id === 'TX' ? { ...d, ports: [wired('C1', 'CAN-A'), { name: 'again', bus: 'CAN-B', portId: 'C1' }] } : d)) }, 'CAN-A');
    expect(status(twice)).toBe('Incompatible');
    let q = addBus(network([a429('T1', 'Transmit'), a429('T2', 'Transmit')], [a429('R1', 'Receive')]), 'A429-A', 'ARINC 429');
    q = wirePort(q, port(q, 'TX', 'T1'), 'A429-A');
    expect(wiringFaults(q, port(q, 'TX', 'T2'), 'A429-A').join()).toMatch(/already has a transmitter, TX T1/);
  });
  it('capacity, while several messages may share a port that has room', () => {
    const at = { tx: [wired('C1', 'CAN-A')], rx: [wired('C1', 'CAN-A')] };
    const p = realize(realize(network([can('C1')], [can('C1')], at), 'CAN-A'), 'CAN-A', MSG2);
    expect([status(p), status(p, MSG2)]).toEqual(['Realized', 'Realized']);
    const one = realize(network([can('C1', { capacity: 1 })], [can('C1')], at), 'CAN-A');
    expect(status(one)).toBe('Realized');
    expect(status(one, MSG2)).toBe('Incompatible');
    expect(proposeAssignment(one, MSG2).realizations).toEqual([]);
    expect(evaluateRoute(one, MSG2, 'RX').rejected[0].reason).toMatch(/can handle 1 message and would have 2/);
  });
  it('words unknown, unrealized and incompatible differently, all as errors', () => {
    const detail = (p: Project) => runChecks(p).findings.find((f) => f.id === `routing-undelivered:${MSG}/RX`)!;
    const found = [network([can('C1', { rates: undefined })], [can('C1')]), network([can('C1')], [can('C1')]), network([can('C1')], [a429('R1', 'Receive')])].map(detail);
    expect(found.map((f) => f.level)).toEqual(['Error', 'Error', 'Error']);
    expect(found[0].text).toMatch(/not known whether it can receive/);
    expect(found[1].text).toMatch(/compatible interface, but nothing delivers it yet/);
    expect(found[2].text).toMatch(/hardware cannot deliver it/);
  });
});

describe('one rule everywhere', () => {
  it('matrix, topology, checks and timing agree, and disconnecting the receiver keeps the role', () => {
    const start = network([a429('T1', 'Transmit')], [a429('R1', 'Receive')]);
    const p = previewConnection(start, evaluateRoute(start, MSG, 'RX').connections[0]).project;
    const bus = p.buses.find((b) => b.name === 'A429-A')!;
    const agree = (q: Project) => ({
      status: status(q), carriers: carrierBuses(q, MSG, 'RX'), traffic: trafficOn(q, 'RX', bus).subscribed.length,
      timing: [...new Set(timingPaths(q).flatMap((t) => t.receivers))], arrow: linkEnds(q, bus).to?.id, attached: topology(q).entries.find((x) => x.bus === bus.name)!.devices,
      error: runChecks(q).findings.some((f) => f.id === `routing-undelivered:${MSG}/RX`),
    });
    expect(agree(p)).toEqual({ status: 'Realized', carriers: ['A429-A'], traffic: 1, timing: ['RX'], arrow: 'RX', attached: ['TX', 'RX'], error: false });
    const cut = wirePort(p, port(p, 'RX', 'R1'), '');
    expect(cut.roles).toEqual(p.roles);
    expect(agree(cut)).toEqual({ status: 'Unrealized', carriers: [], traffic: 0, timing: [], arrow: undefined, attached: ['TX'], error: true });
  });
  it('shows what paths share, and claims nothing from bus names', () => {
    const p = realize(realize(network([can('C1'), can('C2')], [can('C1'), can('C2')], { tx: [wired('C1', 'CAN-A'), wired('C2', 'CAN-B')], rx: [wired('C1', 'CAN-A'), wired('C2', 'CAN-B')] }), 'CAN-A'), 'CAN-B');
    const e = evaluateRoute(p, MSG, 'RX');
    expect(e.paths.map((x) => x.bus)).toEqual(['CAN-A', 'CAN-B']);
    expect(e.shared).toEqual(['LRU TX', 'LRU RX']);
  });
});

describe('LRU types', () => {
  const fleet = () => {
    let p = sampleProject();
    p = saveType(p, type('FCC', can('CAN-1'), can('CAN-2')));
    p = { ...p, devices: [...p.devices, ...['FCC-C', 'FCC-D'].map((id) => ({ id, title: id, ports: [], diagram: { x: 0, y: 0 } }))] };
    for (const id of ['FCC-A', 'FCC-B', 'FCC-C', 'FCC-D']) p = installType(p, id, 'FCC');
    return p;
  };
  it('assigning a port of one installation leaves the others alone', () => {
    const p = fleet();
    const q = wirePort(p, port(p, 'FCC-C', 'CAN-1'), 'CAN-A');
    expect(q.devices.find((d) => d.id === 'FCC-C')!.ports).toEqual([{ name: 'CAN-1', bus: 'CAN-A', portId: 'CAN-1' }]);
    for (const id of ['FCC-A', 'FCC-B', 'FCC-D']) expect(q.devices.find((d) => d.id === id)).toBe(p.devices.find((d) => d.id === id));
    expect(q.deviceTypes).toBe(p.deviceTypes);
  });
  it('previews every installation before a port is removed, and keeps the reference for repair', () => {
    let p = fleet();
    // FCC-A receives AirData_Status through its type's CAN-1.
    p = { ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: d.ports.map((x) => (x.bus === 'CAN-A' ? { ...x, portId: 'CAN-1' } : x)) } : d)) };
    const impact = typeImpact(p, type('FCC', can('CAN-2')));
    expect(impact.removed).toEqual(['CAN-1']);
    expect(impact.installations.map((x) => x.device)).toEqual(['FCC-A', 'FCC-B', 'FCC-C', 'FCC-D']);
    expect(impact.installations[0].notes.join()).toMatch(/CAN1, wired to CAN-A, will refer to a port that no longer exists/);
    expect(impact.routes).toContainEqual(expect.objectContaining({ messageId: MSG, receiver: 'FCC-A', before: 'Realized', after: 'Unknown', lost: ['CAN-A'] }));
    expect(p.deviceTypes![0].ports).toHaveLength(2);
    const kept = impact.project.devices.find((d) => d.id === 'FCC-A')!.ports.find((x) => x.bus === 'CAN-A');
    expect(kept).toMatchObject({ name: 'CAN1', portId: 'CAN-1' });
    expect(referenceProblems(impact.project).map((x) => x.item)).toContain('FCC-A CAN1');
  });
  it('defines a type from existing ports, leaves the rest open, and confirms it from the wiring', () => {
    const p = sampleProject();
    const eicas = p.devices.find((d) => d.id === 'EICAS')!;
    const { type: t } = typeFromDevice(p, eicas);
    expect(t.ports).toEqual([{ id: 'A429 RX1', protocol: 'ARINC 429', direction: 'Receive' }, { id: 'ETH2', protocol: 'Ethernet' }]);
    const loose = installType(saveType(p, t), 'EICAS', t.id);
    expect(routeChanges(p, loose)).toEqual([]);
    const unconfirmed = (q: Project) => evaluateRoute(q, MSG, 'EICAS').unknown.filter((x) => x.startsWith('EICAS'));
    expect(unconfirmed(loose)).toEqual(['EICAS A429 RX1: supported rates not defined.']);
    const filled = saveType(loose, fillFromWiring(loose, t));
    expect(filled.deviceTypes![0].ports[1]).toMatchObject({ direction: 'Bidirectional', rates: [100_000_000] });
    expect(unconfirmed(filled)).toEqual([]);
  });
  it('is stored and loaded, and discarding it leaves the design as committed', () => {
    const p = settled(fleet());
    const back = named(fromFiles(toFiles(p)));
    expect(back).toEqual(p);
    expect(shapeProblems('deviceTypes', back.deviceTypes)).toEqual([]);
    const s = sampleProject();
    const q = saveType(s, type('X', can('C')));
    const known = pendingChanges(s).map(changeId);
    const extra = pendingChanges(q).map(changeId).filter((id) => !known.includes(id));
    expect(extra).toHaveLength(1);
    expect(pendingItems(q).filter((i) => i.collection === 'deviceTypes')).toHaveLength(1);
    // All that stays behind is a note of the ID, so that no other type gets it.
    const dropped = q.deviceTypes![0];
    expect(discardChanges(q, extra)).toStrictEqual({ ...s, removedIds: { [dropped.id]: dropped.name } });
    const kept = commitChanges(q, extra, { message: 'Add type', author: 'A', date: '2026-01-01' });
    expect(kept.committed.deviceTypes).toEqual(q.deviceTypes);
  });
  it('reports two ports with one ID', () => {
    expect(referenceProblems({ ...sampleProject(), deviceTypes: [type('X', can('C'), can('C'))] })).toMatchObject([{ item: 'C', where: 'devices' }]);
  });
  it('attaching on the Buses screen uses the port of that name', () => {
    const p = fleet();
    const q = attachDevice(p, 'CAN-A', 'FCC-C', 'can-1');
    expect(port(q, 'FCC-C', 'can-1')).toMatchObject({ bus: 'CAN-A', portId: 'CAN-1' });
    const off = wirePort(q, port(q, 'FCC-C', 'can-1'), '');
    expect(attachDevice(off, 'CAN-A', 'FCC-C', 'can-1').devices.find((d) => d.id === 'FCC-C')!.ports).toHaveLength(1);
  });
  it.each([['125, 250, 500, 1000 kbit/s', CAN_RATES], ['High / low', [12_500, 100_000]], ['500 kbit/s, 2 Mbit/s', [500_000, 2_000_000]], ['', []], ['fast', undefined]])('reads rates %s', (text, rates) => {
    expect(parseRates(text)).toEqual(rates);
  });
});

describe('an older project', () => {
  it('has the same findings as before but for the end-to-end limits it has none of, and delivers what it did, not confirmed', () => {
    const p = beforeAnalog();
    const { findings } = runChecks(p);
    // The subscriptions to messages that are not defined are told since #307.
    expect(findings.filter((f) => f.rule !== 'subscription-unavailable').map((f) => f.id).sort()).toEqual([
      'lone-device:RS422-M1', 'ports-without-pins:all', 'rate-faster:ICD-PHY-0301',
      'routing-no-subscriber:ICD-MSG-0170', 'routing-undelivered:ICD-MSG-0150/EICAS', 'unmapped:FCC-A', 'not-carried:ICD-PHY-0302',
    ].sort());
    expect(findings.find((f) => f.id === 'routing-undelivered:ICD-MSG-0150/EICAS')!.text).toBe('EICAS is a receiver of it, but is on no bus that carries this message.');
    for (const i of routingIssues(p)) expect(i.level === 'Error').toBe(i.kind === 'undelivered');
    const e = evaluateRoute(p, MSG, 'FCC-A');
    expect(e).toMatchObject({ status: 'Realized', confirmed: false });
    expect(e.unknown.join()).toMatch(/ADC-1 CAN1: capabilities not defined/);
    expect(evaluateRoute(p, 'ICD-MSG-0150', 'EICAS').status).toBe('Unknown');
  });
});

describe('ports that are not wired', () => {
  it('count for no bus, no pin and no connector', () => {
    const p = sampleProject();
    p.devices[1].ports.push({ name: 'SPARE', bus: '' });
    p.connectors[0].pins['9'] = ['X', '', '', '', ''];
    expect(portsWithoutPins(p, 'FCC-A')).toEqual([]);
    expect(connectorFor(p, 'FCC-A', '')).toBeUndefined();
    expect(runChecks(p).findings).toEqual(runChecks(sampleProject()).findings);
    p.devices.push({ id: 'NEW', title: 'New', ports: [{ name: 'SPARE', bus: '' }], diagram: { x: 0, y: 0 } });
    expect(topology(p, { onlyConnected: true }).cards.map((c) => c.id)).not.toContain('NEW');
  });
});
