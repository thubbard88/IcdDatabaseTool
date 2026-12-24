import { describe, expect, it } from 'vitest';
import { sampleProject } from '../src/webview/model/sample';
import type { Project, Role } from '../src/webview/model/types';
import {
  carrierBuses, devicesOn, isAttached, list, nextRole, plural, publishersOf, realizationsOf, realizationsOn,
  receiversOn, roleOf, routingIssues, subscribersOf, trafficOn, signalById, messageById, busByName, deviceById,
} from '../src/webview/lib/routing';

const STATUS = 'ICD-MSG-0142';
const empty = (): Project => ({ ...sampleProject(), signals: [], messages: [], devices: [], buses: [], realizations: [], roles: {}, mappings: [], connectors: [] });

describe('lookups', () => {
  const p = sampleProject();
  it('finds by id or name and returns undefined otherwise', () => {
    expect(signalById(p, 'ICD-SIG-0611')?.name).toBe('[Calibrated Airspeed]');
    expect(messageById(p, STATUS)?.name).toBe('AirData_Status');
    expect(busByName(p, 'CAN-A')?.id).toBe('ICD-BUS-0001');
    expect(deviceById(p, 'DCU')?.title).toBe('Data concentrator');
    expect(signalById(p, 'nope')).toBeUndefined();
    expect(deviceById(p, 'nope')).toBeUndefined();
  });
  it('lookups work on an empty project', () => {
    expect(messageById(empty(), STATUS)).toBeUndefined();
  });
});

describe('routing matrix', () => {
  const p = sampleProject();
  const devices = ['ADC-1', 'FCC-A', 'FCC-B', 'EICAS', 'DCU'];
  const sym = (r: Role) => (r === '' ? '–' : r);
  const expected = [
    ['P', 'S', 'S', 'S', '–'],
    ['P', 'S', 'S', '–', '–'],
    ['–', 'P', 'S', 'S', '–'],
    ['–', 'S', 'S', '–', 'P'],
    ['–', 'S', 'S', '–', 'P'],
    ['–', '–', '–', '–', 'S'],
    ['–', 'P', '–', '–', '–'],
    ['–', '–', '–', 'P', '–'],
  ];
  it('has the initial roles from the mockup', () => {
    expect(p.messages.map((m) => devices.map((d) => sym(roleOf(p, m.id, d))))).toEqual(expected);
  });
  it('roleOf is empty for unknown message or device', () => {
    expect(roleOf(p, 'nope', 'ADC-1')).toBe('');
    expect(roleOf(p, STATUS, 'nope')).toBe('');
  });
  it('nextRole cycles none, P, S, none', () => {
    expect(nextRole('')).toBe('P');
    expect(nextRole('P')).toBe('S');
    expect(nextRole('S')).toBe('');
  });
  it('publishers and subscribers', () => {
    const m = messageById(p, STATUS)!;
    expect(publishersOf(p, m)).toEqual(['ADC-1']);
    expect(subscribersOf(p, m)).toEqual(['FCC-A', 'FCC-B', 'EICAS']);
  });
});

describe('buses and carriers', () => {
  const p = sampleProject();
  it('ADC-1 carriers for AirData_Status are CAN-A and A429-TX3', () => {
    expect(carrierBuses(p, STATUS, 'ADC-1')).toEqual(['CAN-A', 'A429-TX3']);
  });
  it('example realizations are not carriers (ETH-AV1, RS422-M1)', () => {
    expect(carrierBuses(p, STATUS, 'EICAS')).toEqual(['A429-TX3']);
    expect(realizationsOf(p, STATUS).map((r) => r.id)).toEqual(['ICD-PHY-0301', 'ICD-PHY-0302']);
    expect(realizationsOf(p, STATUS, true)).toHaveLength(4);
    expect(realizationsOn(p, 'ETH-AV1').map((r) => r.id)).toEqual(['ICD-PHY-0307']);
    expect(realizationsOn(p, 'RS422-M1')).toEqual([]);
  });
  it('unknown device has no carriers', () => {
    expect(carrierBuses(p, STATUS, 'nope')).toEqual([]);
  });
  it('de-duplicates when two realizations use the same bus', () => {
    const q = sampleProject();
    q.realizations.push({ ...q.realizations[0], id: 'DUP' });
    expect(carrierBuses(q, STATUS, 'ADC-1')).toEqual(['CAN-A', 'A429-TX3']);
  });
  it('attachment', () => {
    expect(isAttached(deviceById(p, 'ADC-1')!, 'CAN-A')).toBe(true);
    expect(isAttached(deviceById(p, 'ADC-1')!, 'ETH-AV1')).toBe(false);
    expect(devicesOn(p, 'CAN-A').map((d) => d.id)).toEqual(['ADC-1', 'FCC-A', 'FCC-B', 'DCU']);
    expect(devicesOn(p, 'RS422-M1').map((d) => d.id)).toEqual(['DCU']);
  });
  it('receiversOn', () => {
    const m = messageById(p, STATUS)!;
    expect(receiversOn(p, m, 'CAN-A')).toEqual(['FCC-A', 'FCC-B']);
    expect(receiversOn(p, m, 'A429-TX3')).toEqual(['EICAS']);
    expect(receiversOn(p, m, 'ETH-AV1')).toEqual([]);
  });
  it('trafficOn', () => {
    const t = trafficOn(p, 'DCU', 'CAN-A');
    expect(t.published.map((m) => m.name)).toEqual(['SurfacePos_Left', 'SurfacePos_Right']);
    expect(t.subscribed).toEqual([]);
    const byObj = trafficOn(p, 'FCC-A', busByName(p, 'CAN-A')!);
    expect(byObj.published.map((m) => m.name)).toEqual(['FCC_ModeCmd']);
    expect(byObj.subscribed.map((m) => m.name)).toEqual(['AirData_Status', 'AirData_Rates', 'SurfacePos_Left', 'SurfacePos_Right']);
    expect(trafficOn(p, 'ADC-1', 'ETH-AV1')).toEqual({ published: [], subscribed: [] });
  });
});

describe('routingIssues', () => {
  it('sample: FCC_ModeCmd EICAS error and Crew_Alerts warning only', () => {
    const issues = routingIssues(sampleProject());
    expect(issues.map((i) => [i.name, i.level])).toEqual([['FCC_ModeCmd', 'Error'], ['Crew_Alerts', 'Warning']]);
    expect(issues[0].text).toBe('EICAS is on no bus that carries this message.');
    expect(issues[0].devices).toEqual(['EICAS', 'FCC-A']);
    expect(issues[1].detail).toBe('Published on ETH-AV1 but no device subscribes.');
    expect(issues[1].devices).toEqual(['EICAS']);
  });
  it('message with no publisher', () => {
    const p = sampleProject();
    p.roles[STATUS]['ADC-1'] = '';
    const i = routingIssues(p).find((x) => x.name === 'AirData_Status' && x.text === 'No publisher.')!;
    expect(i.level).toBe('Error');
    expect(i.devices).toEqual(['FCC-A', 'FCC-B', 'EICAS']);
  });
  it('message with two publishers', () => {
    const p = sampleProject();
    p.roles[STATUS]['FCC-A'] = 'P';
    const i = routingIssues(p).find((x) => x.text.startsWith('2 publishers'))!;
    expect(i.level).toBe('Error');
    expect(i.devices).toEqual(['ADC-1', 'FCC-A']);
  });
  it('publisher on no carrier bus', () => {
    const p = sampleProject();
    p.roles['ICD-MSG-0170'] = { 'FCC-A': 'P' };
    const i = routingIssues(p).filter((x) => x.name === 'Crew_Alerts');
    expect(i.some((x) => x.detail === 'FCC-A publishes but is on no bus that carries this message.')).toBe(true);
  });
  it('message with no realization and no roles', () => {
    const p = sampleProject();
    p.messages.push({ id: 'X', name: 'X', subsystemId: 'air', signalIds: [], requirements: [] });
    const i = routingIssues(p).filter((x) => x.name === 'X');
    expect(i.map((x) => x.text)).toEqual(['No publisher.']);
  });
  it('published, no subscribers and no realization omits the bus list', () => {
    const p = sampleProject();
    p.messages.push({ id: 'X', name: 'X', subsystemId: 'air', signalIds: [], requirements: [] });
    p.roles.X = { 'ADC-1': 'P' };
    const i = routingIssues(p).filter((x) => x.name === 'X');
    expect(i.find((x) => x.level === 'Warning')!.detail).toBe('Published but no device subscribes.');
  });
  it('empty project has no issues', () => {
    expect(routingIssues(empty())).toEqual([]);
  });
});

describe('helpers', () => {
  it('plural', () => {
    expect(plural(1, 'port')).toBe('1 port');
    expect(plural(0, 'port')).toBe('0 ports');
    expect(plural(2, 'label', 'labels')).toBe('2 labels');
    expect(plural(2, 'entry', 'entries')).toBe('2 entries');
  });
  it('list', () => {
    expect(list([])).toBe('');
    expect(list(['A'])).toBe('A');
    expect(list(['A', 'B'])).toBe('A and B');
    expect(list(['A', 'B', 'C'])).toBe('A, B and C');
  });
});
