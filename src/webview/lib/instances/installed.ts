import type { Bus } from '../../../core/model/types';
import { asBus } from '../eligibility';
import { addressProblem, addressWords, valueOf } from '../../../core/protocols';
import { acceptsMessage } from '../expected/source';
import { edit } from './edit';
import { isOnItsBus } from './inputPorts';
import { moveFrames } from './settle';
import { subscriptionProblems } from './subscriptions';
import type { Edited, InstanceDesign, InstalledDevice, InterfaceInput, InterfaceOutput, NewId, PublishedMessage, Subscription, Transmission } from './types';
import { definitionRevision, deviceName, deviceOf, effective, inputsOf, interfaceRevision, messageLabel, messageOf, outputOf, type Effective, addressIn } from './values';

/** What one installed LRU sends and needs, and the edits that its page offers beside those of the other files. */

export interface Sent {
  /** Absent for an output that its interface leaves open and that it does not publish. */
  message?: PublishedMessage;
  /** Absent when the interface has no such output. */
  output?: InterfaceOutput;
  /** Absent while it is on no bus. */
  transmission?: Transmission;
}
/** What an LRU with an interface sends, in the order of its outputs. What is no output of it comes last. */
export function sentOf(d: InstanceDesign, device: string): Sent[] {
  const mine = d.messages.filter((m) => m.publisher === device);
  const rows = (message: PublishedMessage, output?: InterfaceOutput): Sent[] => {
    const on = d.realizations.filter((r) => r.messageId === message.id && !r.example);
    return on.length ? on.map((transmission) => ({ message, output, transmission })) : [{ message, output }];
  };
  const outputs = interfaceRevision(d, deviceOf(d, device)?.interfaceRevision)?.outputs ?? [];
  return [
    ...outputs.flatMap((o) => { const own = mine.filter((m) => m.output === o.id); return own.length ? own.flatMap((m) => rows(m, o)) : [{ output: o }]; }),
    ...mine.filter((m) => !outputs.some((o) => o.id === m.output)).flatMap((m) => rows(m)),
  ];
}

export interface Needed {
  /** Absent when it reads something that its interface has no input for. */
  input?: InterfaceInput;
  /** None: not assigned. Several only after a merge. */
  sources: Subscription[];
}
export function neededOf(d: InstanceDesign, device: string): Needed[] {
  const mine = d.subscriptions.filter((s) => s.device === device);
  const inputs = inputsOf(d, device);
  return [
    ...inputs.map((input) => ({ input, sources: mine.filter((s) => s.input === input.id) })),
    ...mine.filter((s) => !inputs.some((i) => i.id === s.input)).map((s) => ({ sources: [s] })),
  ];
}

/** The messages that an input can take, those that arrive at one of its ports first. `instead` is the subscription that would make room. */
export const sourcesFor = (d: InstanceDesign, device: string, input: string, instead?: string): PublishedMessage[] => {
  const now = d.subscriptions.find((s) => s.id === instead);
  const all = d.messages.filter((m) => m.publisher !== undefined && m.id !== now?.messageId && !subscriptionProblems(d, { messageId: m.id, device, input }, instead).length);
  const near = new Set(all.filter((m) => isReached(d, device, input, m.id)));
  return [...near, ...all.filter((m) => !near.has(m))];
};
/** Why a sender of what an input accepts is not offered for it: a message is subscribed to once, so for one input of an LRU. */
export const takenSources = (d: InstanceDesign, device: string, input: string, instead?: string): string[] => {
  const to = inputsOf(d, device).find((i) => i.id === input);
  const unit = deviceOf(d, device);
  const others = d.subscriptions.filter((s) => s.device === device && s.id !== instead);
  const now = d.subscriptions.find((s) => s.id === instead)?.messageId;
  if (!to || !unit) return [];
  return others.flatMap((s) => {
    const m = messageOf(d, s.messageId);
    if (!m || m.publisher === undefined || m.id === now || !acceptsMessage(d, to, unit, m.id)) return [];
    const by = inputsOf(d, device).find((i) => i.id === s.input);
    return [`${messageLabel(d, m)} fits, but ${deviceName(d, device)} takes it ${by ? `for ${by.name} ` : ''}already. An LRU takes a message once.`];
  });
};
/** Whether a message is on a bus where an input of an LRU can take it. */
export const isReached = (d: InstanceDesign, device: string, input: string | undefined, messageId: string): boolean => {
  const x = deviceOf(d, device);
  return !!x && isOnItsBus(d, x, inputsOf(d, device).find((i) => i.id === input), messageId);
};
/** The inputs that could read what a subscription brings. */
export const inputsFor = (d: InstanceDesign, s: Subscription): InterfaceInput[] =>
  inputsOf(d, s.device).filter((i) => i.id !== s.input && !subscriptionProblems(d, { messageId: s.messageId, device: s.device, input: i.id }, s.id).length)
    .sort((a, b) => Number(isReached(d, s.device, b.id, s.messageId)) - Number(isReached(d, s.device, a.id, s.messageId)));

/** One value of a transmission, for all its frames that agree on it. */
export interface Shown extends Effective<string> {
  /** FrameAssignment.id */
  frames: string[];
}
export function shownOf(d: InstanceDesign, r: Transmission, key: 'address' | 'rateHz'): Shown[] {
  const out: Shown[] = [];
  for (const f of r.frames) {
    const e = effective(d, r, f, key);
    const text = (x: unknown) => (x === undefined ? undefined : key === 'rateHz' ? `${x} Hz` : String(x));
    const x = { value: text(e.value), inherited: text(e.inherited), from: e.from };
    const same = out.find((y) => y.value === x.value && y.inherited === x.inherited && y.from === x.from);
    if (same) same.frames.push(f.id);
    else out.push({ ...x, frames: [f.id] });
  }
  return out;
}

/** What the bus calls it, "Frame ID" or "Label", or for transmissions on buses of several kinds "ID". */
export function addressTitle(buses: (Bus | undefined)[]): string {
  const words = new Set(buses.flatMap((b) => (b ? [addressWords(b).title] : [])));
  return words.size === 1 ? [...words][0] : 'ID';
}

/** Says which input reads what an LRU subscribes to already. */
export const setInput = (d: InstanceDesign, id: string, input: string): Edited => edit(d, (next) => {
  const s = next.subscriptions.find((x) => x.id === id);
  if (!s) return [`There is no subscription ${id}.`];
  const problems = subscriptionProblems(next, { messageId: s.messageId, device: s.device, input }, id);
  s.input = input;
  return problems;
});

/** A label is the same for every unit, so only a bus with IDs is asked. */
const strappedBus = (d: InstanceDesign, device: InstalledDevice | undefined) => d.buses.find((b) => device?.ports.some((p) => p.bus === b.id) && !addressWords(b).isName && addressProblem(b, '0').status !== 'none') ?? asBus('CAN');
/** The ID that one LRU is strapped to at an input, where each has its own. Empty takes it back. */
export const setStrapped = (d: InstanceDesign, id: string, input: string, address: string): Edited => edit(d, (next) => {
  const device = deviceOf(next, id);
  if (!device) return [`There is no LRU ${id}.`];
  const text = address.trim();
  const wrong = text ? valueOf(addressProblem(strappedBus(next, device), text)) : undefined;
  if (wrong) return [wrong];
  const rest = (device.strapped ?? []).filter((x) => x.input !== input);
  const all = text ? [...rest, { input, address: text }] : rest;
  if (all.length) device.strapped = all; else delete device.strapped;
});

/** The redundancy group and channel of an LRU. Labels only: nothing is worked out from them. */
export const setRedundancy = (d: InstanceDesign, id: string, x: InstalledDevice['redundancy']): Edited => edit(d, (next) => {
  const device = deviceOf(next, id);
  if (!device) return [`There is no LRU ${id}.`];
  delete device.redundancy;
  const [group, channel] = [x?.group.trim(), x?.channel.trim()];
  if (!group && !channel) return;
  if (!group) return ['Give the group a name, or leave both empty.'];
  if (!channel) return [`Say which channel of ${group} it is.`];
  device.redundancy = { group, channel };
});

/** Puts a transmission in another encoding of its message. It keeps its ID and its bus. Its frames are new, as they are other frames. */
export const setEncoding = (d: InstanceDesign, realizationId: string, encodingId: string, newId: NewId): Edited => edit(d, (next, notes) => {
  const r = next.realizations.find((x) => x.id === realizationId);
  const m = r && messageOf(next, r.messageId);
  const to = m && definitionRevision(next, m.definition);
  if (!r || !m || !to) return [`There is no frame ${realizationId}.`];
  if (!to.encodings.some((e) => e.id === encodingId)) return [`${to.name} ${to.label} has no encoding ${encodingId}.`];
  if (outputOf(next, m)?.encodings.includes(encodingId) === false) return ['The description does not offer this encoding.'];
  r.encodingId = encodingId;
  moveFrames(next, r, to, newId, notes);
});

/** Whether another message is called the same, so that their names alone do not tell two sources apart. */
export const sharesName = (d: InstanceDesign, m: PublishedMessage): boolean => d.messages.some((x) => x.id !== m.id && messageLabel(d, x) === messageLabel(d, m));
/** What a source is called in a list to choose from. With the ID or label where another has the same name. */
export const sourceLabel = (d: InstanceDesign, m: PublishedMessage): string => {
  const said = `${messageLabel(d, m)} ${definitionRevision(d, m.definition)?.label ?? ''}`.trim();
  const address = sharesName(d, m) ? addressIn(d, m.definition, m.id) : undefined;
  return address ? `${said}, ${address}` : said;
};
export function encodingLabel(d: InstanceDesign, definition: string, id: string): string {
  const encodings = definitionRevision(d, definition)?.encodings ?? [];
  const at = encodings.findIndex((e) => e.id === id);
  if (at < 0) return id;
  const { name, frames } = encodings[at];
  const said = frames.slice(0, 2).map((f) => [f.label, f.address, `${f.rateHz} Hz`].filter(Boolean).join(' ')).join('; ');
  return name || `Encoding ${at + 1}: ${said}${frames.length > 2 ? ` and ${frames.length - 2} more` : ''}`;
}
