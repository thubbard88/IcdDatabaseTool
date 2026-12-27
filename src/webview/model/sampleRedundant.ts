import { designOf } from '../../core/stored/migrate';
import { named } from '../../core/stored/names';
import { toMessages } from '../../core/instances/form';
import { install, transmit, wire } from '../../core/instances/installations';
import { addDefinition, addInterface, release } from '../../core/instances/revisions';
import { subscribe } from '../../core/instances/subscriptions';
import type { Edited, InstanceDesign, InstalledDevice, NewId } from '../../core/instances/types';
import { emptyProject } from '../../core/model/empty';
import { sampleProject } from './sample';
import type { Bus, Project } from '../../core/model/types';

/**
 * The second example: three air data computers of one kind, and four flight control computers that take their air data
 * from two of them, or from one. It is made with the edits that a person makes, so it is what the screens would give.
 *
 * Nothing in it is wrong. FCC-1 and FCC-4 leave the optional input Air data 2 unused, on purpose: that is said as
 * information, and is no error.
 */

const PREFIX: Partial<Record<Parameters<NewId>[0], [string, number]>> = {
  device: ['ICD-DEV-', 0], message: ['ICD-MSG-', 200], realization: ['ICD-PHY-', 400], definition: ['ICD-DEF-', 0], interface: ['ICD-IFC-', 0],
};
const PART: Partial<Record<Parameters<NewId>[0], string>> = { revision: 'R', output: 'O', input: 'I', encoding: 'E', encodingFrame: 'F', frame: 'F' };
/** The same numbers each time, so that two people who load it have the same project. */
function numbers(): NewId {
  const given = new Map<string, number>();
  return (kind, within) => {
    const [start, from] = PREFIX[kind] ?? [`${within}-${PART[kind]}`, 0];
    const n = (given.get(start) ?? from) + 1;
    given.set(start, n);
    return start + (PREFIX[kind] ? String(n).padStart(4, '0') : n);
  };
}
function done(x: Edited): InstanceDesign {
  if (x.problems.length) throw new Error(x.problems.join(' '));
  return x.design;
}

const DATE = '2026-12-24';
const BY = 'Example';
const ADC = 'ICD-LRU-0001';
const FCC = 'ICD-LRU-0002';
const CAN = { protocol: 'CAN', variant: 'CAN 2.0B', rates: [500_000] };

/** Few enough to follow by eye, and all are needed at the rate that the frame is sent at. */
const SIGNALS = [['[Calibrated Airspeed]', 'cas_kt', 'float32'], ['[Baro Altitude]', 'baro_alt_ft', 'float32'], ['[Air Data Valid]', 'valid', 'boolean']];
/** Five frames in a row that did not arrive. */
const STALE_AFTER = '100 ms';
const COUNTER = 'RollingCounter (protocol)';

function build(): InstanceDesign {
  const newId = numbers();
  const old = sampleProject();
  const status = old.messages.find((m) => m.name === 'AirData_Status')!;
  const signals = SIGNALS.map(([name]) => { const s = old.signals.find((x) => x.name === name)!; return { ...s, staleAfter: STALE_AFTER, valueOnLoss: s.type === 'bool' ? 'false' : 'the last valid value' }; });
  const frame = old.realizations.find((r) => r.messageId === status.id && r.bus === 'CAN-A')!.frames[0];
  const canA = old.buses.find((b) => b.name === 'CAN-A')!;
  const colors = ['CAN-A', 'A429-TX3', 'ETH-AV1'].map((name) => { const { color, fill } = old.buses.find((b) => b.name === name)!; return { color, fill }; });
  const buses = ['A', 'B', 'C'].map((x, i): Bus => ({ ...canA, ...colors[i], id: `ICD-BUS-000${i + 1}`, name: `CAN-${x}`, code: `CAN-${x}`, diagram: { kind: 'bar', x: 80 + 400 * i, y: 280, w: 320 } }));

  let d: InstanceDesign = {
    ...designOf(emptyProject()), signals, buses, subsystems: [{ id: 'air', name: 'Air data' }], definitions: [], interfaces: [], messages: [], subscriptions: [], realizations: [], devices: [], mappings: [],
    deviceTypes: [
      { id: ADC, name: 'ADC-500', ports: [{ ...CAN, id: 'CAN1', direction: 'Transmit' }] },
      { id: FCC, name: 'FCC-700', ports: [{ ...CAN, id: 'CAN1', direction: 'Receive' }, { ...CAN, id: 'CAN2', direction: 'Receive' }] },
    ],
  };
  delete (d as { roles?: unknown }).roles;

  const change = (next: Edited) => { d = done(next); };
  change(addDefinition(d, {
    name: 'AirData_Status', subsystemId: 'air', description: 'Air data of one air data computer. Three computers send it, each for itself.', signalIds: signals.map((s) => s.id), requirements: [],
    encodings: [{ id: '', name: 'CAN, 8 bytes', frames: [{ ...frame, id: '', layout: { ...frame.layout!, byteOrder: 'little', bitNumbering: 'lsb0', fields: frame.layout!.fields.filter((f) => f.name === COUNTER || SIGNALS.some(([name]) => f.name === name)) } }] }],
  }, '1.2', newId));
  const air = d.definitions[0].revisions[0];
  change(addInterface(d, {
    name: 'ADC-500 air data', typeIds: [ADC], inputs: [],
    outputs: [{ id: '', definition: air.id, required: true, ports: ['CAN1'], encodings: [air.encodings[0].id], configurable: ['address'] }],
  }, '1.2', newId));
  change(addInterface(d, {
    name: 'FCC-700 air data', typeIds: [FCC], outputs: [],
    inputs: ['Air data 1', 'Air data 2'].map((name, i) => ({ id: '', name, accepts: [air.id], required: i === 0, ports: [`CAN${i + 1}`] })),
  }, '1.0', newId));
  const [sends, reads] = d.interfaces.map((x) => x.revisions[0]);
  for (const r of [air, sends, reads]) change(release(d, r.id, BY, DATE));

  const last = (): InstalledDevice => d.devices[d.devices.length - 1];
  for (const [i, channel] of ['L', 'C', 'R'].entries()) {
    change(install(d, { name: `ADC-${channel}`, title: 'Air data computer', typeId: ADC, interfaceRevision: sends.id, subsystemId: 'air', redundancy: { group: 'ADC', channel }, diagram: { x: 160 + 400 * i, y: 80 } }, newId));
    change(wire(d, last().id, 'P1', buses[i].id));
    change(transmit(d, d.messages[i].id, { bus: buses[i].id, port: 'P1' }, newId));
  }
  const sources = d.messages.map((m) => m.id);
  for (const [i, from] of [[0], [0, 1], [1, 2], [2]].entries()) {
    change(install(d, { name: `FCC-${i + 1}`, title: 'Flight control computer', typeId: FCC, interfaceRevision: reads.id, redundancy: { group: 'FCC', channel: String(i + 1) }, diagram: { x: 80 + 300 * i, y: 440 } }, newId));
    const { id } = last();
    last().sampling = { method: 'zoh', rateHz: 100 };
    for (const [k, source] of from.entries()) {
      change(wire(d, id, `P${k + 1}`, buses[source].id));
      change(subscribe(d, { messageId: sources[source], device: id, input: reads.inputs[k].id }));
      const subscriptionId = d.subscriptions[d.subscriptions.length - 1].id;
      // One variable for each source, so that the software can compare them.
      d.mappings.push(...SIGNALS.map(([name, variable, type]) => ({ device: id, signalId: signals.find((s) => s.name === name)!.id, subscriptionId, variable: `air_${k + 1}.${variable}`, type, requirement: '' })));
    }
  }
  d.connectors = d.devices.map((x) => ({
    dev: x.id, ref: 'J1', type: 'DE-9', gender: 'pin',
    pins: Object.fromEntries(x.ports.filter((port) => port.bus).flatMap((port, i) => [
      [String(i * 2 + 1), [`${port.name}_H`, port.bus, 'In / out', 'Twisted pair, 120 Ω', '']], [String(i * 2 + 2), [`${port.name}_L`, port.bus, 'In / out', `Pair with pin ${i * 2 + 1}`, '']],
    ])),
  }));
  return d;
}

let made: Project | undefined;
/** As the workbench holds it. A new copy each time, with nothing shared. */
export function redundantExample(): Project {
  if (!made) {
    const d = build();
    const { definitions, interfaces, messages, subscriptions, realizations } = d;
    // The devices and the software mappings are the records themselves, with the revision they are pinned to and the source they are for. The rest that is read is worked out.
    const design = { ...toMessages(d), devices: d.devices, mappings: d.mappings, records: { definitions, interfaces, messages, subscriptions, realizations } };
    made = named({ ...emptyProject(), ...design, committed: design } as unknown as Project);
  }
  return structuredClone(made);
}
