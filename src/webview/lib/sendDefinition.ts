import { keptDesign } from '../../storage/records';
import { editRecords } from './editRecords';
import type { Bus, Project } from '../model/types';
import type { Finding } from './checks';
import { effectOf, type Effect } from './guided/review';
import { applyReviewed, statesOf, type Applied, type Confirmed as ConfirmedSteps, type Problem, type Step, type StepState } from './guided/steps';
import { readersIn, type Choice } from './installLru';
import { publishDefinition, publishOutput, transmit } from './instances/installations';
import { reachOf } from './instances/preview';
import { sampleOf } from './instances/sharedEdit';
import { usesInstances } from './instances/shown';
import { subscribe } from './instances/subscriptions';
import type { DefinitionRevision, Edited, Encoding, InstanceDesign, InstalledDevice, InterfaceOutput, NewId } from './instances/types';
import { definitionRevision, deviceName, deviceOf, interfaceRevision } from './instances/values';
import { carriesFrames } from './protocols';
import { triedOut } from './routeCause';
import { draftId, usedIds } from './usedIds';
import { withoutUnavailable } from './subscribeGuard';

/**
 * Add message with a definition that is there: one more LRU sends it, as a message of its own. Its signals, layout and
 * values are those of the definition, so there is nothing to lay out. An LRU with an interface sends what that offers.
 */

export type StepId = 1 | 2 | 3;
export const STEPS: Step<StepId>[] = [{ id: 1, label: 'Definition and LRU' }, { id: 2, label: 'Buses and receivers' }, { id: 3, label: 'Review' }];

export interface SendDraft {
  /** Message.id, chosen once when the draft is started. */
  id: string;
  /** DefinitionRevision.id */
  revision: string;
  /** Permanent ID of the LRU that sends it. */
  publisher: string;
  /** InstalledPort.id of each port it goes out through. Absent: the first that can take it. */
  ports?: string[];
  /** Encoding.id by port, where it is not the one proposed. */
  encodings: Record<string, string>;
  /** Choice.key of each receiver. */
  readers: string[];
}
export interface SendStart { /** Name of the LRU. */ publisher?: string }

/** Whether there is anything to choose from that a project of before does not have. */
export const canSend = (p: Project): boolean => usesInstances(keptDesign(p));
export const newSend = (p: Project, { publisher }: SendStart = {}): SendDraft =>
  ({ id: draftId(p, 'messages'), revision: '', publisher: p.devices.find((x) => x.id === publisher)?.uid ?? '', encodings: {}, readers: [] });

export interface Out {
  /** InstalledPort.id */
  port: string;
  name: string;
  bus: Bus;
  on: boolean;
  encodings: Encoding[];
  encoding: Encoding;
}
/** The draft with what it names looked up. */
export interface Setup {
  p: Project;
  d: InstanceDesign;
  revision?: DefinitionRevision;
  device?: InstalledDevice;
  /** Set where the LRU has an interface that offers this. */
  output?: InterfaceOutput;
  /** Wired ports that can send it. */
  outs: Out[];
  readers: Choice[];
}

export function lookUp(p: Project, x: SendDraft): Setup {
  const d = keptDesign(p);
  const [revision, device] = [definitionRevision(d, x.revision), deviceOf(d, x.publisher)];
  const output = interfaceRevision(d, device?.interfaceRevision)?.outputs
    .find((o) => o.definition === x.revision && !d.messages.some((m) => m.publisher === x.publisher && m.output === o.id));
  const encodings = (revision?.encodings ?? []).filter((e) => !output || output.encodings.includes(e.id));
  const type = d.deviceTypes?.find((t) => t.id === device?.typeId);
  const able = !encodings.length ? [] : (device?.ports ?? []).flatMap((port) => {
    const bus = p.buses.find((b) => b.id === port.bus);
    const can = bus && carriesFrames(bus) && (!output || output.ports.includes(port.portId ?? '')) && type?.ports.find((t) => t.id === port.portId)?.direction !== 'Receive';
    return can ? [{ port: port.id, name: port.name, bus }] : [];
  });
  const outs = able.map((o, i): Out => {
    // One that is sent on such a bus already fits it.
    const like = encodings.find((e) => sampleOf(d, e.id)?.bus.protocol === o.bus.protocol);
    return { ...o, on: x.ports ? x.ports.includes(o.port) : i === 0, encodings, encoding: encodings.find((e) => e.id === x.encodings[o.port]) ?? like ?? encodings[0] };
  });
  const at: Setup = { p, d, revision, device, output, outs, readers: [] };
  if (!revision || !device) return at;
  // The project with the message sent and nobody reading it, to see whom the wiring takes it to.
  const sent = triedOut(p, JSON.stringify([x.id, x.revision, x.publisher, outs.map((o) => [o.port, o.on, o.encoding.id])]), () => editRecords(p, (y, newId) => send({ ...x, readers: [] }, y, at, newId)).project);
  return { ...at, readers: readersIn(d, sent, revision.id, x.id).filter((c) => c.key.split(' ')[0] !== x.publisher) };
}

export function sendProblems(p: Project, x: SendDraft, at: Setup = lookUp(p, x)): Record<1 | 2, Problem[]> {
  const { d, revision, device, output, readers } = at;
  const one: Problem[] = [];
  if (!revision) one.push({ field: 'revision', text: x.revision ? 'That definition is no longer in the project. Choose another.' : 'Choose the message definition.' });
  if (!device) one.push({ field: 'publisher', text: x.publisher ? 'That LRU is no longer in the project. Choose another.' : 'Choose the LRU that sends it.' });
  if (revision && device && !output) {
    const [name, title] = [deviceName(d, device.id), `${revision.name} ${revision.label}`];
    const own = interfaceRevision(d, device.interfaceRevision);
    if (d.messages.some((m) => m.publisher === device.id && m.definition === revision.id)) one.push({ field: 'publisher', text: `${name} sends ${title} already. Choose another LRU.` });
    else if (own) one.push({ field: 'publisher', text: `${name} sends what its interface says, and ${own.name} ${own.label} does not have ${title}. Add it to a revision of the interface first, or choose another LRU.` });
  }
  return { 1: one, 2: x.readers.some((key) => !readers.some((c) => c.key === key)) ? [{ field: 'readers', text: 'A receiver cannot take this message any more. Take it out.' }] : [] };
}

/** All of the draft as one edit. */
function send(x: SendDraft, d: InstanceDesign, at: Setup, newId: NewId): Edited {
  let done: Edited = { design: d, problems: [], notes: [] };
  const run = (edit: (d: InstanceDesign) => Edited) => { if (!done.problems.length) done = edit(done.design); };
  const own: NewId = (kind, within) => (kind === 'message' ? x.id : newId(kind, within));
  run((y) => (at.output ? publishOutput(y, x.publisher, at.output.id, own) : publishDefinition(y, x.publisher, x.revision, own)));
  for (const o of at.outs.filter((y) => y.on)) run((y) => transmit(y, x.id, { bus: o.bus.id, port: o.port, encodingId: o.encoding.id }, newId));
  for (const key of x.readers) { const [device, input] = key.split(' '); run((y) => subscribe(y, { messageId: x.id, device, ...(input ? { input } : {}) })); }
  return done.problems.length ? { ...done, design: d } : done;
}

export interface SendReview extends Effect<StepId> {
  candidate: Project;
  blocking: { step: StepId; problem: Problem }[];
}
const STEP_OF: Record<string, StepId> = { interface: 2, transmitters: 2, address: 2, 'address-reused': 2, 'bus-load': 2, 'instance-hardware': 1 };

export function reviewSend(p: Project, x: SendDraft): SendReview {
  const at = lookUp(p, x);
  const problems = sendProblems(p, x, at);
  const blocking = ([1, 2] as const).flatMap((step) => problems[step].map((problem): SendReview['blocking'][number] => ({ step, problem })));
  let candidate = p;
  if (!blocking.length) {
    const made = editRecords(p, (d, newId) => send(x, d, at, newId));
    candidate = made.project;
    blocking.push(...made.result.problems.map((text) => ({ step: 2 as const, problem: { text } })));
  }
  const { project, left } = withoutUnavailable(p, candidate);
  return { ...effectOf(p, project, (f: Finding) => STEP_OF[f.rule]), left, candidate: project, blocking };
}
export const applySend = (same: boolean, p: Project, x: SendDraft, accepted?: string): Applied => applyReviewed(same, () => reviewSend(p, x), accepted);

function inputs(p: Project, x: SendDraft, step: StepId): Record<string, string> {
  if (step < 2) return {};
  const at = lookUp(p, x);
  return {
    'the definition': JSON.stringify(at.revision), 'the LRU': x.publisher, 'its ports and buses': JSON.stringify(at.outs.map((o) => [o.port, o.bus.id])),
    ...(step === 3 ? { 'what it is sent on': JSON.stringify(at.outs.map((o) => [o.on, o.encoding.id])), 'the receivers': x.readers.join() } : {}),
  };
}
export type Confirmed = ConfirmedSteps<StepId>;
export const confirmSend = (p: Project, x: SendDraft, step: StepId, so: Confirmed): Confirmed => ({ ...so, [step]: inputs(p, x, step) });
export const sendStates = (p: Project, x: SendDraft, so: Confirmed, problems = sendProblems(p, x)): Record<StepId, StepState> => statesOf(STEPS, so, (step) => inputs(p, x, step), problems);

/** Who sends a definition now, by name. */
export const sendersOf = (d: InstanceDesign, revision: string): string[] => reachOf(d, revision).installations.map((id) => deviceName(d, id));

/** Moves a draft to another version of the project. */
export function rebaseSend(p: Project, x: SendDraft): { draft: SendDraft; notes: string[] } {
  const notes: string[] = [];
  let { id } = x;
  if (usedIds(p).has(id)) { id = draftId(p, 'messages'); notes.push(`${x.id} was taken in the meantime. The message is now ${id}.`); }
  const devices = new Set(keptDesign(p).devices.map((y) => y.id));
  const readers = x.readers.filter((r) => devices.has(r.split(' ')[0]));
  if (readers.length < x.readers.length) notes.push('A receiver is no longer in the project, and is left out.');
  return { draft: { ...x, id, readers }, notes };
}
