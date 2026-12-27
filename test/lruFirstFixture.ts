import { named } from '../src/storage/names';
import { toMessages } from '../src/webview/lib/instances/form';
import { install, transmit, wire } from '../src/webview/lib/instances/installations';
import { addDefinition, addInterface } from '../src/webview/lib/instances/revisions';
import { subscribe } from '../src/webview/lib/instances/subscriptions';
import type { Edited, InstanceDesign, NewId } from '../src/webview/lib/instances/types';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import type { Bus, CodeField, DeviceType, Frame, Layout, LayoutField, PortType, Project, Signal } from '../src/webview/model/types';
import { done, giver } from './instances/fixtures';

/**
 * The starting points of the LRU-first workflow (issue #307), all made up and made with the edits that a person makes.
 *
 * - `described`: one ADAHRS description alone, with no bus and no installed LRU.
 * - `installed`: three ADAHRS and four FCCs, each FCC reading Calibrated Airspeed from all three.
 * - `twoPaths`: the same, with FCC-A also reached by ADAHRS-L over CAN-A.
 */

export const ADAHRS = 'ICD-LRU-0001';
export const FCC = 'ICD-LRU-0002';
export const ADAHRS_NAMES = ['ADAHRS-L', 'ADAHRS-C', 'ADAHRS-R'];
export const FCC_NAMES = ['FCC-A', 'FCC-B', 'FCC-C', 'FCC-D'];
/** The A429 bus of each ADAHRS, in the order of `ADAHRS_NAMES`. */
export const A429_BUSES = ['A429-TX3', 'A429-TX4', 'A429-TX5'];
export const CAS = 'ICD-SIG-0001';

const a429 = (id: string, direction: PortType['direction']): PortType => ({ id, protocol: 'ARINC 429', direction, rates: [100_000] });
const can = (id: string, direction: PortType['direction']): PortType => ({ id, protocol: 'CAN', variant: 'CAN 2.0B', direction, rates: [500_000] });
const adahrsType: DeviceType = {
  id: ADAHRS, name: 'ADAHRS', manufacturer: 'Example Avionics', partNumber: 'AH-100', revision: 'A',
  ports: [a429('A429-TX1', 'Transmit'), a429('A429-TX2', 'Transmit'), can('CAN1', 'Bidirectional')],
};
const fccType: DeviceType = {
  id: FCC, name: 'Flight Control Computer', partNumber: 'FCC-700', revision: 'A',
  ports: [can('CAN1', 'Receive'), a429('RX1', 'Receive'), a429('RX2', 'Receive'), a429('RX3', 'Receive')],
};

/** A number as a supplier gives it, with how it is put into bits. */
interface Num { name: string; unit: string; min: number; max: number; res: number; label: string }
const AIR: Num[] = [
  { name: 'Calibrated Airspeed', unit: 'kt', min: 0, max: 512, res: 0.0625, label: '206' },
  { name: 'Baro Altitude', unit: 'ft', min: -2000, max: 50000, res: 4, label: '203' },
  { name: 'Mach', unit: '', min: 0, max: 1, res: 0.001, label: '205' },
  { name: 'Static Air Temp', unit: 'degC', min: -100, max: 80, res: 0.25, label: '213' },
];
const ATTITUDE: Num[] = [
  { name: 'Pitch Angle', unit: 'deg', min: -90, max: 90, res: 0.02, label: '324' },
  { name: 'Roll Angle', unit: 'deg', min: -180, max: 180, res: 0.025, label: '325' },
  { name: 'True Heading', unit: 'deg', min: 0, max: 360, res: 0.025, label: '314' },
  { name: 'Yaw Rate', unit: 'deg/s', min: -100, max: 100, res: 0.02, label: '330' },
];
const BOOLS = { AirData: ['Air Data Valid', 'Pitot Heat On'], Attitude: ['Attitude Valid', 'Heading Valid'] };
const STATUS_LABEL = { AirData: '270', Attitude: '271' };
const CAN_ID = { AirData: '0x18F', Attitude: '0x190' };
export const RATE_HZ = 50;
/** What the aircraft needs, below what the supplier sends by default. */
export const NEEDED_HZ = 40;
/** The supplier's processing delay. It covers the wait for a period at 50 Hz, and still at 25 Hz. */
const DELAY_MS = 50;

const COLOR = '#4ea1d3';
const field = (tag: string, name: string, start: number, len: number, code: CodeField, signalId?: string): LayoutField => ({
  tag, name, start, len, color: COLOR, detail: `bits ${start}–${start + len - 1}`, code, ...(signalId ? { signalId } : {}),
});
const layout = (total: number, origin: number, fields: LayoutField[]): Layout => ({
  unit: 'bit', total, perRow: total === 64 ? 8 : 32, major: 8, reversed: true, origin, colLeft: '', colRight: '', tickNote: '', fields,
});
const codeName = (name: string) => name.toLowerCase().replaceAll(' ', '_');
const numberCode = (n: Num, raw: 'i32' | 'u16', bitLength: number): CodeField => ({
  name: codeName(n.name), ...(n.unit ? { unit: n.unit } : {}), value: 'float', raw, bitLength, scale: n.res,
  ...(n.min < 0 ? { offset: n.min } : {}),
});
const boolCode = (name: string): CodeField => ({ name: codeName(name), value: 'bool', raw: 'u8' });

type Msg = 'AirData' | 'Attitude';
/** One ARINC 429 word for each number, and one discrete word for the two bools. */
function words(message: Msg, numbers: Num[], ids: Map<string, string>): Omit<Frame, 'id'>[] {
  const label = (octal: string) => field('LBL', 'Label', 0, 8, { name: `label_${octal}`, value: 'u8', raw: 'u8' });
  const word = (octal: string, names: string[], fields: LayoutField[]): Omit<Frame, 'id'> => ({
    label: octal, address: `0${octal}`, rateHz: RATE_HZ, signalIds: names.map((n) => ids.get(n)!),
    layout: layout(32, 1, [label(octal), ...fields]), code: { name: `Label_${octal}`, bytes: 4 },
  });
  return [
    ...numbers.map((n) => word(n.label, [n.name], [field('VAL', n.name, 10, 19, numberCode(n, 'i32', 19), ids.get(n.name))])),
    word(STATUS_LABEL[message], BOOLS[message], BOOLS[message].map((b, i) => field('BIT', b, 10 + i, 1, boolCode(b), ids.get(b)))),
  ];
}
/** The same numbers and bools in one frame. */
function frame(message: Msg, numbers: Num[], ids: Map<string, string>): Omit<Frame, 'id'> {
  const names = [...numbers.map((n) => n.name), ...BOOLS[message]];
  return {
    address: CAN_ID[message], rateHz: RATE_HZ, payloadBytes: 8, signalIds: names.map((n) => ids.get(n)!),
    layout: layout(64, 0, [
      ...numbers.map((n, i) => field('VAL', n.name, i * 14, 14, numberCode(n, 'u16', 14), ids.get(n.name))),
      ...BOOLS[message].map((b, i) => field('BIT', b, 56 + i, 1, boolCode(b), ids.get(b))),
    ]),
    code: { name: message, bytes: 8 },
  };
}

/** The words of the signals of the specification. The end-to-end limit is the aircraft's, and is added on installation. */
function signalsOfSpec(): Signal[] {
  const num = (n: Num): Signal => ({
    id: '', name: `[${n.name}]`, type: 'float', ...(n.unit ? { unit: n.unit } : {}), min: n.min, max: n.max, range: `${n.min} to ${n.max}`,
    resolution: String(n.res), rateHz: NEEDED_HZ, latencyMs: DELAY_MS, staleAfter: '100 ms', valueOnLoss: 'the last valid value',
  });
  const bool = (name: string): Signal => ({ id: '', name: `[${name}]`, type: 'bool', rateHz: NEEDED_HZ, latencyMs: DELAY_MS, staleAfter: '100 ms', valueOnLoss: 'false' });
  const need: Signal[] = [
    { id: '', name: '[Baro Setting]', type: 'float', unit: 'hPa', min: 800, max: 1100, range: '800 to 1100', resolution: '0.1', rateHz: 5, latencyMs: DELAY_MS, staleAfter: '1 s', valueOnLoss: '1013.25' },
    { id: '', name: '[Weight On Wheels]', type: 'bool', rateHz: 10, latencyMs: DELAY_MS, staleAfter: '500 ms', valueOnLoss: 'false' },
  ];
  return [...AIR.map(num), ...BOOLS.AirData.map(bool), ...ATTITUDE.map(num), ...BOOLS.Attitude.map(bool), ...need]
    .map((s, i) => ({ ...s, id: `ICD-SIG-${String(i + 1).padStart(4, '0')}` }));
}

interface Made { d: InstanceDesign; newId: NewId }

/** The ADAHRS description, and nothing of an aircraft: no bus, no installed LRU, no published message. */
function describeAdahrs(): Made {
  const newId = giver(0);
  const signals = signalsOfSpec();
  const ids = new Map(signals.map((s) => [s.name.slice(1, -1), s.id]));
  let d: InstanceDesign = {
    ...structuredClone(emptyProject().committed), signals, subsystems: [{ id: 'air', name: 'Air data' }], deviceTypes: [adahrsType],
    definitions: [], interfaces: [], messages: [], subscriptions: [], realizations: [], devices: [], mappings: [],
  } as unknown as InstanceDesign;
  delete (d as { roles?: unknown }).roles;
  const change = (next: Edited) => { d = done(next); };

  const addMessage = (name: string, signalNames: string[], encodings: { name: string; frames: Omit<Frame, 'id'>[] }[]) => {
    change(addDefinition(d, {
      name, subsystemId: 'air', signalIds: signalNames.map((n) => ids.get(n)!), requirements: [],
      encodings: encodings.map((e) => ({ id: '', name: e.name, frames: e.frames.map((f) => ({ ...f, id: '' })) })),
    }, '1.0', newId));
    return d.definitions.at(-1)!.revisions[0];
  };
  const sent = (['AirData', 'Attitude'] as const).map((message) => {
    const numbers = message === 'AirData' ? AIR : ATTITUDE;
    return addMessage(message, [...numbers.map((n) => n.name), ...BOOLS[message]], [
      { name: 'ARINC 429', frames: words(message, numbers, ids) }, { name: 'CAN', frames: [frame(message, numbers, ids)] },
    ]);
  });
  // What the ADAHRS needs. Who sends it is not known, so these have a packing and no publisher.
  const oneFrame = (name: string, address: string, signal: string, rateHz: number, value: 'float' | 'bool') => addMessage(name, [signal], [{
    name: 'CAN', frames: [{
      address, rateHz, payloadBytes: 2, signalIds: [ids.get(signal)!], code: { name, bytes: 2 },
      layout: layout(16, 0, [field('VAL', signal, 0, value === 'bool' ? 1 : 16, value === 'bool' ? boolCode(signal) : { name: codeName(signal), unit: 'hPa', value, raw: 'u16', scale: 0.1 }, ids.get(signal))]),
    }],
  }]);
  const needs = [oneFrame('BaroSetting', '0x200', 'Baro Setting', 5, 'float'), oneFrame('AirGround', '0x201', 'Weight On Wheels', 10, 'bool')];

  change(addInterface(d, {
    name: 'ADAHRS interface', typeIds: [ADAHRS],
    // The attitude output is optional: nobody here reads it, so an installed ADAHRS does not send it.
    outputs: sent.map((r, i) => ({
      id: '', definition: r.id, required: i === 0, ports: [i ? 'A429-TX2' : 'A429-TX1', 'CAN1'],
      encodings: r.encodings.map((e) => e.id), configurable: ['rate', 'address'],
    })),
    inputs: ['Baro correction', 'Weight on wheels'].map((name, i) => ({ id: '', name, accepts: [needs[i].id], required: true, ports: ['CAN1'] })),
  }, '1.0', newId));
  return { d, newId };
}

const AIR_INPUTS = ['Air data L', 'Air data C', 'Air data R'];
const AIR_PORTS = [['RX1', 'CAN1'], ['RX2'], ['RX3']];

/** Installs and connects. With `secondPath`, ADAHRS-L also sends AirData on CAN-A, which only FCC-A is on. */
function installAll(secondPath: boolean): Made {
  const { d: described, newId } = describeAdahrs();
  let d = described;
  const change = (next: Edited) => { d = done(next); };
  const old = sampleProject();
  const like = (name: string) => old.buses.find((b) => b.name === name)!;
  const bus = (from: string, name: string, id: number): Bus => ({ ...like(from), id: `ICD-BUS-${String(id).padStart(4, '0')}`, name, code: name, diagram: { kind: 'bar', x: 80 + 300 * id, y: 280, w: 280 } });
  d.buses = [...A429_BUSES.map((name, i) => bus('A429-TX3', name, i + 1)), ...(secondPath ? [bus('CAN-A', 'CAN-A', 4)] : [])];
  d.signals = d.signals.map((s) => (AIR.some((n) => `[${n.name}]` === s.name) || BOOLS.AirData.some((b) => `[${b}]` === s.name) ? { ...s, endToEndMs: 100 } : s));
  d.deviceTypes = [...d.deviceTypes!, fccType];

  const [air] = d.definitions[0].revisions;
  change(addInterface(d, {
    name: 'FCC-700 interface', typeIds: [FCC], outputs: [],
    inputs: AIR_INPUTS.map((name, i) => ({ id: '', name, accepts: [air.id], required: true, ports: AIR_PORTS[i] })),
  }, '1.0', newId));
  const [sends, reads] = d.interfaces.map((x) => x.revisions[0]);
  const last = () => d.devices.at(-1)!;
  const portOf = (name: string) => last().ports.find((p) => p.name === name)!.id;

  const sources: string[] = [];
  ADAHRS_NAMES.forEach((name, i) => {
    change(install(d, { name, title: 'Air data and attitude', typeId: ADAHRS, interfaceRevision: sends.id, subsystemId: 'air', redundancy: { group: 'ADAHRS', channel: name.at(-1)! }, diagram: { x: 160 + 400 * i, y: 80 } }, newId));
    const m = d.messages.find((x) => x.publisher === last().id && x.definition === air.id)!.id;
    sources.push(m);
    const tx = portOf('A429-TX1');
    change(wire(d, last().id, tx, d.buses[i].id));
    change(transmit(d, m, { bus: d.buses[i].id, port: tx, encodingId: air.encodings[0].id }, newId));
    if (secondPath && i === 0) {
      change(wire(d, last().id, portOf('CAN1'), d.buses[3].id));
      change(transmit(d, m, { bus: d.buses[3].id, port: portOf('CAN1'), encodingId: air.encodings[1].id }, newId));
    }
  });
  FCC_NAMES.forEach((name, i) => {
    change(install(d, { name, title: 'Flight control computer', typeId: FCC, interfaceRevision: reads.id, redundancy: { group: 'FCC', channel: name.at(-1)! }, diagram: { x: 80 + 300 * i, y: 440 } }, newId));
    const { id } = last();
    last().sampling = { method: 'zoh', rateHz: 100 };
    A429_BUSES.forEach((_, k) => change(wire(d, id, portOf(`RX${k + 1}`), d.buses[k].id)));
    if (secondPath && i === 0) change(wire(d, id, portOf('CAN1'), d.buses[3].id));
    sources.forEach((messageId, k) => change(subscribe(d, { messageId, device: id, input: reads.inputs[k].id })));
  });
  // Pins, so that Checks has nothing to say about them.
  d.connectors = d.devices.map((x) => ({
    dev: x.id, ref: 'J1', type: 'DB-25', gender: 'pin',
    pins: Object.fromEntries(x.ports.filter((p) => p.bus).flatMap((p, i) => [
      [String(i * 2 + 1), [`${p.name}_A`, p.bus, 'In / out', 'Twisted pair', '']], [String(i * 2 + 2), [`${p.name}_B`, p.bus, 'In / out', `Pair with pin ${i * 2 + 1}`, '']],
    ])),
  }));
  return { d, newId };
}

/** As the workbench holds it, with nothing uncommitted. */
function project({ d }: Made): Project {
  const { definitions, interfaces, messages, subscriptions, realizations } = d;
  const design = { ...toMessages(d), devices: d.devices, mappings: d.mappings, records: { definitions, interfaces, messages, subscriptions, realizations } };
  return named(structuredClone({ ...emptyProject(), ...design, committed: design }) as unknown as Project);
}

export const described = (): Project => project(describeAdahrs());
export const installed = (): Project => project(installAll(false));
export const twoPaths = (): Project => project(installAll(true));
