import { describe, expect, it } from 'vitest';
import { attachDevice, portProblem } from '../src/webview/lib/busEdit';
import { runChecks } from '../src/webview/lib/checks';
import { wirePort } from '../src/webview/lib/interfaces';
import { endpointsOf, wiringFaults } from '../src/webview/lib/ports';
import { sampleProject } from '../src/webview/model/sample';
import type { Port, Project } from '../src/webview/model/types';

const BUS = 'A429-TX3';
const tx = { id: 'TXP', protocol: 'ARINC 429', direction: 'Transmit' as const, rates: [100_000] };
const bi = { id: 'BIP', protocol: 'ARINC 429', direction: 'Bidirectional' as const, rates: [100_000] };

/** The sample, with these ports added to FCC-B. FCC-B is given a type when a port names one of its ports. */
function withPorts(ports: Port[], typed = false): Project {
  const p = structuredClone(sampleProject());
  const d = p.devices.find((x) => x.id === 'FCC-B')!;
  d.ports.push(...ports);
  if (typed) { d.typeId = 'FCC-T'; p.deviceTypes = [{ id: 'FCC-T', name: 'FCC', ports: [tx, bi] }]; }
  return p;
}
const port = (p: Project, device: string, name: string) => endpointsOf(p, p.devices.find((d) => d.id === device)!).find((e) => e.name === name)!;
const found = (p: Project) => runChecks(p).findings.filter((f) => f.rule === 'transmitters' || f.rule === 'interface');

describe('one transmitter on a bus', () => {
  it('the sample has one transmitter and a receiver, and nothing is found', () => {
    expect(found(sampleProject())).toEqual([]);
    expect(runChecks(sampleProject()).findings.some((f) => f.rule === "transmitters")).toBe(false);
  });
  it('two ports that have only a role: refused to wire, and one finding for the bus', () => {
    const p = withPorts([{ name: 'TX2', role: 'Transmitter', bus: BUS }]);
    expect(wiringFaults(p, port(p, 'FCC-B', 'TX2'), BUS).join()).toMatch(/already has a transmitter, ADC-1 A429 TX3/);
    const f = found(p);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ rule: 'transmitters', id: `transmitters:${BUS}`, level: 'Error', devices: ['ADC-1', 'FCC-B'] });
    expect(f[0].text).toMatch(/ADC-1 A429 TX3, FCC-B TX2 transmit on A429-TX3/);
  });
  it('a port that is not wired yet is refused with the same reason, in the editor', () => {
    const p = withPorts([{ name: 'TX2', role: 'Transmitter', bus: '' }]);
    expect(found(p)).toEqual([]);
    expect(wirePort(p, port(p, 'FCC-B', 'TX2'), BUS)).toBe(p);
    const q = withPorts([{ name: 'RX2', role: 'Receiver', bus: '' }]);
    expect(wirePort(q, port(q, 'FCC-B', 'RX2'), BUS)).not.toBe(q);
    expect(portProblem(p, 'FCC-B', 'TX9', BUS, 'Transmitter')).toMatch(/already has a transmitter/);
    expect(portProblem(p, 'FCC-B', 'RX9', BUS, 'Receiver')).toBeUndefined();
    expect(attachDevice(p, BUS, 'FCC-B', 'TX9', 'Transmitter')).toBe(p);
  });
  it('a typed port against a role-only one, in both orders, and two typed ports: one finding each', () => {
    const typed = withPorts([{ name: 'TXP', portId: 'TXP', bus: BUS }], true);
    expect(found(typed).map((f) => f.id)).toEqual([`transmitters:${BUS}`]);
    expect(found(typed)[0].text).toMatch(/ADC-1 A429 TX3, FCC-B TXP/);
    const first = withPorts([{ name: 'TXP', portId: 'TXP', bus: BUS }], true);
    const adc = first.devices.find((d) => d.id === 'ADC-1')!;
    adc.typeId = 'ADC-T';
    first.deviceTypes!.push({ id: 'ADC-T', name: 'ADC', ports: [{ ...tx, id: 'A429 TX3' }] });
    adc.ports[1] = { name: 'A429 TX3', bus: BUS, portId: 'A429 TX3' };
    expect(found(first).map((f) => f.id)).toEqual([`transmitters:${BUS}`]);
    // Role-only port listed before the typed one.
    const later = structuredClone(first);
    later.devices = [...later.devices.filter((d) => d.id === 'FCC-B'), ...later.devices.filter((d) => d.id !== 'FCC-B')];
    expect(found(later)).toHaveLength(1);
  });
  it('does not take a port for a transmitter when nothing says it sends', () => {
    const p = withPorts([{ name: 'BIP', portId: 'BIP', bus: BUS }, { name: 'X', bus: BUS }], true);
    expect(found(p)).toEqual([]);
    const typedRole = withPorts([{ name: 'BIP', portId: 'BIP', bus: BUS, role: 'Receiver' }], true);
    expect(found(typedRole)).toEqual([]);
  });
  it('two ports of one device without port IDs are two ports', () => {
    const p = withPorts([{ name: 'TX2', role: 'Transmitter', bus: BUS }, { name: 'TX3', role: 'Transmitter', bus: '' }]);
    expect(wiringFaults(p, port(p, 'FCC-B', 'TX3'), BUS).join()).toMatch(/already has a transmitter, ADC-1 A429 TX3/);
    const alone = structuredClone(p);
    alone.devices.find((d) => d.id === 'ADC-1')!.ports.pop();
    expect(wiringFaults(alone, port(alone, 'FCC-B', 'TX3'), BUS).join()).toMatch(/already has a transmitter, FCC-B TX2/);
    expect(wiringFaults(alone, port(alone, 'FCC-B', 'TX2'), BUS)).toEqual([]);
  });
  it('one transmitter with several receivers is fine, and so is a protocol that allows several', () => {
    const p = withPorts([{ name: 'RX2', role: 'Receiver', bus: BUS }, { name: 'RX3', bus: BUS }]);
    expect(found(p)).toEqual([]);
    const q = withPorts([{ name: 'CAN2', role: 'Transmitter', bus: 'CAN-A' }]);
    q.devices.find((d) => d.id === 'FCC-A')!.ports.push({ name: 'CAN9', role: 'Transmitter', bus: 'CAN-A' });
    expect(found(q)).toEqual([]);
  });
  it('a project that has the conflict opens, can be checked, and is repaired by wiring one port away', () => {
    const p = withPorts([{ name: 'TX2', role: 'Transmitter', bus: BUS }, { name: 'TX3', role: 'Transmitter', bus: BUS }]);
    expect(found(p)[0].text).toMatch(/ADC-1 A429 TX3, FCC-B TX2, FCC-B TX3 transmit/);
    const q = wirePort(p, port(p, 'FCC-B', 'TX2'), '');
    const r = wirePort(q, port(q, 'FCC-B', 'TX3'), '');
    expect(found(r)).toEqual([]);
  });
});
