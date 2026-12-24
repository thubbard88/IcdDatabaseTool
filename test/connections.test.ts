// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { connectionsOf, isSent, pathsBetween, pathsTo, receiversOf, sendersOf, sentBy } from '../src/webview/lib/connections';
import { portLabel } from '../src/webview/lib/ports';
import { withBusTypes } from '../src/webview/lib/protocols';
import { carrierBuses, publishersOf, receiversOn, sendingBuses, subscribersOf } from '../src/webview/lib/routing';
import { sampleProject } from '../src/webview/model/sample';
import type { Device, Project, Realization } from '../src/webview/model/types';

const STATUS = 'ICD-MSG-0142';
const base = sampleProject();
const frame = base.realizations.find((r) => r.messageId === STATUS && !r.example)!.frames[0];
const lru = (id: string, ...buses: string[]): Device => ({ id, title: id, ports: buses.map((bus, i) => ({ name: `P${i + 1}`, bus })), diagram: { x: 0, y: 0 } } as Device);
const on = (id: string, bus: string, more: Partial<Realization> = {}): Realization => ({ id, messageId: STATUS, bus, title: id, frames: [{ ...frame, id: `${id}-F1` }], ...more });
const can = base.buses.find((b) => b.name === 'CAN-A')!;

/** One message and nothing else: who has which role, who is wired where, and what it goes out on. */
const project = (roles: Record<string, 'P' | 'S' | ''>, devices: Device[], realizations: Realization[]): Project => ({
  ...base, devices, realizations, roles: { [STATUS]: roles }, mappings: [], connectors: [], discreteLinks: [], deviceTypes: [],
  messages: base.messages.filter((m) => m.id === STATUS),
  buses: ['CAN-A', 'CAN-B', 'CAN-C'].map((name, i) => ({ ...can, name, id: `ICD-BUS-000${i + 1}` })),
});
const ids = (xs: { realization: Realization }[]) => xs.map((x) => x.realization.id);

describe('connectionsOf', () => {
  it('gives one route for each receiver, with the realization and the ports that bring it', () => {
    const p = project({ ADC: 'P', F1: 'S', F2: 'S' }, [lru('ADC', 'CAN-A'), lru('F1', 'CAN-A'), lru('F2', 'CAN-A', 'CAN-A')], [on('R1', 'CAN-A')]);
    const { routes, sent } = connectionsOf(p, STATUS);
    expect(routes.map((r) => [r.receiver, r.sources, ids(r.paths)])).toEqual([['F1', ['ADC'], ['R1']], ['F2', ['ADC'], ['R1']]]);
    expect(routes[1].paths[0].from.map(portLabel)).toEqual(['ADC P1']);
    expect(routes[1].paths[0].to.map(portLabel)).toEqual(['F2 P1', 'F2 P2']);
    // Sent once, however many listen.
    expect(sent.map((t) => [t.realization.id, t.senders.map(portLabel)])).toEqual([['R1', ['ADC P1']]]);
  });

  it('keeps a receiver that nothing reaches', () => {
    const p = project({ ADC: 'P', F1: 'S', F2: 'S', F3: 'S' }, [lru('ADC', 'CAN-A'), lru('F1', 'CAN-A'), lru('F2', 'CAN-B'), lru('F3')], [on('R1', 'CAN-A')]);
    expect(connectionsOf(p, STATUS).routes.map((r) => [r.receiver, r.paths.length])).toEqual([['F1', 1], ['F2', 0], ['F3', 0]]);
  });

  it('keeps the receivers of a message that is on no bus, and of one that nobody publishes', () => {
    const devices = [lru('ADC', 'CAN-A'), lru('F1', 'CAN-A')];
    expect(connectionsOf(project({ ADC: 'P', F1: 'S' }, devices, []), STATUS)).toEqual({ routes: [{ messageId: STATUS, sources: ['ADC'], receiver: 'F1', paths: [] }], sent: [] });
    const none = connectionsOf(project({ F1: 'S' }, devices, [on('R1', 'CAN-A')]), STATUS);
    expect(none.routes).toEqual([{ messageId: STATUS, sources: [], receiver: 'F1', paths: [] }]);
    expect(none.sent.map((t) => t.senders)).toEqual([[]]);
  });

  it('names every one of several publishers, and each path says whose port it leaves from', () => {
    const devices = [lru('L', 'CAN-A'), lru('C', 'CAN-B'), lru('R', 'CAN-C'), lru('F1', 'CAN-A', 'CAN-B'), lru('F2', 'CAN-B')];
    const p = project({ L: 'P', C: 'P', R: 'P', F1: 'S', F2: 'S' }, devices, [on('R1', 'CAN-A'), on('R2', 'CAN-B'), on('R3', 'CAN-C')]);
    const { routes, sent } = connectionsOf(p, STATUS);
    expect(routes.map((r) => r.sources)).toEqual([['L', 'C', 'R'], ['L', 'C', 'R']]);
    expect(routes.map((r) => r.paths.map((x) => [x.realization.id, x.from.map((e) => e.device)]))).toEqual([[['R1', ['L']], ['R2', ['C']]], [['R2', ['C']]]]);
    expect(sent.map((t) => t.senders.map(portLabel))).toEqual([['L P1'], ['C P1'], ['R P1']]);
  });

  it('names all of them on a bus they share, without choosing', () => {
    const p = project({ L: 'P', R: 'P', F1: 'S' }, [lru('L', 'CAN-A'), lru('R', 'CAN-A'), lru('F1', 'CAN-A')], [on('R1', 'CAN-A')]);
    expect(connectionsOf(p, STATUS).routes[0].paths.map((x) => x.from.map((e) => e.device))).toEqual([['L', 'R']]);
    expect(sendersOf(p, p.realizations[0])).toEqual(['L', 'R']);
  });

  it('tells two realizations on one bus apart, and one source on two buses is one route', () => {
    const p = project({ ADC: 'P', F1: 'S' }, [lru('ADC', 'CAN-A', 'CAN-B'), lru('F1', 'CAN-A', 'CAN-B')], [on('R1', 'CAN-A'), on('R2', 'CAN-A'), on('R3', 'CAN-B')]);
    const { routes, sent } = connectionsOf(p, STATUS);
    expect(routes).toHaveLength(1);
    expect(ids(routes[0].paths)).toEqual(['R1', 'R2', 'R3']);
    expect(sent).toHaveLength(3);
    expect(carrierBuses(p, STATUS, 'F1')).toEqual(['CAN-A', 'CAN-B']);
    expect(sendingBuses(p, STATUS)).toEqual(['CAN-A', 'CAN-B']);
  });

  it('has a transmission without any subscriber, and leaves examples out', () => {
    const p = project({ ADC: 'P' }, [lru('ADC', 'CAN-A')], [on('R1', 'CAN-A'), on('R2', 'CAN-A', { example: true })]);
    expect(connectionsOf(p, STATUS).routes).toEqual([]);
    expect(ids(connectionsOf(p, STATUS).sent)).toEqual(['R1']);
    expect(isSent(p, p.realizations[0])).toBe(true);
    expect(isSent(p, p.realizations[1])).toBe(false);
  });

  it('is not misled by a device named "constructor", nor by a role of a device that does not exist', () => {
    const p = project({ ADC: 'P', constructor: 'S' as const, NOBODY: 'S' }, [lru('ADC', 'CAN-A'), lru('constructor', 'CAN-A'), lru('toString', 'CAN-A')], [on('R1', 'CAN-A')]);
    expect(connectionsOf(p, STATUS).routes.map((r) => r.receiver)).toEqual(['constructor']);
    expect(pathsTo(p, STATUS, 'toString')).toEqual([]);
    expect(connectionsOf(p, 'constructor')).toEqual({ routes: [], sent: [] });
  });

  it('counts the first of two devices with one name as the receiver, and repeats it as Routing does', () => {
    const p = project({ ADC: 'P', F1: 'S' }, [lru('ADC', 'CAN-A'), lru('F1'), lru('F1', 'CAN-A')], [on('R1', 'CAN-A')]);
    expect(connectionsOf(p, STATUS).routes.map((r) => [r.receiver, r.paths.length])).toEqual([['F1', 0], ['F1', 0]]);
  });

  it('is worked out once for a version, and anew for the bus types it is looked at with', () => {
    const p: Project = {
      ...project({ T1: 'P', T2: '', F1: 'S' }, [lru('T1', 'CAN-A'), lru('T2', 'CAN-A'), lru('F1', 'CAN-A')], [on('R1', 'CAN-A')]),
      busTypes: [{ name: 'One sender', base: 'ARINC 429', settings: [], color: '#fff', fill: '#000' }],
    };
    p.buses[0] = { ...p.buses[0], protocol: 'One sender' };
    for (const d of p.devices.slice(0, 2)) d.ports[0].role = 'Transmitter';
    const reached = () => connectionsOf(p, STATUS).routes[0].paths.length;
    expect(reached()).toBe(1);
    // Now the type is known to take one transmitter, and there are two.
    expect(withBusTypes(p.busTypes, reached)).toBe(0);
    expect(reached()).toBe(1);
    expect(connectionsOf(p, STATUS)).toBe(connectionsOf(p, STATUS));
  });
});

describe('what callers ask of it', () => {
  const p = sampleProject();
  it('gives the same by realization as by bus', () => {
    for (const m of p.messages) for (const r of p.realizations.filter((x) => x.messageId === m.id && !x.example)) {
      expect(receiversOf(p, r), r.id).toEqual(receiversOn(p, m, r.bus));
      expect(sendersOf(p, r), r.id).toEqual(publishersOf(p, m).filter((d) => sentBy(p, m.id, d).includes(r)));
    }
  });
  it('has a route for every subscriber of the sample, one of them open', () => {
    const routes = p.messages.flatMap((m) => connectionsOf(p, m.id).routes);
    expect(routes.map((r) => r.receiver)).toEqual(p.messages.flatMap((m) => subscribersOf(p, m)));
    expect(routes.filter((r) => !r.paths.length).map((r) => r.receiver)).toEqual(['EICAS']);
  });
  it('answers for one source alone, whatever the others do', () => {
    const q = project({ L: 'P', R: 'P', F1: 'S' }, [lru('L', 'CAN-A'), lru('R', 'CAN-B'), lru('F1', 'CAN-A')], [on('R1', 'CAN-A'), on('R2', 'CAN-B')]);
    const [l, r, f] = q.devices;
    expect(ids(pathsBetween(q, STATUS, [l], f))).toEqual(['R1']);
    expect(pathsBetween(q, STATUS, [r], f)).toEqual([]);
  });
});
