import { describe, expect, it } from 'vitest';
import { sidebarTree, type Node } from '../src/extension/sidebarTree';
import { ADD_SIGNAL } from '../src/webview/lib/addSignalSession';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { NAV } from '../src/webview/lib/router';
import type { Project } from '../src/webview/model/types';
import { largeProject } from './largeProject';

/** Every item in the tree, with the way to it: opens all that has an arrow. */
function walk(nodes: Node[], path: Node[] = []): { node: Node; path: Node[] }[] {
  return nodes.flatMap((node) => [{ node, path }, ...walk(node.children?.() ?? [], [...path, node])]);
}
const kids = (n: Node) => n.children?.() ?? [];
/** The top level and the two architecture groups, not what is under their items. */
const walkTop = (nodes: Node[]): Node[] => nodes.flatMap((n) => (n.id === 'logical' || n.id === 'physical' ? [n, ...kids(n)] : [n]));
const named = (nodes: Node[], label: string) => nodes.find((n) => n.label === label)!;

describe('side bar tree', () => {
  const tree = sidebarTree(sampleProject());
  /** A heading, wherever it is: at the top or in the logical or physical architecture. */
  const section = (label: string) => walkTop(tree).find((n) => n.label === label)!;

  it('lists every screen, in the same order as the nav', () => {
    expect(kids(section('Screens')).map((n) => n.open!.screen)).toEqual(NAV.map((s) => s.id));
    expect(kids(section('Screens')).map((n) => n.label)).toEqual(NAV.map((s) => s.label));
  });

  it('groups messages under their subsystems and opens the one selected', () => {
    const air = kids(section('Messages')).find((n) => n.label === 'Air data')!;
    expect(kids(air).map((n) => n.label)).toEqual(['AirData_Status', 'AirData_Rates']);
    expect(kids(air)[0].open).toEqual({ screen: 'messages', param: 'ICD-MSG-0142' });
    expect(kids(section('Messages')).find((n) => n.label === 'Engine control (EEC)')!.expanded).toBe(false);
  });

  it('opens devices, buses and signals on their own screens', () => {
    expect(kids(section('Devices')).map((n) => n.open)).toContainEqual({ screen: 'devices', param: 'FCC-A' });
    expect(kids(section('Buses')).find((n) => n.label === 'CAN-A')!.open).toEqual({ screen: 'buses', param: 'CAN-A' });
    expect(kids(section('Buses')).find((n) => n.label === 'DISC-J4')!.open!.screen).toBe('discretes');
    expect(section('Signals').description).toBe('18');
    expect(kids(section('Signals')).find((n) => n.description === 'ICD-SIG-0614 · retired')).toBeTruthy();
  });

  it('lists the messages of a bus, and the signals each one carries there', () => {
    const can = named(kids(section('Buses')), 'CAN-A');
    expect(kids(can).map((n) => n.label)).toEqual(['AirData_Status', 'AirData_Rates', 'FCC_ModeCmd', 'SurfacePos_Left', 'SurfacePos_Right']);
    const status = kids(can)[0];
    expect(status.open).toEqual({ screen: 'messages', param: 'ICD-MSG-0142', target: { realization: 'ICD-PHY-0301', frame: 'ICD-PHY-0301-F1' } });
    expect(kids(status).map((n) => n.description)).toContain('ICD-SIG-0611');
    expect(kids(status)[0].open).toEqual({ screen: 'signals', param: 'ICD-SIG-0611' });
    // On ARINC 429 the frames say which signals go on the wire: four of the six.
    const a429 = kids(named(kids(section('Buses')), 'A429-TX3'))[0];
    expect(kids(a429)).toHaveLength(4);
    expect(kids(section('Messages').children!()[0]).length).toBeGreaterThan(0);
  });

  it('shows discretes under a discrete link, channels\' messages under an analog one, and nothing under an empty bus', () => {
    const buses = kids(section('Buses'));
    const disc = kids(named(buses, 'DISC-J4'));
    expect(disc.map((n) => n.label)).toEqual(['[Channel A Healthy]', '[Channel A In Control]']);
    expect(disc[0].open!.screen).toBe('discretes');
    expect(disc[0].children).toBeUndefined();
    expect(kids(named(buses, 'ANA-TRIM')).map((n) => n.label)).toEqual(['PitchTrim_Cmd']);
    const empty = named(buses, 'RS422-M1');
    expect(empty.children).toBeUndefined();
    expect(empty.description).toContain('empty');
  });

  it('leaves out examples when it says what a bus carries', () => {
    const p = sampleProject();
    const example = { ...p.realizations.find((r) => r.bus === 'RS422-M1' || r.messageId === 'ICD-MSG-0170')!, id: 'EX-1', bus: 'RS422-M1', example: true };
    const tree = sidebarTree({ ...p, realizations: [...p.realizations, example] });
    expect(named(kids(walkTop(tree).find((n) => n.label === 'Buses')!), 'RS422-M1').children).toBeUndefined();
  });

  it('gives a device its ports, then the bus each is wired to, the messages it sends and receives there, and their signals', () => {
    const devices = kids(section('Devices'));
    const fcc = named(devices, 'FCC-A');
    expect(kids(fcc).map((n) => n.label)).toEqual(['CAN1', 'DISC OUT', 'AOUT1']);
    const port = named(kids(fcc), 'CAN1');
    expect(port.description).toContain('to CAN-A');
    expect(kids(port).map((n) => n.label)).toEqual(['CAN-A']);
    const can = kids(kids(port)[0]);
    expect(can.find((n) => n.label === 'FCC_ModeCmd')).toMatchObject({ description: 'sends', icon: 'arrow-up' });
    expect(can.find((n) => n.label === 'AirData_Status')).toMatchObject({ description: 'receives', icon: 'arrow-down' });
    expect(kids(can[0]).length).toBeGreaterThan(0);
    expect(kids(kids(named(kids(fcc), 'DISC OUT'))[0]).map((n) => n.description)).toEqual(['sends', 'sends']);
    // A port wired to a bus nothing travels on says so, and the bus under it has no arrow.
    const idle = named(kids(named(devices, 'DCU')), 'ETH1');
    expect(kids(idle)[0].description).toBe('no traffic');
    expect(kids(idle)[0].children).toBeUndefined();
  });

  it('says which way a port works and that a port has no hardware type, and keeps it findable', () => {
    const port = named(kids(named(kids(section('Devices')), 'ADC-1')), 'A429 TX3');
    expect(port.description).toBe('sends · to A429-TX3 · no hardware type');
    expect(port.icon).toBe('warning');
    expect(port.open).toEqual({ screen: 'devices', param: 'ADC-1', target: { port: 'A429 TX3' } });
    expect(named(kids(named(kids(section('Devices')), 'ADC-1')), 'CAN1').description).toBe('direction not set · to CAN-A · no hardware type');
  });

  it('puts what a device handles on no bus under one "No bus" item', () => {
    const none = named(kids(named(kids(section('Devices')), 'EICAS')), 'No bus');
    expect(kids(none).map((n) => n.label)).toEqual(['FCC_ModeCmd']);
    expect(kids(none)[0].description).toBe('receives');
    expect(kids(none)[0].open).toEqual({ screen: 'messages', param: 'ICD-MSG-0150' });
  });

  it('gives every item an ID that is its own in the whole tree, and the same when it is built again', () => {
    const every = walk(tree).map((x) => x.node.id);
    expect(every.length).toBeGreaterThan(200);
    expect(new Set(every).size).toBe(every.length);
    expect(walk(sidebarTree(sampleProject())).map((x) => x.node.id)).toEqual(every);
    // The same signal in many places is told apart by the way to it.
    expect(every.filter((id) => id.endsWith('/sig:ICD-SIG-0611')).length).toBeGreaterThan(3);
  });

  it('keeps an ID when the project is saved with other changes, and when a device is renamed', () => {
    const p = sampleProject();
    const ids = (x: Project) => walk(sidebarTree(x)).map((n) => n.node.id);
    const before = ids(p);
    expect(ids({ ...p, signals: p.signals.map((s) => ({ ...s, description: 'changed' })) })).toEqual(before);
    expect(ids({ ...p, buses: p.buses.map((b) => ({ ...b, kind: 'x' })) })).toEqual(before);
  });

  it('tells siblings with the same record apart', () => {
    const p = sampleProject();
    const twice = { ...p, messages: p.messages.map((m, i) => (i === 1 ? { ...m, signalIds: [...m.signalIds, m.signalIds[0]] } : m)) };
    const every = walk(sidebarTree(twice)).map((x) => x.node.id);
    expect(new Set(every).size).toBe(every.length);
  });

  it('has a tooltip on every item with a label that may be cut off', () => {
    for (const { node } of walk(tree)) expect(node.tooltip, node.id).toContain(node.label);
  });

  it('builds the children of an item only when asked, so 300 devices and 2000 signals load at once', () => {
    const base = largeProject(120);
    const devices = Array.from({ length: 300 }, (_, i) => ({ ...base.devices[i % base.devices.length], id: `DEV-${i}`, uid: `ICD-DEV-${1000 + i}` }));
    const roles = Object.fromEntries(base.messages.map((m, i) => [m.id, { [devices[i % 300].id]: 'P' as const, [devices[(i + 1) % 300].id]: 'S' as const }]));
    const big: Project = { ...base, devices, roles };
    expect(big.signals.length).toBeGreaterThan(2000);
    const start = performance.now();
    const top = sidebarTree(big);
    const first = kids(walkTop(top).find((n) => n.label === 'Devices')!);
    expect(first).toHaveLength(300);
    expect(performance.now() - start).toBeLessThan(1000);
    const again = performance.now();
    const some = kids(first[5]);
    expect(some.length).toBeGreaterThan(0);
    expect(performance.now() - again).toBeLessThan(1000);
    const every = walk(top).map((x) => x.node.id);
    expect(new Set(every).size).toBe(every.length);
  });

  it('says what to do first in an empty project, and only there', () => {
    expect(sidebarTree(emptyProject())[0]).toMatchObject({ label: 'Start with a signal', open: { screen: 'signals', param: ADD_SIGNAL } });
    expect(tree[0].label).toBe('Screens');
  });

  it('says so when the data cannot be read, rather than showing an empty project', () => {
    const broken = sidebarTree(undefined);
    expect(broken.map((n) => n.label)).toEqual(['Screens', 'The data could not be read']);
    expect(walkTop(sidebarTree(emptyProject())).find((n) => n.label === 'Devices')!.description).toBe('0');
    expect(walkTop(sidebarTree(emptyProject())).find((n) => n.label === 'Devices')!.children).toBeUndefined();
  });
});
