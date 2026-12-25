import { inputIsTaken } from './decisions';
import { edit } from './edit';
import { subscriptionId } from './form';
import { permits } from './inputPorts';
import type { Edited, InstanceDesign, Note, ReceiverBinding, SourceMapping, Subscription } from './types';
import { definitionRevision, deviceName, deviceOf, inputsOf, interfaceRevision, messageLabel, messageOf, revisionWithId } from './values';
import { list } from '../routing';

/** The edits of who listens to whom. */

export interface NewSubscription {
  messageId: string;
  device: string;
  /** Needed when the receiver has an interface. */
  input?: string;
}
/** What stands in the way of a subscription. `instead` is one that it takes the place of. */
export function subscriptionProblems(d: InstanceDesign, x: NewSubscription, instead?: string): string[] {
  const m = messageOf(d, x.messageId);
  const device = deviceOf(d, x.device);
  if (!m) return [`There is no message ${x.messageId}.`];
  if (!device) return [`There is no LRU ${x.device}.`];
  const name = deviceName(d, x.device);
  if (m.publisher === x.device || m.publishersToSettle?.includes(x.device)) return [`${name} publishes ${messageLabel(d, m)} itself.`];
  const others = d.subscriptions.filter((s) => s.device === x.device && s.id !== instead);
  if (others.some((s) => s.messageId === x.messageId)) return [`${name} is a receiver of ${messageLabel(d, m)} already.`];
  if (!interfaceRevision(d, device.interfaceRevision)) return x.input === undefined ? [] : [`${name} has no interface, so it has no inputs.`];
  const input = inputsOf(d, x.device).find((i) => i.id === x.input);
  if (!input) return [`Choose the input of ${name} that reads it.`];
  if (!input.accepts.includes(m.definition)) return [`${input.name} of ${name} does not accept ${messageLabel(d, m)} ${revisionWithId(d, m.definition, m.id)}; it accepts ${list(input.accepts.map((id) => revisionWithId(d, id, m.id))) || 'none'}.`];
  return inputIsTaken(others.filter((s) => s.input === input.id)) ? [`${input.name} of ${name} has a source already.`] : [];
}

const made = (x: NewSubscription): Subscription => ({ id: subscriptionId(x.messageId, x.device), messageId: x.messageId, device: x.device, ...(x.input === undefined ? {} : { input: x.input }) });

const signalsOf = (d: InstanceDesign, messageId: string) => { const m = messageOf(d, messageId); return (m && definitionRevision(d, m.definition)?.signalIds) ?? []; };
const nameOfSignal = (d: InstanceDesign, id: string) => d.signals.find((x) => x.id === id)?.name ?? id;
const sourceName = (d: InstanceDesign, messageId: string) => { const m = messageOf(d, messageId); return m ? messageLabel(d, m) : messageId; };

/**
 * Before a device gets another source of a signal, a variable that names none is written down as that of the source it
 * was for. Otherwise it would go to the new one when the old one ends. One that several messages share is kept for each.
 * What the device publishes itself keeps its variable, which is for no source. Gives those that were written down.
 * `also` are signals of a source that ends in the same edit.
 */
export function nameSources(next: InstanceDesign, device: string, messageId: string, also: string[] = []): SourceMapping[] {
  const written: SourceMapping[] = [];
  const definitionOf = (id: string) => { const m = messageOf(next, id)!; return next.definitions.find((x) => x.revisions.some((r) => r.id === m.definition))!.id; };
  const coming = [...signalsOf(next, messageId), ...also];
  const own = next.messages.filter((m) => m.publisher === device || m.publishersToSettle?.includes(device)).flatMap((m) => signalsOf(next, m.id));
  const mine = next.subscriptions.filter((s) => s.device === device);
  next.mappings = next.mappings.flatMap((x) => {
    // One with a path and no source is for what the device sends, and stays so. One that nobody has assigned is for no source.
    if (x.device !== device || x.subscriptionId !== undefined || x.frameId !== undefined || x.unassigned || !coming.includes(x.signalId) || own.includes(x.signalId)) return [x];
    const named = new Set(next.mappings.flatMap((y) => (y.device === device && y.signalId === x.signalId && y.subscriptionId !== undefined ? [y.subscriptionId] : [])));
    const was = mine.filter((s) => signalsOf(next, s.messageId).includes(x.signalId) && !named.has(s.id));
    const definitions = was.map((s) => definitionOf(s.messageId));
    // Two instances of one definition already, and it says neither: that is for a person, and Checks asks.
    if (!was.length || new Set(definitions).size < definitions.length) return [x];
    const each = was.map((s) => ({ ...x, subscriptionId: s.id }));
    written.push(...each);
    return each;
  });
  return written;
}
/** The variables of a source, by name. */
const variablesOf = (d: InstanceDesign, subscription: string) => d.mappings.filter((x) => x.subscriptionId === subscription);
const listed = (d: InstanceDesign, xs: InstanceDesign['mappings']) => xs.map((x) => `${x.variable || 'no variable yet'} for ${nameOfSignal(d, x.signalId)}`).join(', ');

export const subscribe = (d: InstanceDesign, x: NewSubscription): Edited => edit(d, (next, notes) => {
  const problems = subscriptionProblems(next, x);
  if (problems.length) return problems;
  const kept = nameSources(next, x.device, x.messageId);
  next.subscriptions.push(made(x));
  for (const s of new Set(kept.map((m) => m.subscriptionId!))) {
    const old = next.subscriptions.find((y) => y.id === s)!;
    notes.push({ kind: 'choose', device: x.device, record: made(x).id, text: `${deviceName(next, x.device)} keeps ${listed(next, kept.filter((m) => m.subscriptionId === s))} from ${sourceName(next, old.messageId)}. Give what comes from ${sourceName(next, x.messageId)} a variable of its own.` });
  }
});

/** Ends a subscription. A variable that was for this source stays, and is a finding until it has another. */
export const unsubscribe = (d: InstanceDesign, id: string): Edited => edit(d, (next, notes) => {
  const old = next.subscriptions.find((s) => s.id === id);
  if (!old) return [`There is no subscription ${id}.`];
  next.subscriptions = next.subscriptions.filter((s) => s.id !== id);
  notes.push(...leftOver(next, old));
});

/** What a source that ended leaves behind: variables that name it, and those that name none and nothing else brings. */
function leftOver(d: InstanceDesign, old: Subscription): Note[] {
  const signals = signalsOf(d, old.messageId);
  const still = new Set([...d.subscriptions.filter((s) => s.device === old.device).map((s) => s.messageId), ...d.messages.filter((m) => m.publisher === old.device).map((m) => m.id)].flatMap((id) => signalsOf(d, id)));
  const open = d.mappings.filter((x) => x.device === old.device && x.subscriptionId === undefined && signals.includes(x.signalId) && !still.has(x.signalId));
  const left = [...variablesOf(d, old.id), ...open];
  return left.length ? [{ kind: 'choose', device: old.device, record: old.id, text: `${deviceName(d, old.device)} no longer reads ${sourceName(d, old.messageId)}. These variables stay without a source: ${listed(d, left)}.` }] : [];
}

/**
 * Takes the same input from another source. That is another subscription. The variables of the old one stay with it, path
 * and all, and are set aside: a person gives them to the new source. One that names no source is written down as that of
 * the old one, or it would be shown for the new one by itself.
 */
export const changeSource = (d: InstanceDesign, id: string, messageId: string): Edited => edit(d, (next, notes) => {
  const at = next.subscriptions.findIndex((s) => s.id === id);
  if (at < 0) return [`There is no subscription ${id}.`];
  const old = next.subscriptions[at];
  if (old.messageId === messageId) return ['It has this source already.'];
  const x = { messageId, device: old.device, input: old.input };
  const problems = subscriptionProblems(next, x, id);
  if (problems.length) return problems;
  const now = made(x);
  nameSources(next, old.device, messageId, signalsOf(next, old.messageId));
  next.subscriptions[at] = now;
  const left = variablesOf(next, id);
  if (left.length) notes.push({ kind: 'choose', device: old.device, record: now.id, text: `${deviceName(next, old.device)} takes ${sourceName(next, messageId)} in place of ${sourceName(next, old.messageId)}. These variables stay with the old source and are set aside: ${listed(next, left)}. Give them to the new one where they are for it.` });
});

/** Names the paths that count for a receiver. Without any, the wiring decides again. */
export const bindPaths = (d: InstanceDesign, id: string, bindings: ReceiverBinding[]): Edited => edit(d, (next) => {
  const s = next.subscriptions.find((x) => x.id === id);
  if (!s) return [`There is no subscription ${id}.`];
  const problems = bindings.flatMap((b) => {
    const r = next.realizations.find((x) => x.id === b.realizationId && x.messageId === s.messageId);
    const port = deviceOf(next, s.device)?.ports.find((x) => x.id === b.port);
    const input = inputsOf(next, s.device).find((i) => i.id === s.input);
    if (r && port?.bus === r.bus && !permits(input, port)) return [`${input!.name} of ${deviceName(next, s.device)} takes it at ${input!.ports.join(' or ')} only, and not at ${port.name}.`];
    return !r ? [`${b.realizationId} does not carry this message.`] : !port || port.bus !== r.bus ? [`${b.port} of ${deviceName(next, s.device)} is not wired to the bus of ${r.id}.`] : [];
  });
  if (bindings.length) s.bindings = structuredClone(bindings);
  else delete s.bindings;
  return problems;
});
