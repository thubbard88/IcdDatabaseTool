import { describe, expect, it } from 'vitest';
import { sampleProject } from '../src/webview/model/sample';
import { connectorFor, duplicatePinNames, portsWithoutPins, wiredInterfaces } from '../src/webview/lib/pins';

const p = sampleProject();

describe('wiredInterfaces', () => {
  it('FCC-A has pins for ANA-TRIM, CAN-A, DISC-J4, Shield and Power', () => {
    expect([...wiredInterfaces(p, 'FCC-A')].sort()).toEqual(['ANA-TRIM', 'CAN-A', 'DISC-J4', 'Power', 'Shield']);
  });
  it('device with no connectors, or unknown', () => {
    expect(wiredInterfaces(p, 'ADC-1').size).toBe(0);
    expect(wiredInterfaces(p, 'nope').size).toBe(0);
  });
  it('ignores pins with an empty interface', () => {
    const q = sampleProject();
    q.connectors[0].pins['9'] = ['X', '', '', '', ''];
    expect(wiredInterfaces(q, 'FCC-A').has('')).toBe(false);
  });
});

describe('portsWithoutPins', () => {
  it('lists unwired buses per device', () => {
    expect(portsWithoutPins(p, 'ADC-1')).toEqual(['CAN-A', 'A429-TX3']);
    expect(portsWithoutPins(p, 'FCC-A')).toEqual([]);
    expect(portsWithoutPins(p, 'FCC-B')).toEqual(['CAN-A', 'DISC-J4']);
    expect(portsWithoutPins(p, 'EICAS')).toEqual(['A429-TX3', 'ETH-AV1']);
    expect(portsWithoutPins(p, 'DCU')).toEqual(['CAN-A', 'ETH-AV1', 'RS422-M1', 'ANA-SPL']);
  });
  it('totals 12 across the project', () => {
    expect(p.devices.reduce((n, d) => n + portsWithoutPins(p, d.id).length, 0)).toBe(12);
  });
  it('unknown device and empty connectors', () => {
    expect(portsWithoutPins(p, 'nope')).toEqual([]);
    expect(portsWithoutPins({ ...sampleProject(), connectors: [] }, 'FCC-A')).toEqual(['CAN-A', 'DISC-J4', 'ANA-TRIM']);
  });
  it('a device with no ports', () => {
    const q = sampleProject();
    q.devices[0].ports = [];
    expect(portsWithoutPins(q, 'ADC-1')).toEqual([]);
  });
});

describe('connectorFor', () => {
  it('finds the connector carrying a bus', () => {
    expect(connectorFor(p, 'FCC-A', 'CAN-A')).toBe('J1');
    expect(connectorFor(p, 'FCC-A', 'DISC-J4')).toBe('J4');
  });
  it('undefined when nothing is assigned', () => {
    expect(connectorFor(p, 'FCC-A', 'ETH-AV1')).toBeUndefined();
    expect(connectorFor(p, 'ADC-1', 'CAN-A')).toBeUndefined();
  });
});

describe('duplicatePinNames', () => {
  it('sample has none', () => {
    expect(duplicatePinNames(p)).toEqual([]);
  });
  it('flags a name used on two pins', () => {
    const q = sampleProject();
    q.connectors[0].pins['4'] = ['CAN1_H', 'CAN-A', '', '', ''];
    expect(duplicatePinNames(q)).toEqual(['FCC-A J1 CAN1_H']);
  });
  it('a name three times is reported twice, empty names ignored', () => {
    const q = sampleProject();
    q.connectors[0].pins['4'] = ['CAN1_H', 'CAN-A', '', '', ''];
    q.connectors[0].pins['5'] = ['CAN1_H', 'CAN-A', '', '', ''];
    q.connectors[0].pins['8'] = ['', '', '', '', ''];
    q.connectors[0].pins['9'] = ['', '', '', '', ''];
    expect(duplicatePinNames(q)).toEqual(['FCC-A J1 CAN1_H', 'FCC-A J1 CAN1_H']);
  });
  it('same name on different connectors is fine', () => {
    const q = sampleProject();
    q.connectors[1].pins['9'] = ['CAN1_H', 'CAN-A', '', '', ''];
    expect(duplicatePinNames(q)).toEqual([]);
  });
});
