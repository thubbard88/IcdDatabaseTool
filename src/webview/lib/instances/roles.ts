import type { Role } from '../../../core/model/types';
import { acceptsMessage } from '../expected/source';
import { inputIsTaken } from './decisions';
import { edit } from './edit';
import { subscriptionId } from './form';
import { isOnItsBus } from './inputPorts';
import { publishDefinition, publishOutput } from './installations';
import { subscriptionProblems } from './subscriptions';
import type { Edited, InstanceDesign, InterfaceInput, NewId } from './types';
import { definitionRevision, deviceName, deviceOf, inputsOf, interfaceRevision, messageLabel, messageOf, outputOf } from './values';

/** Setting a role in the routing matrix, where an LRU with an interface reads at its inputs and a message has one publisher. */

/** By ID, as the records are. */
export interface RoleAt { messageId: string; device: string; /** The input to read it at, where one was chosen. */ input?: string }

const nameOf = (d: InstanceDesign, messageId: string) => {
  const r = definitionRevision(d, messageOf(d, messageId)?.definition ?? '');
  return r ? `${r.name} ${r.label}` : messageId;
};

/** The inputs of an LRU that a message can go to, or why there is none. */
export function inputsFor(d: InstanceDesign, { messageId, device }: RoleAt): { free: InterfaceInput[]; why?: string } {
  const name = deviceName(d, device);
  const accepting = inputsOf(d, device).filter((i) => acceptsMessage(d, i, deviceOf(d, device), messageId));
  const sourcesOf = (i: InterfaceInput) => d.subscriptions.filter((s) => s.device === device && s.input === i.id);
  const reached = (i: InterfaceInput) => Number(isOnItsBus(d, deviceOf(d, device)!, i, messageId));
  const free = accepting.filter((i) => !inputIsTaken(sourcesOf(i))).sort((a, b) => reached(b) - reached(a));
  if (free.length) return { free };
  if (!accepting.length) {
    const own = interfaceRevision(d, deviceOf(d, device)?.interfaceRevision);
    return { free, why: `${name} has no need for ${nameOf(d, messageId)}.${own ? ` Its description is ${own.name} ${own.label}.` : ''}` };
  }
  const taken = accepting.map((i) => `${i.name} reads ${sourcesOf(i).map((s) => { const m = messageOf(d, s.messageId); return m ? messageLabel(d, m) : s.messageId; }).join(', ')}`);
  return { free, why: `Every need of ${name} for it has a source: ${taken.join('; ')}. A need takes one source, so end that subscription first.` };
}

/** Whether a role can be set at once, needs an answer first, or cannot be set. */
export type Step =
  | { kind: 'set' }
  /** Those that it arrives at come first. `far` are the IDs of the others. */
  | { kind: 'choose'; inputs: InterfaceInput[]; far: string[] }
  /** The message has a publisher. This LRU can publish one of its own. */
  | { kind: 'own'; publisher: string }
  /** Old data names several publishers, of which one is to stay. */
  | { kind: 'several'; publishers: string[] }
  | { kind: 'refused'; why: string };

/** Why an LRU cannot publish another instance of the definition of a message. */
function ownProblem(d: InstanceDesign, { messageId, device }: RoleAt): string | undefined {
  const definition = messageOf(d, messageId)!.definition;
  const name = deviceName(d, device);
  const there = d.messages.find((m) => m.publisher === device && m.definition === definition);
  if (there) return `${name} publishes its own already, ${there.id}.`;
  const own = interfaceRevision(d, deviceOf(d, device)?.interfaceRevision);
  return own && !own.outputs.some((o) => o.definition === definition) ? `${name} publishes what its description says, and ${own.name} ${own.label} has no output ${nameOf(d, messageId)}.` : undefined;
}

export function stepFor(d: InstanceDesign, at: RoleAt, role: Role): Step {
  const m = messageOf(d, at.messageId);
  if (role === 'P' && m?.publisher !== undefined && m.publisher !== at.device) {
    const why = ownProblem(d, at);
    const publisher = deviceName(d, m.publisher);
    return why ? { kind: 'refused', why: `${publisher} publishes it, and a published message has one publisher. ${why}` } : { kind: 'own', publisher };
  }
  if (role === 'P' && m?.publishersToSettle?.length) return { kind: 'several', publishers: m.publishersToSettle.map((x) => deviceName(d, x)) };
  if (role === 'S' && m?.publisher !== at.device && deviceOf(d, at.device)?.interfaceRevision !== undefined) {
    const { free } = inputsFor(d, at);
    if (free.length > 1) return { kind: 'choose', inputs: free, far: free.filter((i) => !isOnItsBus(d, deviceOf(d, at.device)!, i, at.messageId)).map((i) => i.id) };
  }
  const [why] = roleProblems(d, [at], role);
  return why ? { kind: 'refused', why } : { kind: 'set' };
}

/** Changes the lists of the design it is given, or says why not and leaves them as they are. */
function put(d: InstanceDesign, at: RoleAt, role: Role, input?: string): string | undefined {
  const { messageId, device } = at;
  const place = d.messages.findIndex((x) => x.id === messageId);
  const m = d.messages[place];
  if (!m) return `There is no message ${messageId}.`;
  if (!deviceOf(d, device)) return `There is no LRU ${device}.`;
  const name = deviceName(d, device);
  const pinned = deviceOf(d, device)!.interfaceRevision !== undefined;
  const publishes = m.publisher === device || !!m.publishersToSettle?.includes(device);
  const others = d.subscriptions.filter((s) => s.messageId !== messageId || s.device !== device);

  if (role === 'P') {
    if (publishes) return undefined;
    if (m.publisher !== undefined) return `${messageLabel(d, m)} has a publisher already, and takes one.`;
    if (m.publishersToSettle?.length) return `${messageLabel(d, m)} has several publishers. Take the role from all but one of them.`;
    if (pinned) return `${name} publishes what its description says.`;
    const { publishersToSettle: _none, ...rest } = m;
    d.messages[place] = { ...rest, publisher: device };
    d.subscriptions = others;
    return undefined;
  }

  if (publishes) {
    if (outputOf(d, m)?.required && m.publisher === device) return `The description of ${name} requires that it publishes this.`;
    const { publisher: _was, output: _of, publishersToSettle, ...rest } = m;
    const left = publishersToSettle?.filter((x) => x !== device) ?? [];
    d.messages[place] = { ...rest, ...(left.length === 1 ? { publisher: left[0] } : left.length ? { publishersToSettle: left } : {}) };
  }
  if (!role) { d.subscriptions = others; return undefined; }
  if (d.subscriptions.length !== others.length) return undefined;
  let why: string | undefined;
  let to = input ?? at.input;
  if (pinned && to === undefined) {
    const { free, why: none } = inputsFor(d, at);
    if (free.length === 1) to = free[0].id;
    else why = none ?? `${name} has several needs for it. Set this one by itself and choose.`;
  }
  const x = { messageId, device, ...(to === undefined ? {} : { input: to }) };
  why ??= subscriptionProblems(d, x)[0];
  if (why) { d.messages[place] = m; return why; }
  d.subscriptions = [...d.subscriptions, { id: subscriptionId(messageId, device), ...x }];
  return undefined;
}

/** Why each of these roles cannot be set, in turn: two of them can want the same input. */
export function roleProblems(d: InstanceDesign, cells: RoleAt[], role: Role): (string | undefined)[] {
  const trial = { ...d, messages: [...d.messages] };
  return cells.map((c) => put(trial, c, role));
}

/**
 * What becomes of each of these, made receivers one after another. `inputs` are those of the description that are free for
 * it. Where several are, the one that the message arrives at is taken when it is the only such one, and else it has to be chosen.
 */
export function planReceivers(d: InstanceDesign, cells: RoleAt[]): { why?: string; input?: string; inputs?: InterfaceInput[] }[] {
  const trial = { ...d, messages: [...d.messages] };
  return cells.map((c) => {
    const lru = deviceOf(d, c.device);
    const inputs = lru?.interfaceRevision !== undefined ? inputsFor(trial, c).free : [];
    if (!inputs.length) return { why: put(trial, c, 'S') };
    const near = inputs.length > 1 ? inputs.filter((i) => isOnItsBus(d, lru!, i, c.messageId)) : inputs;
    const input = inputs.some((i) => i.id === c.input) ? c.input : near.length === 1 ? near[0].id : undefined;
    if (input === undefined) return { inputs, why: `${deviceName(d, c.device)} has several needs for it. Choose one here.` };
    return { inputs, input, why: put(trial, { ...c, input }, 'S') };
  });
}

/** Sets one role in each cell, as one edit. `input` is the one that was chosen, for a single cell. */
export const setRolesAt = (d: InstanceDesign, cells: RoleAt[], role: Role, input?: string): Edited => edit(d, (next) => cells.flatMap((c) => put(next, c, role, input) ?? []));

/** An instance of the same definition, for an LRU to publish itself. It is the last message of the result. */
export function publishOwn(d: InstanceDesign, at: RoleAt, newId: NewId): Edited {
  const why = messageOf(d, at.messageId) ? ownProblem(d, at) : `There is no message ${at.messageId}.`;
  if (why) return { design: d, problems: [why], notes: [] };
  const { definition } = messageOf(d, at.messageId)!;
  const output = interfaceRevision(d, deviceOf(d, at.device)?.interfaceRevision)?.outputs.find((o) => o.definition === definition);
  return output ? publishOutput(d, at.device, output.id, newId) : publishDefinition(d, at.device, definition, newId);
}
