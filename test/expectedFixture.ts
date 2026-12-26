import { named } from '../src/storage/names';
import { toMessages } from '../src/webview/lib/instances/form';
import { install, transmit, wire } from '../src/webview/lib/instances/installations';
import { addDefinition, addInterface } from '../src/webview/lib/instances/revisions';
import type { Edited, InstanceDesign, InterfaceInput } from '../src/webview/lib/instances/types';
import type { Unit } from '../src/webview/lib/expected/source';
import { emptyProject } from '../src/webview/model/empty';
import { asBus } from '../src/webview/lib/eligibility';
import type { Bus, DeviceType, Frame, PortType, Project, Signal } from '../src/webview/model/types';
import { done, giver } from './instances/fixtures';

/** One sender, one receiver, and what each of them has written down (issue #374). All made up. */

export const HEIGHT: Signal = { id: 'S1', name: '[Height]', type: 'float', unit: 'ft', min: 0, max: 8000, range: '0 to 8000', resolution: '0.5', rateHz: 10 };
export const GEAR: Signal = { id: 'S2', name: '[Gear Down]', type: 'bool', rateHz: 10 };

type Protocol = 'ARINC 429' | 'CAN';
export interface Written { name: string; signalIds?: string[]; frames: Partial<Record<Protocol, Frame[]>> }
export interface Made { project: Project; design: InstanceDesign; message: string; definition: string; input: InterfaceInput }

const port = (protocol: Protocol, direction: PortType['direction']): PortType => ({ id: protocol === 'CAN' ? 'CAN1' : 'A1', protocol, direction, rates: [protocol === 'CAN' ? 500_000 : 100_000] });
const type = (id: string, name: string, way: 'Transmit' | 'Receive'): DeviceType => ({ id, name, partNumber: id, revision: 'A', ports: [port('ARINC 429', way), port('CAN', way)] });
const bus = (protocol: Protocol): Bus => ({ ...asBus(protocol), id: protocol === 'CAN' ? 'ICD-BUS-2' : 'ICD-BUS-1', name: protocol === 'CAN' ? 'CAN-X' : 'A429-X', bitRate: protocol === 'CAN' ? 500_000 : 100_000 });

/** The sender uses every protocol that it has frames for. `accepts` are the revisions that the need names, in that order, or the one that is sent. */
export function aircraft({ sent, accepts }: { sent: Omit<Written, 'name'>; accepts: Written[] | 'sent' }): Made {
  const newId = giver(0);
  let d = {
    ...structuredClone(emptyProject().committed), signals: [HEIGHT, GEAR], subsystems: [{ id: 'x', name: 'X' }], deviceTypes: [type('ICD-LRU-1', 'Sender', 'Transmit'), type('ICD-LRU-2', 'Reader', 'Receive')],
    buses: [bus('ARINC 429'), bus('CAN')], definitions: [], interfaces: [], messages: [], subscriptions: [], realizations: [], devices: [], mappings: [],
  } as unknown as InstanceDesign;
  delete (d as { roles?: unknown }).roles;
  const change = (next: Edited) => { d = done(next); };
  const define = (w: Written) => {
    const encodings = Object.entries(w.frames).map(([name, frames]) => ({ id: '', name, frames: frames.map((f) => ({ ...f, id: '' })) }));
    change(addDefinition(d, { name: w.name, subsystemId: 'x', signalIds: w.signalIds ?? ['S1'], requirements: [], encodings }, '1.0', newId));
    return d.definitions.at(-1)!.revisions[0];
  };
  const own = define({ name: 'Sent', ...sent });
  const reads = accepts === 'sent' ? [own] : accepts.map(define);
  change(addInterface(d, { name: 'Sender interface', typeIds: ['ICD-LRU-1'], outputs: [{ id: '', definition: own.id, required: true, ports: ['A1', 'CAN1'], encodings: own.encodings.map((e) => e.id), configurable: ['layout', 'rate', 'address'] }], inputs: [] }, '1.0', newId));
  change(addInterface(d, { name: 'Reader interface', typeIds: ['ICD-LRU-2'], outputs: [], inputs: [{ id: '', name: 'Need', accepts: reads.map((r) => r.id), required: true, ports: ['A1', 'CAN1'] }] }, '1.0', newId));
  const place = (name: string, typeId: string, i: number) => {
    change(install(d, { name, title: name, typeId, interfaceRevision: d.interfaces[i].revisions[0].id, subsystemId: 'x', diagram: { x: 100 + 400 * i, y: 100 } }, newId));
    const { id, ports } = d.devices.at(-1)!;
    for (const p of ports) change(wire(d, id, p.id, p.name === 'CAN1' ? 'ICD-BUS-2' : 'ICD-BUS-1'));
    return d.devices.at(-1)!;
  };
  const sender = place('SENDER', 'ICD-LRU-1', 0);
  const reader = place('READER', 'ICD-LRU-2', 1);
  const message = d.messages.find((m) => m.publisher === sender.id)!.id;
  for (const e of own.encodings) change(transmit(d, message, { bus: e.name === 'CAN' ? 'ICD-BUS-2' : 'ICD-BUS-1', port: sender.ports.find((p) => p.name === (e.name === 'CAN' ? 'CAN1' : 'A1'))!.id, encodingId: e.id }, newId));
  const input = d.interfaces[1].revisions[0].inputs[0];
  // Kept as a file can hold it: the edit itself would refuse what does not fit.
  d = { ...d, subscriptions: [{ id: `ICD-SUB-1`, messageId: message, device: reader.id, input: input.id }] };
  const { definitions, interfaces, messages, subscriptions, realizations } = d;
  const design = { ...toMessages(d), devices: d.devices, mappings: d.mappings, records: { definitions, interfaces, messages, subscriptions, realizations } };
  return { project: named(structuredClone({ ...emptyProject(), ...design, committed: design }) as unknown as Project), design: d, message, definition: own.id, input };
}
export const unit = ({ design }: Made): Unit => design.devices.find((x) => x.name === 'READER')!;
