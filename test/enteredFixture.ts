import { named } from '../src/core/stored/names';
import { enterWord, type WordDraft } from '../src/webview/lib/descriptions/entry';
import type { Place } from '../src/core/descriptions/waiting';
import { emptyForm, type SignalForm } from '../src/core/newSignal';
import { toMessages } from '../src/core/instances/form';
import { install, transmit, wire } from '../src/core/instances/installations';
import { addInterface } from '../src/core/instances/revisions';
import { subscribe } from '../src/core/instances/subscriptions';
import type { Edited, InstanceDesign, NewId } from '../src/core/instances/types';
import { emptyProject } from '../src/core/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import type { DeviceType, PortType, Project } from '../src/core/model/types';
import { done, giver } from './instances/fixtures';

/** A supplier's words, entered as the form of a description enters them, then installed twice, connected and read by one FCC (issue 361). */

export const SENT_HZ = 50;
export const STEP = '0.0625';
export type Needs = Partial<Pick<SignalForm, 'rateHz' | 'resolution'>>;

const port = (id: string, direction: PortType['direction']): PortType => ({ id, protocol: 'ARINC 429', direction, rates: [100_000] });
const SENDER: DeviceType = { id: 'ICD-LRU-0001', name: 'ADAHRS', partNumber: 'AH-1', revision: 'A', ports: [port('TX1', 'Transmit')] };
const READER: DeviceType = { id: 'ICD-LRU-0002', name: 'FCC', partNumber: 'FC-1', revision: 'A', ports: [port('RX1', 'Receive'), port('RX2', 'Receive')] };

/** As the workbench holds it, with nothing uncommitted. */
function project(d: InstanceDesign): Project {
  const { definitions, interfaces, messages, subscriptions, realizations } = d;
  const design = { ...toMessages(d), devices: d.devices, mappings: d.mappings, records: { definitions, interfaces, messages, subscriptions, realizations } };
  return named(structuredClone({ ...emptyProject(), ...design, committed: design }) as unknown as Project);
}

const word = (label: string, signal: Partial<SignalForm>, message: WordDraft['message'], more: Partial<WordDraft> = {}): WordDraft => ({
  label, rate: String(SENT_HZ), sdi: '', ssm: '', first: '11', last: '', scale: '', message,
  signal: { id: '', form: { ...emptyForm(), type: 'float', ...signal }, values: '' }, ...more,
});

/** `needs` is what a person typed as required of the airspeed. Without it nothing is required. */
export function entered(needs: Needs = {}, on: 'description' | 'aircraft' = 'aircraft'): Project {
  const [give, from] = [giver(0), giver(9000)];
  const newId: NewId = (kind, within) => (kind === 'signal' ? from('message').replace('MSG', 'SIG') : give(kind, within));
  let d = {
    ...structuredClone(emptyProject().committed), signals: [], subsystems: [{ id: 'air', name: 'Air data' }], deviceTypes: [SENDER, READER],
    definitions: [], interfaces: [], messages: [], subscriptions: [], realizations: [], devices: [], mappings: [],
  } as unknown as InstanceDesign;
  delete (d as { roles?: unknown }).roles;
  const change = (next: Edited) => { d = done(next); };
  const enter = (x: WordDraft) => change(enterWord(project(d), d, place(), x, newId).result);
  const place = (): Place => ({ type: SENDER, port: SENDER.ports[0], ...(d.interfaces.length ? { revisionId: d.interfaces[0].revisions[0].id } : {}) });
  enter(word('206', { name: 'Airspeed', unit: 'kt', min: '0', max: '512', ...needs }, { output: '', name: 'AirData', subsystem: 'air', newSubsystem: '' }, { scale: STEP }));
  enter(word('270', { name: 'Air Data Valid', type: 'bool', ...(needs.rateHz === undefined ? {} : { rateHz: needs.rateHz }) }, { output: d.interfaces[0].revisions[0].outputs[0].id, name: '', subsystem: '', newSubsystem: '' }));
  if (on === 'description') return project(d);

  const like = sampleProject().buses.find((b) => b.protocol === 'ARINC 429')!;
  d.buses = ['A429-1', 'A429-2'].map((name, i) => ({ ...like, id: `ICD-BUS-000${i + 1}`, name, code: name }));
  const [sends] = d.interfaces[0].revisions;
  const air = d.definitions[0].revisions[0];
  change(addInterface(d, { name: 'FCC interface', typeIds: [READER.id], outputs: [], inputs: ['Air data 1', 'Air data 2'].map((name, i) => ({ id: '', name, accepts: [air.id], required: true, ports: [READER.ports[i].id] })) }, '1.0', newId));
  const reads = d.interfaces.at(-1)!.revisions[0];
  const last = () => d.devices.at(-1)!;
  const sources = d.buses.map((b, i) => {
    change(install(d, { name: `ADAHRS-${i + 1}`, title: 'Air data', typeId: SENDER.id, interfaceRevision: sends.id, subsystemId: 'air', diagram: { x: 100 + 300 * i, y: 80 } }, newId));
    const m = d.messages.find((x) => x.publisher === last().id)!.id;
    const tx = last().ports[0].id!;
    change(wire(d, last().id, tx, b.id));
    change(transmit(d, m, { bus: b.id, port: tx, encodingId: air.encodings[0].id }, newId));
    return m;
  });
  change(install(d, { name: 'FCC-A', title: 'Flight control', typeId: READER.id, interfaceRevision: reads.id, diagram: { x: 100, y: 400 } }, newId));
  const fcc = last();
  fcc.sampling = { method: 'zoh', rateHz: 200 };
  d.buses.forEach((b, i) => change(wire(d, fcc.id, last().ports[i].id!, b.id)));
  sources.forEach((messageId, i) => change(subscribe(d, { messageId, device: fcc.id, input: reads.inputs[i].id })));
  return project(d);
}
