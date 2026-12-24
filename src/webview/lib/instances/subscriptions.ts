import { inputIsTaken } from './decisions';
import { edit } from './edit';
import { subscriptionId } from './form';
import type { Edited, InstanceDesign, ReceiverBinding, Subscription } from './types';
import { deviceName, deviceOf, inputsOf, interfaceRevision, messageLabel, messageOf } from './values';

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
  if (others.some((s) => s.messageId === x.messageId)) return [`${name} subscribes to ${messageLabel(d, m)} already.`];
  if (!interfaceRevision(d, device.interfaceRevision)) return x.input === undefined ? [] : [`${name} has no interface, so it has no inputs.`];
  const input = inputsOf(d, x.device).find((i) => i.id === x.input);
  if (!input) return [`Choose the input of ${name} that reads it.`];
  if (!input.accepts.includes(m.definition)) return [`${input.name} of ${name} does not accept this revision of ${messageLabel(d, m)}.`];
  return inputIsTaken(others.filter((s) => s.input === input.id)) ? [`${input.name} of ${name} has a source already.`] : [];
}

const made = (x: NewSubscription): Subscription => ({ id: subscriptionId(x.messageId, x.device), messageId: x.messageId, device: x.device, ...(x.input === undefined ? {} : { input: x.input }) });

export const subscribe = (d: InstanceDesign, x: NewSubscription): Edited => edit(d, (next) => {
  const problems = subscriptionProblems(next, x);
  if (!problems.length) next.subscriptions.push(made(x));
  return problems;
});

/** Ends a subscription. A variable that was for this source stays, and is a finding until it has another. */
export const unsubscribe = (d: InstanceDesign, id: string): Edited => edit(d, (next) => {
  if (!next.subscriptions.some((s) => s.id === id)) return [`There is no subscription ${id}.`];
  next.subscriptions = next.subscriptions.filter((s) => s.id !== id);
});

/** Takes the same input from another source. That is another subscription, and the variables of the old one go along. Its paths do not: they are of the old source. */
export const changeSource = (d: InstanceDesign, id: string, messageId: string): Edited => edit(d, (next) => {
  const at = next.subscriptions.findIndex((s) => s.id === id);
  if (at < 0) return [`There is no subscription ${id}.`];
  const old = next.subscriptions[at];
  if (old.messageId === messageId) return ['It has this source already.'];
  const x = { messageId, device: old.device, input: old.input };
  const problems = subscriptionProblems(next, x, id);
  if (problems.length) return problems;
  next.subscriptions[at] = made(x);
  for (const m of next.mappings) if (m.subscriptionId === id) m.subscriptionId = next.subscriptions[at].id;
});

/** Names the paths that count for a receiver. Without any, the wiring decides again. */
export const bindPaths = (d: InstanceDesign, id: string, bindings: ReceiverBinding[]): Edited => edit(d, (next) => {
  const s = next.subscriptions.find((x) => x.id === id);
  if (!s) return [`There is no subscription ${id}.`];
  const problems = bindings.flatMap((b) => {
    const r = next.realizations.find((x) => x.id === b.realizationId && x.messageId === s.messageId);
    const port = deviceOf(next, s.device)?.ports.find((x) => x.id === b.port);
    return !r ? [`${b.realizationId} does not carry this message.`] : !port || port.bus !== r.bus ? [`${b.port} of ${deviceName(next, s.device)} is not wired to the bus of ${r.id}.`] : [];
  });
  if (bindings.length) s.bindings = structuredClone(bindings);
  else delete s.bindings;
  return problems;
});
