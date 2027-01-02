import type { Frame } from '../model/types';
import { withoutLinksTo } from '../blocks/bindings';
import { edit } from './edit';
import { removeHardware } from './hardware';
import { definitionsWithout } from './present';
import { codeFor, publish, settle } from './settle';
import type { Edited, InstanceDesign, InstalledDevice, NewId, Note, Setting } from './types';
import { configurable, definitionRevision, deviceName, deviceOf, fieldsOf, inputsOf, interfaceRevision, messageLabel, messageOf, outputOf, type SettingValues } from './values';
import { inputIsTaken } from './decisions';
import { acceptsMessage } from '../expected/source';
import { needsWithoutDevice } from '../sourceNeeds';

/** The edits of one installation: putting an LRU in, pinning it, what it sends, where it is wired, and taking it out. */

const noDevice = (id: string) => [`There is no LRU ${id}.`];
const wrongHardware = (d: InstanceDesign, device: Pick<InstalledDevice, 'typeId'>, name: string, revisionId: string): string[] => {
  const r = interfaceRevision(d, revisionId);
  if (!r) return [`There is no description revision ${revisionId}.`];
  if (device.typeId === undefined) return [`${name} has no LRU type yet. Choose its hardware first.`];
  return r.typeIds.includes(device.typeId) ? [] : [`${r.name} ${r.label} does not run on the hardware of ${name}.`];
};

export interface NewInstallation {
  name: string;
  title: string;
  typeId: string;
  interfaceRevision: string;
  subsystemId?: string;
  redundancy?: InstalledDevice['redundancy'];
  diagram: { x: number; y: number };
}
/** A new LRU with the ports of its hardware, not wired, and an instance of each output it has to publish. Nobody listens to it yet. */
export const install = (d: InstanceDesign, x: NewInstallation, newId: NewId): Edited => edit(d, (next, notes) => {
  if (!x.name.trim()) return ['Give the LRU a name.'];
  if (next.devices.some((y) => (y.name ?? y.id).toLowerCase() === x.name.trim().toLowerCase())) return [`There is an LRU ${x.name.trim()} already.`];
  const problems = wrongHardware(next, x, x.name, x.interfaceRevision);
  if (problems.length) return problems;
  const type = next.deviceTypes?.find((t) => t.id === x.typeId);
  if (!type) return [`There is no LRU type ${x.typeId}.`];
  const device: InstalledDevice = { ...x, name: x.name.trim(), id: newId('device'), ports: type.ports.map((port, i) => ({ id: `P${i + 1}`, name: port.id, bus: '', portId: port.id })) };
  next.devices.push(device);
  settle(next, device, newId, notes);
});

/** Moves the given LRUs, and no other, to another revision of the interface they have. `prepare` settles what the revision has no place for, on the copy that is moved. */
export const upgrade = (d: InstanceDesign, devices: string[], revisionId: string, newId: NewId, prepare?: (next: InstanceDesign) => void): Edited => edit(d, (next, notes) => {
  prepare?.(next);
  const owner = next.interfaces.find((x) => x.revisions.some((r) => r.id === revisionId));
  for (const id of devices) {
    const device = deviceOf(next, id);
    if (!device) return noDevice(id);
    const problems = wrongHardware(next, device, deviceName(next, id), revisionId);
    if (problems.length) return problems;
    if (!owner?.revisions.some((r) => r.id === device.interfaceRevision)) return [`${deviceName(next, id)} does not have this description yet. Give it the description first.`];
    device.interfaceRevision = revisionId;
    settle(next, device, newId, notes);
  }
});

/**
 * Gives an existing LRU an interface: one that was migrated has none. What it publishes and reads is matched where there
 * is only one way to do it. The rest is noted for a person to choose, and nothing is made twice for it.
 */
export const pinInterface = (d: InstanceDesign, id: string, revisionId: string, newId: NewId): Edited => edit(d, (next, notes) => {
  const device = deviceOf(next, id);
  if (!device) return noDevice(id);
  const problems = wrongHardware(next, device, deviceName(next, id), revisionId);
  if (problems.length) return problems;
  const own = interfaceRevision(next, revisionId)!;
  const family = (rev: string) => next.definitions.find((x) => x.revisions.some((r) => r.id === rev))?.id ?? rev;
  const choose = (record: string, text: string) => notes.push({ kind: 'choose', device: id, record, text } satisfies Note);

  device.interfaceRevision = revisionId;
  const open = next.messages.filter((m) => m.publisher === id && !own.outputs.some((o) => o.id === m.output));
  const undecided: string[] = [];
  for (const o of own.outputs.filter((x) => !next.messages.some((m) => m.publisher === id && m.output === x.id))) {
    const fits = open.filter((m) => family(m.definition) === family(o.definition));
    const rivals = own.outputs.filter((x) => family(x.definition) === family(o.definition));
    if (fits.length === 1 && rivals.length === 1) fits[0].output = o.id;
    else if (fits.length) { undecided.push(o.id); choose(o.id, `${fits.map((m) => m.id).join(', ')} could be ${o.id} of the description. Choose which.`); }
  }
  const reads = next.subscriptions.filter((s) => s.device === id && !own.inputs.some((i) => i.id === s.input));
  const waysOf = (messageId: string) => {
    const m = messageOf(next, messageId);
    return own.inputs.filter((i) => m && acceptsMessage(next, i, device, m.id) && !inputIsTaken(next.subscriptions.filter((s) => s.device === id && s.input === i.id)));
  };
  const ways = new Map(reads.map((s) => [s.id, waysOf(s.messageId)]));
  for (const s of reads) {
    const mine = ways.get(s.id)!;
    const wanted = [...ways].filter(([other, w]) => other !== s.id && w.some((i) => mine.includes(i)));
    if (mine.length === 1 && !wanted.length) s.input = mine[0].id;
    else if (mine.length) choose(s.id, `${s.id} could go to ${mine.map((i) => i.name).join(', ')}. Choose which.`);
  }
  settle(next, device, newId, notes, undecided);
});

/** Says which output of its interface an instance is, or which optional one an LRU publishes from now on. */
export const publishOutput = (d: InstanceDesign, id: string, outputId: string, newId: NewId, messageId?: string): Edited => edit(d, (next, notes) => {
  const device = deviceOf(next, id);
  if (!device) return noDevice(id);
  const o = interfaceRevision(next, device.interfaceRevision)?.outputs.find((x) => x.id === outputId);
  if (!o) return [`The description of ${deviceName(next, id)} sends no ${outputId}.`];
  if (next.messages.some((m) => m.publisher === id && m.output === outputId)) return [`${deviceName(next, id)} sends this already.`];
  if (messageId === undefined) { publish(next, device, o.id, o.definition, newId); return; }
  const m = messageOf(next, messageId);
  if (m?.publisher !== id) return [`${messageId} is not sent by ${deviceName(next, id)}.`];
  m.output = outputId;
  settle(next, device, newId, notes);
});

/** Says who publishes a message that has nobody, or that old data gives to several. The others then no longer do; `publishDefinition` gives them messages of their own. */
export const choosePublisher = (d: InstanceDesign, messageId: string, id: string): Edited => edit(d, (next) => {
  const m = messageOf(next, messageId);
  const device = deviceOf(next, id);
  if (!m) return [`There is no message ${messageId}.`];
  if (!device) return noDevice(id);
  if (m.publisher !== undefined) return [`${messageLabel(next, m)} has a sender already, and takes one. Another LRU sends a message of its own.`];
  if (device.interfaceRevision !== undefined) return [`${deviceName(next, id)} sends what its description says.`];
  if (next.subscriptions.some((s) => s.messageId === messageId && s.device === id)) return [`${deviceName(next, id)} is a receiver of it. End that first.`];
  m.publisher = id;
  delete m.publishersToSettle;
});

/** Another instance of a definition, for an LRU without an interface. */
export const publishDefinition = (d: InstanceDesign, id: string, revisionId: string, newId: NewId): Edited => edit(d, (next) => {
  const device = deviceOf(next, id);
  if (!device) return noDevice(id);
  if (!definitionRevision(next, revisionId)) return [`There is no definition revision ${revisionId}.`];
  if (device.interfaceRevision !== undefined) return [`${deviceName(next, id)} sends what its description says.`];
  next.messages.push({ id: newId('message'), definition: revisionId, publisher: id, code: codeFor(next, device) });
});

export interface NewTransmission {
  /** Bus ID. */
  bus: string;
  /** InstalledPort.id */
  port?: string;
  /** The first that the interface offers, or the only one there is. */
  encodingId?: string;
  title?: string;
}
/** Sends an instance on a bus. It starts with every value of the definition. */
export const transmit = (d: InstanceDesign, messageId: string, x: NewTransmission, newId: NewId): Edited => edit(d, (next) => {
  const m = messageOf(next, messageId);
  if (!m) return [`There is no message ${messageId}.`];
  if (!next.buses.some((b) => b.id === x.bus)) return [`There is no bus ${x.bus}.`];
  const output = outputOf(next, m);
  const encodings = definitionRevision(next, m.definition)?.encodings ?? [];
  const encodingId = x.encodingId ?? output?.encodings[0] ?? (encodings.length === 1 ? encodings[0].id : undefined);
  const encoding = encodings.find((e) => e.id === encodingId);
  if (!encoding) return ['Choose an encoding of the message.'];
  if (output && !output.encodings.includes(encoding.id)) return ['The description does not offer this encoding.'];
  const device = deviceOf(next, m.publisher);
  if (x.port !== undefined) {
    const port = device?.ports.find((y) => y.id === x.port);
    if (!port) return [`${messageLabel(next, m)} has no port ${x.port} to be sent through.`];
    if (port.bus !== x.bus) return [`${port.name} is not wired to this bus.`];
    if (output && !output.ports.includes(port.portId ?? '')) return [`The description does not send this message through ${port.name}.`];
    if (next.deviceTypes?.find((t) => t.id === device?.typeId)?.ports.find((t) => t.id === port.portId)?.direction === 'Receive') return [`${port.name} can only receive.`];
  }
  const id = newId('realization');
  next.realizations.push({
    id, messageId, bus: x.bus, title: x.title ?? '', ...(x.port === undefined ? {} : { port: x.port }), encodingId: encoding.id,
    frames: encoding.frames.map((f) => ({ id: newId('frame', id), of: f.id })),
  });
});

/** Sets a value for one installation, or takes it back, so that the definition's holds again. */
export const setValue = (d: InstanceDesign, frameId: string, setting: Setting, values: SettingValues | undefined): Edited => edit(d, (next) => {
  const r = next.realizations.find((x) => x.frames.some((f) => f.id === frameId));
  const f = r?.frames.find((x) => x.id === frameId);
  if (!r || !f || f.of === undefined) return [`There is no shared frame ${frameId}.`];
  const fields: string[] = fieldsOf(setting);
  const strange = Object.keys(values ?? {}).filter((k) => !fields.includes(k));
  if (strange.length) return [`${strange.join(', ')} does not belong to the ${setting}.`];
  // One that is not permitted can always be taken back.
  if (values && !configurable(next, messageOf(next, r.messageId)).includes(setting)) return [`The description does not let an LRU set its own ${setting}.`];
  for (const k of fields) delete (f as unknown as Record<string, unknown>)[k];
  Object.assign(f, values satisfies Partial<Frame> | undefined);
});

/** Wires a port to a bus, or with '' to none. The transmissions of the LRU stay on their buses. */
export const wire = (d: InstanceDesign, id: string, portId: string, bus: string): Edited => edit(d, (next) => {
  const port = deviceOf(next, id)?.ports.find((x) => x.id === portId);
  if (!port) return [`There is no port ${portId} on ${deviceName(next, id)}.`];
  if (bus && !next.buses.some((b) => b.id === bus)) return [`There is no bus ${bus}.`];
  port.bus = bus;
});

export const renameDevice = (d: InstanceDesign, id: string, name: string): Edited => edit(d, (next) => {
  const device = deviceOf(next, id);
  if (!device) return noDevice(id);
  if (!name.trim()) return ['Give the LRU a name.'];
  if (next.devices.some((x) => x !== device && (x.name ?? x.id).toLowerCase() === name.trim().toLowerCase())) return [`There is an LRU ${name.trim()} already.`];
  device.name = name.trim();
});

/** Takes an LRU out, with what it publishes and reads and the definitions that only it used. What another record says of it by hand has to go first. */
export const removeDevice = (d: InstanceDesign, id: string): Edited => edit(d, (next, notes) => {
  if (!deviceOf(next, id)) return noDevice(id);
  const name = deviceName(next, id);
  const gone = new Set(next.messages.filter((m) => m.publisher === id).map((m) => m.id));
  // Whole IDs only: ICD-DEV-1234 is not named by ICD-DEV-123456.
  const whole = new RegExp(`(?<![\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
  const names = (x: unknown) => whole.test(JSON.stringify(x ?? ''));
  const problems = [
    ...next.messages.filter((m) => m.publishersToSettle?.includes(id)).map((m) => `${messageLabel(next, m)} names ${name} as one of several senders.`),
    ...next.discreteLinks.filter((l) => l.from === id || l.to === id).map((l) => `The discrete link ${l.bus} goes to ${name}.`),
    ...next.connectors.filter((c) => c.dev !== id && names(c.pins)).map((c) => `Pins of ${deviceName(next, c.dev)} ${c.ref} go to ${name}.`),
    ...next.realizations.filter((r) => !gone.has(r.messageId) && names(r.channels)).map((r) => `The analog channels of ${r.id} name ${name}.`),
    ...next.buses.filter((b) => names(b.settings)).map((b) => `The settings of ${b.name} name ${name}.`),
  ];
  if (problems.length) return problems;
  for (const s of next.subscriptions.filter((x) => gone.has(x.messageId) && x.device !== id)) {
    const input = inputsOf(next, s.device).find((i) => i.id === s.input);
    notes.push({ kind: 'choose', device: s.device, record: s.id, text: `${deviceName(next, s.device)} loses its source ${name}${input ? ` for ${input.name}` : ''}.` });
  }
  next.definitions = definitionsWithout(next, next.messages.filter((m) => gone.has(m.id)));
  next.devices = next.devices.filter((x) => x.id !== id);
  next.messages = next.messages.filter((m) => !gone.has(m.id));
  next.realizations = next.realizations.filter((r) => !gone.has(r.messageId));
  next.subscriptions = next.subscriptions.filter((s) => s.device !== id && !gone.has(s.messageId));
  // A role that was cleared, or that nobody could place, is kept beside the subscriptions. Left behind it names no LRU, and the project cannot be saved.
  const unplaced = next.unplaced?.filter((u) => u.device !== id && !gone.has(u.messageId));
  if (unplaced?.length) next.unplaced = unplaced; else delete next.unplaced;
  next.mappings = next.mappings.filter((m) => m.device !== id);
  removeHardware(next, id);
  const { blocks } = withoutLinksTo(next, new Set([id, ...gone]));
  if (blocks) next.blocks = blocks;
  const needs = needsWithoutDevice(next.sourceNeeds ?? [], id);
  if (needs.length) next.sourceNeeds = needs; else delete next.sourceNeeds;
});
