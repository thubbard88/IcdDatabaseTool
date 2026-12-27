import type { Frame } from '../../core/model/types';
import { NEW_TYPE } from './addLru';
import type { Confirmed as ConfirmedSteps, Problem, Step, StepState } from './guided/steps';
import { statesOf } from './guided/steps';
import { compareForConsolidation, consolidate, KEEP_ENCODING, ownValues, type Comparison, type Difference } from '../../core/instances/consolidate';
import { edit } from '../../core/instances/edit';
import { instanceFindings } from '../../core/instances/findings';
import { toMessages } from '../../core/instances/form';
import { makeHardware, makeInterface, setHardware } from '../../core/instances/fromExisting';
import { pinInterface } from '../../core/instances/installations';
import { removeRevision } from '../../core/instances/revisions';
import { nameSources } from '../../core/instances/subscriptions';
import type { Edited, InstalledDevice, InstalledPort, InstanceDesign, InterfaceRevision, NewId, Note, PublishedMessage, Setting, Subscription, Transmission } from '../../core/instances/types';
import { definitionRevision, deviceName, deviceOf, effectiveFrame, fieldsOf, interfaceRevision, messageLabel, messageOf, setHere, SETTINGS } from '../../core/instances/values';
import { portFits } from '../../core/protocols';
import { list, plural } from '../../core/routing';
import { canonical } from '../../core/sha256';

/**
 * The draft behind Combine LRUs: some LRUs that were entered one by one become installations of one interface, which is
 * made from the first of them. It carries out the edits of lib/instances in the order of docs/design/redundancy.md,
 * section 7: the hardware, the interface, one definition for each message, and the interface for the others.
 *
 * Which message belongs to which is proposed from what they carry, never from a name, and a person decides. What the
 * calculations read is the same afterwards but for the names that are listed. That is worked out and compared here.
 */

export type StepId = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const STEPS: Step<StepId>[] = [
  { id: 1, label: 'LRUs' }, { id: 2, label: 'Hardware' }, { id: 3, label: 'Messages' }, { id: 4, label: 'Differences' }, { id: 5, label: 'Description' }, { id: 6, label: 'Names' }, { id: 7, label: 'Review' },
];

/** An LRU has nothing that belongs to it. No record has such an ID. */
export const NONE = '+none';
/** Something an LRU reads that the model does not: an input of its own in the interface. */
export const OWN = '+own';

export interface CombineDraft {
  /** Device.id, as stored. The interface is made from what it sends and reads. */
  model: string;
  others: string[];
  /** While none of them has a type: DeviceType.id, or NEW_TYPE to make one from the model. */
  typeId: string;
  typeName: string;
  /** Protocol of a port of the model that is not wired, by port ID. */
  protocols: Record<string, string>;
  /** Port of the type, by `at(device, port)`. */
  ports: Record<string, string>;
  /** Message, or NONE, by `at(device, slot)`. */
  messages: Record<string, string>;
  /** What the model reads instead, or OWN, by Subscription.id. */
  reads: Record<string, string>;
  /** As in Consolidation. */
  encodings: Record<string, string>;
  name: string;
  label: string;
  /** What an installation may set, by slot. */
  settings: Record<string, Setting[]>;
  /** Slots that another LRU of the kind can do without. */
  optional: string[];
}
export interface CombineStart { model?: string }

export const newCombination = ({ model = '' }: CombineStart = {}): CombineDraft =>
  ({ model, others: [], typeId: NEW_TYPE, typeName: '', protocols: {}, ports: {}, messages: {}, reads: {}, encodings: {}, name: '', label: '1', settings: {}, optional: [] });
/** Another model: what was said about the first does not hold for it. */
export const withModel = (x: CombineDraft, model: string): CombineDraft => ({ ...newCombination({ model }), others: x.others.filter((id) => id !== model), typeName: x.typeName, name: x.name, label: x.label });

export const at = (device: string, part: string) => `${device} ${part}`;
const own = <T,>(xs: Record<string, T>, k: string): T | undefined => (Object.hasOwn(xs, k) ? xs[k] : undefined);
const unique = <T,>(xs: T[]) => [...new Set(xs)];
export const namesOfAll = (d: InstanceDesign, x: CombineDraft) => list([x.model, ...x.others].filter((id) => deviceOf(d, id)).map((id) => deviceName(d, id)));
export const publishedBy = (d: InstanceDesign, device: string) => d.messages.filter((m) => m.publisher === device);
export const readBy = (d: InstanceDesign, device: string) => d.subscriptions.filter((s) => s.device === device && messageOf(d, s.messageId));
export const busName = (d: InstanceDesign, id: string) => d.buses.find((b) => b.id === id)?.name ?? id;

// ---------------------------------------------------------------------------
// Hardware

/** The type they are given: the one that some have already, or else the one chosen. */
export const typeOfAll = (d: InstanceDesign, x: CombineDraft): string => [x.model, ...x.others].map((id) => deviceOf(d, id)?.typeId).find((t) => t !== undefined) ?? x.typeId;

const protocolAt = (d: InstanceDesign, port: InstalledPort) => d.buses.find((b) => b.id === port.bus)?.protocol;
export function typePorts(d: InstanceDesign, x: CombineDraft): { id: string; protocol: string; variant?: string }[] {
  const type = typeOfAll(d, x);
  return type === NEW_TYPE ? (deviceOf(d, x.model)?.ports ?? []).map((p) => ({ id: p.name, protocol: protocolAt(d, p) ?? own(x.protocols, p.id) ?? '' })) : d.deviceTypes?.find((t) => t.id === type)?.ports ?? [];
}
/** Ports of the model whose protocol nobody knows. */
export const unknownPorts = (d: InstanceDesign, x: CombineDraft): InstalledPort[] => (typeOfAll(d, x) === NEW_TYPE ? (deviceOf(d, x.model)?.ports ?? []).filter((p) => !protocolAt(d, p)) : []);
/** The LRUs whose ports have to be matched with those of the type. */
export const untyped = (d: InstanceDesign, x: CombineDraft): InstalledDevice[] =>
  [x.model, ...x.others].flatMap((id) => { const y = deviceOf(d, id); return y && y.typeId === undefined && !(id === x.model && typeOfAll(d, x) === NEW_TYPE) ? [y] : []; });

/** One to one, where neither side has another way. */
function pairUp<A, B>(as: A[], bs: B[], fits: (a: A, b: B) => boolean): [A, B][] {
  return as.flatMap((a): [A, B][] => {
    const mine = bs.filter((b) => fits(a, b));
    return mine.length === 1 && as.filter((y) => fits(y, mine[0])).length === 1 ? [[a, mine[0]]] : [];
  });
}
/** Proposes in several rounds, the surest first. What is taken in one round is out of the next. */
function propose<A, B>(as: A[], bs: B[], rounds: ((a: A, b: B) => boolean)[]): Map<A, B> {
  const out = new Map<A, B>();
  for (const fits of rounds) for (const [a, b] of pairUp(as.filter((a) => !out.has(a)), bs.filter((b) => ![...out.values()].includes(b)), fits)) out.set(a, b);
  return out;
}

/** On opening the step. A port of the same name and protocol, or the only one that can be on its bus. */
export function withPorts(d: InstanceDesign, x: CombineDraft): CombineDraft {
  const to = typePorts(d, x);
  const ports = { ...x.ports };
  for (const device of untyped(d, x)) {
    const open = device.ports.filter((p) => own(ports, at(device.id, p.id)) === undefined);
    const left = to.filter((t) => !device.ports.some((p) => own(ports, at(device.id, p.id)) === t.id));
    const can = (p: InstalledPort, t: { protocol: string; variant?: string }) => { const protocol = protocolAt(d, p); return !protocol || portFits(protocol, t); };
    for (const [p, t] of propose(open, left, [(p, t) => p.name === t.id && can(p, t), (p, t) => !!protocolAt(d, p) && can(p, t)])) ports[at(device.id, p.id)] = t.id;
  }
  return { ...x, ports };
}

// ---------------------------------------------------------------------------
// What belongs together

/** Something the interface says an LRU sends: a message of the model, or an output of the interface that it has already. */
export interface Slot {
  key: string;
  name: string;
  /** The message whose definition the others take over. */
  into: PublishedMessage;
}
const interfaceOf = (d: InstanceDesign, x: CombineDraft): InterfaceRevision | undefined => interfaceRevision(d, deviceOf(d, x.model)?.interfaceRevision);
export function slotsOf(d: InstanceDesign, x: CombineDraft): Slot[] {
  const pin = interfaceOf(d, x);
  const name = (m: PublishedMessage) => definitionRevision(d, m.definition)?.name ?? m.id;
  if (!pin) return publishedBy(d, x.model).map((m) => ({ key: m.id, name: name(m), into: m }));
  return pin.outputs.flatMap((o) => {
    const into = d.messages.find((m) => m.publisher === x.model && m.output === o.id) ?? d.messages.find((m) => m.definition === o.definition);
    return into ? [{ key: o.id, name: name(into), into }] : [];
  });
}
/** Something the interface says an LRU reads. */
export interface InputSlot {
  key: string;
  name: string;
  /** What the model reads there. */
  source?: Subscription;
  accepts: string[];
}
export function inputSlotsOf(d: InstanceDesign, x: CombineDraft): InputSlot[] {
  const pin = interfaceOf(d, x);
  const reads = readBy(d, x.model);
  if (pin) return pin.inputs.map((i) => ({ key: i.id, name: i.name, accepts: i.accepts, source: reads.find((s) => s.input === i.id) }));
  return reads.map((s) => { const m = messageOf(d, s.messageId)!; return { key: s.id, name: messageLabel(d, m), accepts: [m.definition], source: s }; });
}

const signalsOf = (d: InstanceDesign, m: PublishedMessage) => definitionRevision(d, m.definition)?.signalIds ?? [];
const sameSignals = (d: InstanceDesign, a: PublishedMessage, b: PublishedMessage) => {
  const [x, y] = [new Set(signalsOf(d, a)), new Set(signalsOf(d, b))];
  return x.size > 0 && x.size === y.size && [...x].every((id) => y.has(id));
};
/** How it is laid out on each bus it is sent on, without what an installation can have of its own and without names. */
const shapesOf = (d: InstanceDesign, m: PublishedMessage): string[] => d.realizations.filter((r) => r.messageId === m.id && !r.example).map((r) => canonical([
  d.buses.find((b) => b.id === r.bus)?.protocol ?? '', r.frames.map((f) => { const y: Partial<Frame> = effectiveFrame(d, r, f) ?? {}; return [y.label ?? '', y.payloadBytes ?? 0, y.signalIds ?? [], y.layout ?? {}]; }), (r.channels ?? []).map((c) => c.signalId),
]));
const sameLayout = (d: InstanceDesign, a: PublishedMessage, b: PublishedMessage) => { const [x, y] = [shapesOf(d, a), shapesOf(d, b)]; return y.length > 0 && y.every((s) => x.includes(s)); };

/** What two messages have in common, for the person who has to choose. */
export function likeness(d: InstanceDesign, a: PublishedMessage, b: PublishedMessage): string {
  if (a.definition === b.definition) return 'the same definition';
  const [x, y] = [signalsOf(d, a), signalsOf(d, b)];
  if (sameSignals(d, a, b)) return `the same ${plural(x.length, 'signal')}${sameLayout(d, a, b) ? ' and layout' : ', another layout'}`;
  const both = x.filter((id) => y.includes(id)).length;
  return both ? `${both} of ${plural(x.length, 'signal')}` : 'no signal in common';
}
/** How many messages of another LRU carry the same signals as one of this. */
export const alike = (d: InstanceDesign, a: string, b: string): number => publishedBy(d, b).filter((m) => publishedBy(d, a).some((y) => sameSignals(d, y, m))).length;

/** On opening the step: what fits by content and in one way only. A choice that was made stays, also one that was taken back. */
export function withPairs(d: InstanceDesign, x: CombineDraft): CombineDraft {
  const messages = { ...x.messages };
  const reads = { ...x.reads };
  const [slots, inputs] = [slotsOf(d, x), inputSlotsOf(d, x)];
  for (const id of x.others) {
    const mine = publishedBy(d, id);
    const open = slots.filter((s) => own(messages, at(id, s.key)) === undefined);
    const left = mine.filter((m) => !slots.some((s) => own(messages, at(id, s.key)) === m.id));
    const found = propose(open, left, [(s, m) => s.into.definition === m.definition, (s, m) => sameSignals(d, s.into, m) && sameLayout(d, s.into, m), (s, m) => sameSignals(d, s.into, m)]);
    for (const [s, m] of found) messages[at(id, s.key)] = m.id;
    if (!mine.length) for (const s of open) messages[at(id, s.key)] = NONE;

    const heard = readBy(d, id);
    const source = (s: Subscription) => messageOf(d, s.messageId)!;
    const near = (i: InputSlot, s: Subscription, fits: (a: PublishedMessage, b: PublishedMessage) => boolean) => !!i.source && fits(source(i.source), source(s));
    const taken = propose(inputs.filter((i) => !heard.some((s) => own(reads, s.id) === i.key)), heard.filter((s) => own(reads, s.id) === undefined), [
      (i, s) => i.source?.messageId === s.messageId, (i, s) => i.accepts.includes(source(s).definition), (i, s) => near(i, s, (a, b) => sameSignals(d, a, b)),
    ]);
    for (const [i, s] of taken) reads[s.id] = i.key;
    if (!inputs.length) for (const s of heard) reads[s.id] ??= OWN;
  }
  return { ...x, messages, reads };
}
/** What an LRU publishes that nothing of the model was chosen for. */
export const extras = (d: InstanceDesign, x: CombineDraft, device: string): PublishedMessage[] => { const slots = slotsOf(d, x); return publishedBy(d, device).filter((m) => !slots.some((s) => own(x.messages, at(device, s.key)) === m.id)); };
/** The LRUs that have nothing for a slot, or read nothing there. */
export const without = (x: CombineDraft, key: string) => x.others.filter((id) => own(x.messages, at(id, key)) === NONE);
export const notReading = (d: InstanceDesign, x: CombineDraft, i: InputSlot) => [...(i.source ? [] : [x.model]), ...x.others.filter((id) => !readBy(d, id).some((s) => own(x.reads, s.id) === i.key))];

// ---------------------------------------------------------------------------
// The whole of it

export interface NameChange {
  /** The message, the frame, or the transmission on an analog link. */
  record: string;
  lru: string;
  where: 'Message' | 'In code';
  bus?: string;
  before: string;
  after: string;
}
export interface Plan {
  /** Everything that differs, for each slot with somebody who has a message for it. */
  compared: { slot: Slot; comparison: Comparison }[];
  names: NameChange[];
  problems: Record<Exclude<StepId, 7>, Problem[]>;
  notes: Note[];
  /** Definitions that several of them share afterwards. */
  shared: string[];
  /** The design with all of it done. Only when nothing stands in the way. */
  design?: InstanceDesign;
}

const say = (text: string, field?: string): Problem => ({ text, ...(field ? { field } : {}) });
export const portField = (device: string, port: string) => `port-${device}-${port}`;
export const messageField = (device: string, slot: string) => `message-${device}-${slot}`;
export const readField = (subscription: string) => `read-${subscription}`;
export const encodingField = (realization: string) => `encoding-${realization}`;

function startProblems(d: InstanceDesign, x: CombineDraft): Problem[] {
  const model = deviceOf(d, x.model);
  if (!model) return [say(x.model ? 'The LRU to start from is no longer in the project. Choose another.' : 'Choose the LRU to start from.', 'model')];
  if (!x.others.length) return [say(`Choose at least one LRU to combine with ${deviceName(d, x.model)}.`, 'others')];
  const type = typeOfAll(d, x);
  const typeName = (id: string) => d.deviceTypes?.find((t) => t.id === id)?.name ?? id;
  return [x.model, ...x.others].flatMap((id): Problem[] => {
    const device = deviceOf(d, id);
    if (!device) return [say(`${id} is no longer in the project.`, 'others')];
    const name = deviceName(d, id);
    const several = d.messages.filter((m) => m.publishersToSettle?.includes(id));
    return [
      ...(id !== x.model && device.interfaceRevision !== undefined ? [say(device.interfaceRevision === model.interfaceRevision ? `${name} has the description of ${deviceName(d, x.model)} already.` : `${name} has a description already. Take it off first, or start from ${name}.`, 'others')] : []),
      ...(device.typeId !== undefined && device.typeId !== type ? [say(`${name} is ${typeName(device.typeId)}, and another of them is ${typeName(type)}. LRUs with one description have the same hardware. Use Replace on ${name} first.`, 'others')] : []),
      ...several.map((m) => say(`${messageLabel(d, m)} has several publishers, ${name} among them. Choose one on Routing first.`, 'others')),
    ];
  });
}

function portProblems(d: InstanceDesign, x: CombineDraft): Problem[] {
  const type = typeOfAll(d, x);
  if (type !== NEW_TYPE && !d.deviceTypes?.some((t) => t.id === type)) return [say('That LRU type is no longer in the project. Choose another.', 'typeId')];
  const to = typePorts(d, x);
  return [
    ...(type === NEW_TYPE && !x.typeName.trim() ? [say('Give the LRU type a name.', 'typeName')] : []),
    ...unknownPorts(d, x).filter((p) => !own(x.protocols, p.id)).map((p) => say(`${p.name} of ${deviceName(d, x.model)} is not wired. State its protocol.`, `protocol-${p.id}`)),
    ...untyped(d, x).flatMap((device) => device.ports.flatMap((p): Problem[] => {
      const chosen = own(x.ports, at(device.id, p.id));
      const name = `${p.name} of ${deviceName(d, device.id)}`;
      const field = portField(device.id, p.id);
      if (!to.some((t) => t.id === chosen)) return [say(`Say which port of the type ${name} is.`, field)];
      return device.ports.some((y) => y !== p && own(x.ports, at(device.id, y.id)) === chosen) ? [say(`${name} and another port would both be ${chosen}.`, field)] : [];
    })),
  ];
}

function pairProblems(d: InstanceDesign, x: CombineDraft): Problem[] {
  const [slots, inputs] = [slotsOf(d, x), inputSlotsOf(d, x)];
  return x.others.flatMap((id): Problem[] => {
    const name = deviceName(d, id);
    const mine = publishedBy(d, id);
    const reads = readBy(d, id);
    return [
      ...slots.flatMap((s): Problem[] => {
        const chosen = own(x.messages, at(id, s.key));
        if (chosen === NONE) return [];
        if (!mine.some((m) => m.id === chosen)) return [say(`Say which message of ${name} is ${s.name}, or that it has none.`, messageField(id, s.key))];
        return slots.some((y) => y.key !== s.key && own(x.messages, at(id, y.key)) === chosen) ? [say(`${messageLabel(d, messageOf(d, chosen!)!)} is chosen twice.`, messageField(id, s.key))] : [];
      }),
      ...reads.flatMap((s): Problem[] => {
        const chosen = own(x.reads, s.id);
        if (chosen === OWN) return [];
        const label = messageLabel(d, messageOf(d, s.messageId)!);
        if (!inputs.some((i) => i.key === chosen)) return [say(`Say which need of the description ${name} reads ${label} at.`, readField(s.id))];
        return reads.some((y) => y !== s && own(x.reads, y.id) === chosen) ? [say(`${name} would read two messages at one need, which takes one. Give ${label} a need of its own.`, readField(s.id))] : [];
      }),
    ];
  });
}

/** The ports of the type through which an LRU sends, or receives, on these buses. */
const portsOn = (d: InstanceDesign, device: InstalledDevice, buses: string[], way: 'Transmit' | 'Receive') => device.ports.flatMap((p) => {
  const direction = d.deviceTypes?.find((t) => t.id === device.typeId)?.ports.find((t) => t.id === p.portId)?.direction;
  const against = p.role === (way === 'Transmit' ? 'Receiver' : 'Transmitter') || direction === (way === 'Transmit' ? 'Receive' : 'Transmit');
  return p.portId !== undefined && buses.includes(p.bus) && !against ? [p.portId] : [];
});
const sentThrough = (d: InstanceDesign, device: InstalledDevice, sent: Transmission[]) =>
  sent.flatMap((r) => (r.port === undefined ? portsOn(d, device, [r.bus], 'Transmit') : device.ports.filter((p) => p.id === r.port).flatMap((p) => p.portId ?? [])));
const add = <T,>(to: T[], more: T[]) => { for (const x of more) if (!to.includes(x)) to.push(x); };

/** Says which output and which input of the interface everything of the others is, and gives the interface what it lacks for that. */
const fitInterface = (d: InstanceDesign, x: CombineDraft, revision: string, slots: { key: string; output: string }[], inputs: { key: string; input: string }[], newId: NewId): Edited => edit(d, (next) => {
  const pin = interfaceRevision(next, revision)!;
  const owner = next.interfaces.find((y) => y.revisions.includes(pin))!.id;
  const sentOf = (m: PublishedMessage) => next.realizations.filter((r) => r.messageId === m.id);
  for (const id of x.others) {
    const device = deviceOf(next, id)!;
    const found = new Set<string>();
    for (const { key, output } of slots) {
      const o = pin.outputs.find((y) => y.id === output)!;
      const m = messageOf(next, own(x.messages, at(id, key)) ?? NONE);
      if (!m) { if (o.required) o.required = false; continue; }
      found.add(m.id);
      m.output = o.id;
      add(o.encodings, sentOf(m).flatMap((r) => r.encodingId ?? []));
      add(o.ports, sentThrough(next, device, sentOf(m)));
    }
    for (const m of publishedBy(next, id).filter((y) => !found.has(y.id))) {
      m.output = newId('output', owner);
      pin.outputs.push({ id: m.output, definition: m.definition, required: false, ports: unique(sentThrough(next, device, sentOf(m))), encodings: unique(sentOf(m).flatMap((r) => r.encodingId ?? [])), configurable: unique(sentOf(m).flatMap((r) => r.frames.flatMap(setHere))) });
    }
    const reads = readBy(next, id);
    for (const { key, input } of inputs) {
      const i = pin.inputs.find((y) => y.id === input)!;
      if (i.required && !reads.some((s) => own(x.reads, s.id) === key)) i.required = false;
    }
    for (const s of reads) {
      const source = messageOf(next, s.messageId)!;
      const ports = unique(portsOn(next, device, sentOf(source).map((r) => r.bus), 'Receive'));
      const known = pin.inputs.find((y) => y.id === inputs.find((z) => z.key === own(x.reads, s.id))?.input);
      if (known) { s.input = known.id; add(known.accepts, [source.definition]); if (known.ports.length) add(known.ports, ports); continue; }
      s.input = newId('input', owner);
      const base = definitionRevision(next, source.definition)?.name ?? source.id;
      let name = base;
      for (let n = 2; pin.inputs.some((y) => y.name === name); n++) name = `${base} ${n}`;
      pin.inputs.push({ id: s.input, name, accepts: [source.definition], required: false, ports });
    }
  }
});

/** Receivers with an interface read the message by its definition, which is now the shared one. */
const followReaders = (d: InstanceDesign, moved: Map<string, string>): Edited => edit(d, (next) => {
  for (const s of next.subscriptions) {
    const to = messageOf(next, s.messageId)?.definition;
    if (!to || ![...moved.values()].includes(to)) continue;
    const input = interfaceRevision(next, deviceOf(next, s.device)?.interfaceRevision)?.inputs.find((i) => i.id === s.input);
    if (!input || input.accepts.includes(to)) continue;
    input.accepts.push(to);
    input.accepts = input.accepts.filter((id) => !moved.has(id) || next.messages.some((m) => m.definition === id));
  }
});

/** An LRU that reads several messages which become one keeps its variable for each of them, as when it is given another source. */
const keepVariables = (d: InstanceDesign, merging: string[]): Edited => edit(d, (next) => {
  for (const device of next.devices) {
    const read = next.subscriptions.filter((s) => s.device === device.id && merging.includes(s.messageId));
    if (read.length > 1) nameSources(next, device.id, read[0].messageId);
  }
});

/** What the calculations read, without what this is to change: the hardware, the names of these messages, and which source and path a variable is for. */
const read = (d: InstanceDesign, ids: Set<string>) => {
  const { deviceTypes: _types, ...rest } = toMessages(d);
  return canonical({
    ...rest,
    mappings: unique(d.mappings.map(({ subscriptionId: _source, frameId: _frame, port: _port, unassigned: _none, ...m }) => canonical(m))).sort(),
    devices: rest.devices.map(({ typeId: _type, ...y }) => ({ ...y, ports: y.ports.map(({ portId: _port, ...p }) => p) })),
    messages: rest.messages.map((m) => (ids.has(m.id) ? { ...m, name: '' } : m)),
    realizations: rest.realizations.map((r) => (ids.has(r.messageId) ? { ...r, frames: r.frames.map((f) => (f.code ? { ...f, code: { ...f.code, name: '' } } : f)) } : r)),
  });
};

/** Works all of it out, as far as it goes. Every problem has the step where it is settled. */
export function planOf(start: InstanceDesign, x: CombineDraft, newId: NewId): Plan {
  const problems: Plan['problems'] = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
  const plan: Plan = { compared: [], names: [], problems, notes: [], shared: [] };
  let d = start;
  /** Carries out one edit. A problem that is found is said at the step, and the work goes on without the edit. */
  const run = (step: keyof typeof problems, made: Edited): boolean => {
    problems[step].push(...made.problems.map((text) => say(text)));
    if (made.problems.length) return false;
    d = made.design;
    plan.notes.push(...made.notes);
    return true;
  };

  problems[1] = startProblems(d, x);
  if (problems[1].length) return plan;
  problems[2] = portProblems(d, x);
  if (problems[2].length) return plan;
  // 1. The hardware, from the model, and for the others.
  const making = typeOfAll(d, x) === NEW_TYPE;
  const waiting = untyped(d, x);
  if (making && !run(2, makeHardware(d, x.model, x.typeName, newId, x.protocols))) return plan;
  const type = making ? deviceOf(d, x.model)!.typeId! : typeOfAll(start, x);
  for (const y of waiting) run(2, setHardware(d, y.id, type, Object.fromEntries(y.ports.map((p) => [p.id, x.ports[at(y.id, p.id)]]))));
  if (problems[2].length) return plan;

  // 2. The interface, from the model. One that it has already is used as it is.
  const [slots, inputs] = [slotsOf(start, x), inputSlotsOf(start, x)];
  const had = interfaceOf(start, x);
  problems[3] = pairProblems(start, x);
  if (!had) {
    if (!x.name.trim()) problems[5].push(say('Give the description a name.', 'name'));
    if (!x.label.trim()) problems[5].push(say('Give the first revision a label, such as 1.0.', 'label'));
    if (!run(5, makeInterface(d, x.model, { name: x.name.trim() || 'New description', label: x.label.trim() || '1', configurable: x.settings, optional: x.optional }, newId))) return plan;
  }
  const revision = deviceOf(d, x.model)!.interfaceRevision!;
  const outputs = slots.map((s) => ({ key: s.key, output: had ? s.key : messageOf(d, s.key)!.output! }));
  const reads = inputs.map((i) => ({ key: i.key, input: had ? i.key : d.subscriptions.find((s) => s.id === i.key)!.input! }));

  // 3. One definition for each message.
  const moved = new Map<string, string>();
  const changed = new Set<string>();
  for (const slot of slots) {
    const mine = x.others.flatMap((id) => { const m = messageOf(d, own(x.messages, at(id, slot.key)) ?? NONE); return m && m.publisher === id ? [m] : []; });
    if (mine.length) plan.shared.push(slot.name);
    const base = messageOf(d, slot.into.id)!;
    const messages = mine.filter((m) => m.definition !== base.definition);
    const permitted = interfaceRevision(d, revision)!.outputs.find((o) => o.id === base.output || o.id === slot.key)?.configurable ?? [];
    const what = { into: slot.into.id, messages: messages.map((m) => m.id), encodings: x.encodings, permitted };
    const comparison: Comparison = messages.length ? compareForConsolidation(d, what) : { differences: [], names: [], problems: [] };
    // Those that follow the definition already, the first among them, can have values that the interface has to permit.
    const kept = [...(had ? [] : [base]), ...mine.filter((m) => !messages.includes(m))].flatMap((m) => ownValues(d, m, permitted));
    comparison.differences.unshift(...kept);
    comparison.problems.unshift(...unique(kept.filter((y) => y.outcome === 'in the way').map((y) => y.text)));
    if (messages.length || kept.length) plan.compared.push({ slot, comparison });
    problems[4].push(...comparison.problems.map((text) => {
      const about = comparison.differences.find((y) => y.outcome === 'in the way' && y.text === text);
      const r = about && realizationOf(start, about);
      return say(text, r ? encodingField(r.id) : undefined);
    }));
    if (comparison.problems.length || !messages.length) continue;
    const was = d;
    const into = messageOf(d, slot.into.id)!.definition;
    run(4, keepVariables(d, d.messages.filter((m) => m.definition === into || what.messages.includes(m.id)).map((m) => m.id)));
    if (!run(4, consolidate(d, what, newId))) continue;
    for (const m of messages) { moved.set(m.definition, messageOf(d, slot.into.id)!.definition); changed.add(m.id); }
    for (const n of comparison.names) {
      const r = was.realizations.find((y) => y.id === n.record || y.frames.some((f) => f.id === n.record));
      const m = messageOf(was, r?.messageId ?? n.record);
      plan.names.push({ ...n, lru: m?.publisher ? deviceName(was, m.publisher) : '', where: r ? 'In code' : 'Message', ...(r ? { bus: busName(was, r.bus) } : {}) });
    }
  }
  if (problems[4].length) problems[5].push(say('Something in step 4 stands in the way. Go back and look at the differences.'));
  if (problems[3].length || problems[4].length) return plan;

  // 4. The interface for the others.
  if (!run(3, followReaders(d, moved)) || !run(3, fitInterface(d, x, revision, outputs, reads, newId))) return plan;
  for (const id of moved.keys()) { const gone = removeRevision(d, id); if (!gone.problems.length) d = gone.design; }
  for (const id of x.others) if (!run(3, pinInterface(d, id, revision, newId))) return plan;

  // The steps above are to make both of these true. If one misses something, nothing is changed.
  const known = new Set(instanceFindings(start).map((f) => `${f.rule} ${f.item}`));
  problems[3].push(...instanceFindings(d).filter((f) => f.level === 'Error' && !known.has(`${f.rule} ${f.item}`)).map((f) => say(f.text)));
  if (read(start, changed) !== read(d, changed)) problems[4].push(say('This would change more than names, so it is not done.'));
  if (!Object.values(problems).some((y) => y.length)) plan.design = d;
  return plan;
}

/** The transmission that a difference is about, if it is about one. */
export const realizationOf = (d: InstanceDesign, x: Pick<Difference, 'record'>): Transmission | undefined => d.realizations.find((r) => r.id === x.record || r.frames.some((f) => f.id === x.record));

/** Everything in one edit, or the reasons why not. */
export const combine = (x: CombineDraft) => (d: InstanceDesign, newId: NewId): Edited => {
  const { design, notes, problems } = planOf(d, x, newId);
  return design ? { design, problems: [], notes } : { design: d, problems: Object.values(problems).flat().map((p) => p.text), notes: [] };
};

// ---------------------------------------------------------------------------
// What can be done about a difference

export interface Remedy {
  /** The interface could let each LRU have its own. */
  permit?: Setting;
  /** The transmission could keep the encoding it has. */
  keep?: boolean;
  /** Encodings of the shared definition to choose from. */
  choose?: string[];
  /** Only an edit of the message itself makes them the same. */
  edit?: boolean;
}
export function remedyFor(d: InstanceDesign, x: CombineDraft, slot: Slot, y: Difference): Remedy {
  if (y.outcome !== 'in the way') return {};
  if (!realizationOf(d, y)) return { edit: true };
  const to = definitionRevision(d, slot.into.definition);
  // One that follows the definition already has no encoding of its own to keep.
  const keep = to?.state === 'working' && messageOf(d, y.message)?.definition !== to.id;
  if (y.what === 'encoding') return { keep, choose: to?.encodings.map((e) => e.id) ?? [] };
  const setting = SETTINGS.find((s) => (fieldsOf(s) as string[]).includes(y.what));
  const permit = setting && !interfaceOf(d, x) && !(own(x.settings, slot.key) ?? []).includes(setting);
  return { keep, ...(permit ? { permit: setting } : {}), ...(permit || keep ? {} : { edit: true }) };
}
export const withSetting = (x: CombineDraft, key: string, s: Setting, on: boolean): CombineDraft => {
  const now = (own(x.settings, key) ?? []).filter((y) => y !== s);
  return { ...x, settings: { ...x.settings, [key]: on ? [...now, s] : now } };
};
/** An encoding for one transmission, KEEP_ENCODING, or '' to go by what fits. */
export const withEncoding = (x: CombineDraft, realization: string, to: string): CombineDraft => {
  const { [realization]: _was, ...rest } = x.encodings;
  return { ...x, encodings: to ? { ...rest, [realization]: to } : rest };
};
export { KEEP_ENCODING };

// ---------------------------------------------------------------------------
// The steps

/** What each step was decided on. */
function inputsOf(d: InstanceDesign, x: CombineDraft, plan: Plan, step: StepId): Record<string, string> {
  const all = [x.model, ...x.others];
  const messages = all.map((id) => [publishedBy(d, id), readBy(d, id).map((s) => s.messageId)]);
  return {
    'the choice of LRUs': JSON.stringify(all),
    ...(step >= 2 && step < 4 ? { 'the hardware': JSON.stringify([typeOfAll(d, x), all.map((id) => [deviceOf(d, id)?.typeId, deviceOf(d, id)?.ports])]) } : {}),
    ...(step === 3 ? { 'what these LRUs send and read': JSON.stringify(messages) } : {}),
    ...(step === 4 ? { 'the list of differences': JSON.stringify(plan.compared.map((y) => y.comparison.differences.map((z) => [z.record, z.what, z.own, z.shared, z.outcome]))) } : {}),
    ...(step === 5 ? { 'the choice of messages': JSON.stringify([x.messages, x.reads]) } : {}),
    ...(step === 6 ? { 'the list of names': JSON.stringify(plan.names) } : {}),
  };
}
export type Confirmed = ConfirmedSteps<StepId>;
export const confirmCombination = (d: InstanceDesign, x: CombineDraft, plan: Plan, step: StepId, so: Confirmed): Confirmed => ({ ...so, [step]: inputsOf(d, x, plan, step) });
export const combineStates = (d: InstanceDesign, x: CombineDraft, plan: Plan, so: Confirmed): Record<StepId, StepState> => statesOf(STEPS, so, (step) => inputsOf(d, x, plan, step), plan.problems);

/** Whether the LRUs have one interface in this design. */
export const isCombined = (d: InstanceDesign, x: CombineDraft): boolean => {
  const pin = deviceOf(d, x.model)?.interfaceRevision;
  return pin !== undefined && x.others.length > 0 && x.others.every((id) => deviceOf(d, id)?.interfaceRevision === pin);
};

/** Moves a draft to another version of the design. What leads nowhere any more is left out, and said. */
export function rebaseCombination(d: InstanceDesign, x: CombineDraft): { draft: CombineDraft; notes: string[] } {
  const notes: string[] = [];
  const kept = <T,>(xs: Record<string, T>, holds: (key: string, value: T) => boolean) => Object.fromEntries(Object.entries(xs).filter(([k, v]) => holds(k, v)));
  const gone = x.others.filter((id) => !deviceOf(d, id));
  if (gone.length) notes.push(`${list(gone)} ${gone.length === 1 ? 'is' : 'are'} no longer in the project, and left out.`);
  const others = x.others.filter((id) => deviceOf(d, id));
  const [slots, inputs] = [slotsOf(d, x), inputSlotsOf(d, x)];
  const all = { messages: kept(x.messages, (k, v) => { const [device, slot] = k.split(' '); return others.includes(device) && slots.some((s) => s.key === slot) && (v === NONE || messageOf(d, v)?.publisher === device); }), reads: kept(x.reads, (k, v) => d.subscriptions.some((s) => s.id === k) && (v === OWN || inputs.some((i) => i.key === v))) };
  const lost = [x.messages, x.reads].flatMap(Object.keys).length - [all.messages, all.reads].flatMap(Object.keys).length;
  if (lost && !gone.length) notes.push(`${plural(lost, 'choice')} of messages ${lost === 1 ? 'leads' : 'lead'} nowhere any more. Look at step 3 again.`);
  const encodings = kept(x.encodings, (k, v) => d.realizations.some((r) => r.id === k) && (v === KEEP_ENCODING || d.definitions.some((y) => y.revisions.some((r) => r.encodings.some((e) => e.id === v)))));
  return { draft: { ...x, others, ...all, encodings }, notes };
}

export const NAMES_HEADER = ['lru', 'where', 'bus', 'record', 'before', 'after'];
export const nameRows = (names: NameChange[]): string[][] => [NAMES_HEADER, ...names.map((n) => [n.lru, n.where, n.bus ?? '', n.record, n.before, n.after])];
