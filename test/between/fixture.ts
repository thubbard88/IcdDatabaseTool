import { named } from '../../src/storage/names';
import { toMessages } from '../../src/webview/lib/instances/form';
import { install, transmit, wire } from '../../src/webview/lib/instances/installations';
import { addDefinition, addInterface, release } from '../../src/webview/lib/instances/revisions';
import type { Edited, InstanceDesign } from '../../src/webview/lib/instances/types';
import { emptyProject } from '../../src/webview/model/empty';
import { sampleProject } from '../../src/webview/model/sample';
import type { Bus, DeviceType, Frame, PortType, Project, Signal } from '../../src/webview/model/types';
import { done, giver } from '../instances/fixtures';

/**
 * The trial of issue 370, all made up: a radio altimeter that only sends on CAN-B, two flight control computers without a
 * specification whose CAN2 only receives, and a bought unit that waits for a word nobody sends.
 */
const can = (id: string, direction: PortType['direction']): PortType => ({ id, protocol: 'CAN', variant: 'CAN 2.0B', direction, rates: [500_000] });
const a429 = (id: string, direction: PortType['direction']): PortType => ({ id, protocol: 'ARINC 429', direction, rates: [100_000] });
export const RA = 'ICD-LRU-0001', FCC = 'ICD-LRU-0002', GPWC = 'ICD-LRU-0003';
const TYPES: DeviceType[] = [
  { id: RA, name: 'Radio altimeter', ports: [can('CAN1', 'Transmit'), a429('A429 TX1', 'Transmit')] },
  { id: FCC, name: 'Flight control computer', ports: [can('CAN2', 'Receive'), a429('A429 RX1', 'Receive')] },
  { id: GPWC, name: 'Ground proximity warning computer', ports: [a429('A429 RX1', 'Receive')] },
];
const height: Signal = { id: 'ICD-SIG-0001', name: '[Radio Height]', type: 'float', unit: 'ft', min: 0, max: 2000, range: '0 to 2000', resolution: '0.125', rateHz: 20, latencyMs: 50 };
const COLOR = '#4ea1d3';
const word = (label: string): Frame => ({
  id: '', label, address: `0${label}`, rateHz: 20, signalIds: [height.id], code: { name: `Label_${label}`, bytes: 4 },
  layout: { unit: 'bit', total: 32, perRow: 32, major: 8, reversed: true, origin: 1, colLeft: '', colRight: '', tickNote: '', fields: [
    { tag: 'LBL', name: 'Label', start: 0, len: 8, color: COLOR, detail: '', code: { name: `label_${label}`, value: 'u8', raw: 'u8' } },
    { tag: 'VAL', name: 'Radio Height', start: 10, len: 19, color: COLOR, detail: '', signalId: height.id, code: { name: 'radio_height', unit: 'ft', value: 'float', raw: 'i32', bitLength: 19, scale: 0.125 } },
  ] },
});
const frame = (address: string): Frame => ({
  id: '', address, rateHz: 20, payloadBytes: 8, signalIds: [height.id], code: { name: `Frame_${address}`, bytes: 8 },
  layout: { unit: 'bit', total: 64, perRow: 8, major: 8, reversed: true, origin: 0, colLeft: '', colRight: '', tickNote: '', fields: [
    { tag: 'VAL', name: 'Radio Height', start: 0, len: 16, color: COLOR, detail: '', signalId: height.id, code: { name: 'radio_height', unit: 'ft', value: 'float', raw: 'u16', scale: 0.125 } },
  ] },
});

export interface Trial { p: Project; d: InstanceDesign; id: (name: string) => string; bus: (name: string) => string; height: string; expected: string; command: string }
export interface Options {
  /** More radio altimeters than RA-1, of the same hardware and specification. */
  altimeters?: number;
  /** The specification of the radio altimeter, and what it names, is released. */
  released?: boolean;
  /** The flight control computers have a description that they are not installed from. */
  fccDescribed?: boolean;
  /** FCC-A sends a message that no description has. */
  fccSends?: boolean;
  /** The bus A429-RA, with only the altimeter on it. Without, its receivers have their ports on it. */
  alone?: boolean;
  /** RA_Height is packed for ARINC 429 too, and sent on no bus yet. */
  both?: boolean;
  /** The bought unit has no specification yet, and a CAN port on CAN-B besides. */
  bought?: boolean;
  /** The radio altimeter describes a word of its own that is the same on the wire as what the bought unit waits for. */
  alike?: boolean;
}

export function trial({ altimeters = 1, released, fccDescribed, fccSends, alone, both, bought, alike }: Options = {}): Trial {
  const newId = giver(0);
  const old = sampleProject();
  const bus = (like: string, name: string, id: number, settings: Bus['settings']): Bus => ({ ...structuredClone(old.buses.find((b) => b.name === like)!), id: `ICD-BUS-000${id}`, name, code: name, diagram: { kind: 'bar', x: 80, y: 200 * id, w: 280 }, settings });
  let d = {
    ...structuredClone(emptyProject().committed), signals: [height], subsystems: [{ id: 'nav', name: 'Navigation' }], deviceTypes: structuredClone(TYPES),
    buses: [{ ...bus('CAN-A', 'CAN-B', 1, [['Variant', 'Classic CAN 2.0'], ['Identifier length', '11-bit']]), protocol: 'CAN', kind: 'CAN', bitRate: 500_000 }, bus('A429-TX3', 'A429-RA', 2, old.buses.find((b) => b.name === 'A429-TX3')!.settings)],
    definitions: [], interfaces: [], messages: [], subscriptions: [], realizations: [], devices: [], mappings: [],
  } as unknown as InstanceDesign;
  delete (d as { roles?: unknown }).roles;
  const change = (x: Edited) => { d = done(x); };
  const define = (name: string, frames: Frame[], protocol: string, more: InstanceDesign['definitions'][number]['revisions'][number]['encodings'] = []) => {
    change(addDefinition(d, { name, subsystemId: 'nav', signalIds: [height.id], requirements: [], encodings: [{ id: '', name: protocol, frames }, ...more] }, '1.0', newId));
    return d.definitions.at(-1)!.revisions[0];
  };
  const sent = define('RA_Height', [frame('0x320')], 'CAN', both ? [{ id: '', name: 'ARINC 429', frames: [word('165')] }] : []);
  const expected = define('GPWC_RadioHeightIn', [word('164')], 'ARINC 429');
  const same = alike ? define('RA_HeightWord', [word('164')], 'ARINC 429') : undefined;
  const command = define('FCC_RA_Cmd', [frame('0x330')], 'CAN');
  const describe = (name: string, type: string, outputs: { r: typeof sent; ports: string[] }[], inputs: { name: string; r: typeof sent; ports: string[] }[]) => {
    change(addInterface(d, { name, typeIds: [type],
      outputs: outputs.map((o) => ({ id: '', definition: o.r.id, required: true, ports: o.ports, encodings: [o.r.encodings[0].id], configurable: [] })),
      inputs: inputs.map((i) => ({ id: '', name: i.name, accepts: [i.r.id], required: true, ports: i.ports })) }, '1.0', newId));
    return d.interfaces.at(-1)!.revisions[0].id;
  };
  const ra = describe('Radio altimeter', RA, [{ r: sent, ports: ['CAN1'] }, ...(same ? [{ r: same, ports: ['A429 TX1'] }] : [])], []);
  const gpwc = bought ? undefined : describe('Ground proximity warning computer', GPWC, [], [{ name: 'Radio height', r: expected, ports: ['A429 RX1'] }]);
  if (fccDescribed) describe('Flight control computer', FCC, [{ r: command, ports: ['CAN2'] }], []);
  if (released) for (const id of [sent.id, ra]) change(release(d, id, 'A. Reviewer', '2026-12-25'));

  const [canB, line] = d.buses.map((b) => b.id);
  const put = (name: string, typeId: string, revision: string, wires: Record<string, string>) => {
    change(install(d, { name, title: name, typeId, interfaceRevision: revision, diagram: { x: 100 * d.devices.length, y: 0 } }, newId));
    const x = d.devices.at(-1)!;
    for (const [port, to] of Object.entries(wires)) change(wire(d, x.id, x.ports.find((q) => q.name === port)!.id, to));
    return x;
  };
  for (let i = 1; i <= altimeters; i++) {
    const x = put(`RA-${i}`, RA, ra, { CAN1: canB, ...(i === 1 ? { 'A429 TX1': line } : {}) });
    if (i === 1 && !both) change(transmit(d, d.messages.find((m) => m.publisher === x.id)!.id, { bus: canB, port: 'P1' }, newId));
  }
  if (gpwc) put('GPWC-1', GPWC, gpwc, alone ? {} : { 'A429 RX1': line });
  else {
    d.deviceTypes!.find((t) => t.id === GPWC)!.ports.push(can('CAN1', 'Receive'));
    d.devices.push({ id: newId('device'), name: 'GPWC-1', title: 'Ground proximity warning computer', typeId: GPWC, diagram: { x: 0, y: 200 }, ports: [{ id: 'P1', name: 'A429 RX1', bus: line, portId: 'A429 RX1' }, { id: 'P2', name: 'CAN1', bus: canB, portId: 'CAN1' }] });
  }
  for (const name of ['FCC-A', 'FCC-B']) {
    d.devices.push({ id: newId('device'), name, title: 'Flight control computer', typeId: FCC, diagram: { x: 0, y: 400 }, ports: [{ id: 'P1', name: 'CAN2', bus: canB, portId: 'CAN2' }, { id: 'P2', name: 'A429 RX1', bus: '', portId: 'A429 RX1' }] });
  }
  const id = (name: string) => d.devices.find((x) => x.name === name)!.id;
  if (fccSends) {
    const status = define('FCC_Status', [frame('0x340')], 'CAN');
    d.messages.push({ id: newId('message'), definition: status.id, publisher: id('FCC-A'), code: 'FCC_A' });
  }

  const { definitions, interfaces, messages, subscriptions, realizations } = d;
  const design = { ...toMessages(d), devices: d.devices, mappings: d.mappings, records: { definitions, interfaces, messages, subscriptions, realizations } };
  return {
    p: named(structuredClone({ ...emptyProject(), ...design, committed: design }) as unknown as Project), d, id,
    bus: (name) => d.buses.find((b) => b.name === name)!.id, height: sent.id, expected: expected.id, command: command.id,
  };
}
