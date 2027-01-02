import { snapshotRead } from './stored/records';
import type { Message, Project, Realization, SoftwareMapping } from './model/types';
import { nameAdvice } from './codeNames';
import { addDefinition, editDefinition, editEncoding, editTransmission, removeMessage } from './designEdits';
import { fieldWithout, type Reference } from './editSignal';
import { frameName, frameSignals, layoutSignals } from './frames';
import { plainName, type Problems } from './newSignal';
import { rolesOf } from './lookup';
import { busByName, messageById, realizationsOf, signalById, subscribersOf } from './routing';
import { softwareFor } from './signalCatalogue';
import { subscriptionOf } from './sources';
import { same } from './diff';
import { keepRemoved, nextId, usedIds } from './usedIds';

/** Messages, the signals they hold, and the subsystems that group them. */

export interface MessageForm {
  name: string;
  description: string;
  /** Subsystem.id, or NEW_SUBSYSTEM. */
  subsystem: string;
  newSubsystem: string;
}

export const NEW_SUBSYSTEM = '+';
export const messageForm = (p: Project, m?: Message): MessageForm => ({
  name: m?.name ?? '', description: m?.description ?? '', subsystem: m?.subsystemId ?? (p.subsystems.length ? '' : NEW_SUBSYSTEM), newSubsystem: '',
});

const key = plainName;

export function subsystemProblem(p: Project, name: string, own?: string): string | undefined {
  if (!key(name)) return 'Give the subsystem a name.';
  const twin = p.subsystems.find((s) => s.id !== own && key(s.name) === key(name));
  return twin && `${twin.name} already exists. Choose another name.`;
}

export function messageProblems(p: Project, f: MessageForm, own?: string): Problems {
  const out: Problems = {};
  const twin = p.messages.find((m) => m.id !== own && key(m.name) === key(f.name));
  if (!key(f.name)) out.name = 'Give the message a name.';
  else if (twin) out.name = `${twin.name} already exists as ${twin.id}. Choose another name.`;
  // A name it has already is let be, so that the rest of the message can still be edited. Checks reports it.
  else if (f.name.trim() !== messageById(p, own ?? '')?.name) {
    const bad = nameAdvice(f.name.trim());
    if (bad) out.name = bad;
  }
  if (f.subsystem === NEW_SUBSYSTEM) {
    const bad = subsystemProblem(p, f.newSubsystem);
    if (bad) out.newSubsystem = bad;
  } else if (!p.subsystems.some((s) => s.id === f.subsystem)) out.subsystem = 'Choose a subsystem.';
  return out;
}

/** A readable ID that nothing has or had. The shared list knows numbered records only, so what is said about subsystems is added. */
export function subsystemId(p: Project, name: string): string {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'subsystem';
  const taken = new Set([
    ...[p, p.committed, ...p.baselines.flatMap((b) => snapshotRead(b) ?? [])].flatMap((d) => [...d.subsystems.map((s) => s.id), ...d.messages.map((m) => m.subsystemId), ...d.devices.flatMap((x) => x.subsystemId ?? [])]),
    ...p.history.flatMap((h) => (h.changes ?? []).flatMap((c) => c.path[1] ?? [])),
    ...usedIds(p),
  ]);
  let id = slug;
  for (let n = 2; taken.has(id); n++) id = `${slug}-${n}`;
  return id;
}

export function addSubsystem(p: Project, name: string): Project {
  if (subsystemProblem(p, name)) return p;
  return { ...p, subsystems: [...p.subsystems, { id: subsystemId(p, name), name: name.trim() }] };
}

export function renameSubsystem(p: Project, id: string, name: string): Project {
  const s = p.subsystems.find((x) => x.id === id);
  if (!s || subsystemProblem(p, name, id) || s.name === name.trim()) return p;
  return { ...p, subsystems: p.subsystems.map((x) => (x === s ? { ...s, name: name.trim() } : x)) };
}

/** What still belongs to a subsystem. It can be deleted only when there is nothing. */
export const subsystemUses = (p: Project, id: string) => ({ messages: p.messages.filter((m) => m.subsystemId === id).length, devices: p.devices.filter((d) => d.subsystemId === id).length });

/** Only one that groups no message and no device can go. */
export function deleteSubsystem(p: Project, id: string): Project {
  const s = p.subsystems.find((x) => x.id === id);
  if (!s || Object.values(subsystemUses(p, id)).some(Boolean)) return p;
  return { ...p, subsystems: p.subsystems.filter((x) => x !== s), removedIds: { ...p.removedIds, [id]: s.name } };
}

/** The message with what the form says, and the project it goes in: with the new subsystem, when it names one. */
function filled(p: Project, f: MessageForm, m: Message): { project: Project; message: Message } {
  const project = f.subsystem === NEW_SUBSYSTEM ? addSubsystem(p, f.newSubsystem) : p;
  const { description: _old, ...rest } = m;
  const text = f.description.trim();
  return { project, message: { ...rest, name: f.name.trim(), subsystemId: project === p ? f.subsystem : project.subsystems[project.subsystems.length - 1].id, ...(text ? { description: text } : {}) } };
}

export function addMessage(p: Project, f: MessageForm): Project {
  if (Object.keys(messageProblems(p, f)).length) return p;
  const { project, message } = filled(p, f, { id: nextId(p, 'messages'), name: '', subsystemId: '', signalIds: [], requirements: [] });
  return addDefinition(project, message);
}

export function editMessage(p: Project, id: string, f: MessageForm): Project {
  const m = messageById(p, id);
  if (!m || Object.keys(messageProblems(p, f, id)).length) return p;
  const { project, message } = filled(p, f, m);
  return same(m, message) ? p : editDefinition(project, m, () => message);
}

/** Everything that refers to a message and has to go first. Links of software ports are not here: they go with it, as `linksLost` says. */
export function messageReferences(p: Project, id: string): Reference[] {
  return [
    ...p.realizations.filter((r) => r.messageId === id).map((r): Reference => ({ text: `It is on ${r.bus} (${r.id})${r.example ? ' (example)' : ''}`, screen: 'messages', param: id, target: { realization: r.id } })),
    ...rolesOf(p, id).map(([device, role]): Reference => ({
      text: `${device} ${role === 'P' ? 'sends' : 'is a receiver of'} it`,
      // A receiver is taken off on Receives of the LRU.
      ...(role === 'P' ? { screen: 'routing', param: id } : { screen: 'devices', param: device, target: { show: 'receives' } }),
    })),
  ];
}

/** The LRU that sends it, when nothing else does. Deleting that one takes the message along. */
export const soleSender = (p: Project, id: string): string | undefined => { const all = rolesOf(p, id).filter(([, role]) => role === 'P'); return all.length === 1 ? all[0][0] : undefined; };

export function deleteMessage(p: Project, id: string): Project {
  if (!messageById(p, id) || messageReferences(p, id).length) return p;
  return keepRemoved(p, removeMessage(p, id));
}

/**
 * Writes down which signals each frame carries where that was only implied by
 * the message. Otherwise a signal added to the message would seem to be in
 * every single-frame realization, without a field for it.
 */
export function explicitMembership(p: Project, messageId: string): Project {
  if (!realizationsOf(p, messageId, true).some((r) => r.frames.some((f) => !f.signalIds))) return p;
  return editEncoding(p, (r) => r.messageId === messageId, 'definition', (frames, r) => frames.map((f) => {
    const { signalIds, ambiguous } = frameSignals(p, r, f);
    return f.signalIds || ambiguous ? f : { ...f, signalIds };
  }));
}

/** Signals the message could take: in use, and not in it yet. */
export const addable = (p: Project, m: Message) => p.signals.filter((s) => !s.retiredBy && !m.signalIds.includes(s.id));

export function addToMessage(p: Project, messageId: string, signalId: string): Project {
  const m = messageById(p, messageId);
  if (!m || !addable(p, m).some((s) => s.id === signalId)) return p;
  return editDefinition(explicitMembership(p, messageId), messageId, (x) => ({ ...x, signalIds: [...x.signalIds, signalId] }));
}

export interface TakeOut {
  project: Project;
  /** Frames that carry it now, with the fields that go or shrink. */
  frames: { at: string; fields: string[]; shared: string[]; empty: boolean }[];
  /** Analog channels that carry it now. They go, with every figure stated for them. */
  channels: string[];
  /** LRUs that receive it through this message and through no other. */
  lose: string[];
  /** Variables of LRUs that no longer handle the signal, or not from this source. They are kept and set aside. */
  mappings: SoftwareMapping[];
}

/** Takes a signal out of a message and out of the frames and analog channels of that message, and says what goes with it. */
export function takeOut(p: Project, messageId: string, signalId: string): TakeOut | undefined {
  const m = messageById(p, messageId);
  const s = signalById(p, signalId);
  if (!m || !s || !m.signalIds.includes(signalId)) return undefined;
  const frames: TakeOut['frames'] = [];
  const channels = p.realizations.filter((r) => r.messageId === messageId).flatMap((r) => (r.channels ?? []).filter((c) => c.signalId === signalId).map((c) => `${r.bus} (${c.id}${r.example ? ', example' : ''})`));
  const mine = (r: Realization) => r.messageId === messageId;
  const unwired = editTransmission(p, (r) => mine(r) && !!r.channels, (r) => ({ ...r, channels: r.channels!.filter((c) => c.signalId !== signalId) }));
  const unframed = editEncoding(unwired, mine, 'definition', (all, r) => all.map((f) => {
    const carried = frameSignals(p, r, f).signalIds;
    if (!carried.includes(signalId) && !layoutSignals(f.layout).includes(signalId)) return f;
    const touched = (f.layout?.fields ?? []).map((x) => ({ x, next: fieldWithout(x, s) })).filter(({ x, next }) => x !== next);
    const name = frameName(busByName(p, r.bus), f);
    frames.push({
      at: `${r.bus}${name ? `, ${name}` : ''} (${f.id}${r.example ? ', example' : ''})`, empty: carried.every((id) => id === signalId),
      fields: touched.filter((t) => !t.next).map((t) => t.x.name), shared: touched.filter((t) => t.next).map((t) => t.x.name),
    });
    return {
      ...f, ...(f.signalIds ? { signalIds: f.signalIds.filter((id) => id !== signalId) } : {}),
      ...(f.layout && touched.length ? { layout: { ...f.layout, fields: f.layout.fields.flatMap((x) => fieldWithout(x, s) ?? []) } } : {}),
    };
  }));
  const bare = editDefinition(unframed, m, (x) => ({ ...x, signalIds: x.signalIds.filter((id) => id !== signalId) }));
  const handle = new Set(softwareFor(bare, signalId).map((u) => u.device));
  const lost = new Set(softwareFor(p, signalId).map((u) => u.device).filter((d) => !handle.has(d)));
  const still = (device: string) => bare.messages.flatMap((x) => (x.signalIds.includes(signalId) ? [subscriptionOf(bare, x.id, device)] : []));
  // One for a source that no longer sends it is set aside as well, while the device may still have it from another.
  const ended = new Set(p.messages.flatMap((x) => (x.signalIds.includes(signalId) ? subscribersOf(p, x).flatMap((device) => { const id = subscriptionOf(p, x.id, device); return id !== undefined && !still(device).includes(id) ? [id] : []; }) : [])));
  const mappings = p.mappings.filter((x) => x.signalId === signalId && (lost.has(x.device) || (x.subscriptionId !== undefined && ended.has(x.subscriptionId))));
  const elsewhere = new Set(bare.messages.filter((x) => x.signalIds.includes(signalId)).flatMap((x) => subscribersOf(bare, x)));
  return {
    project: keepRemoved(p, bare), frames, channels, mappings,
    lose: subscribersOf(p, m).filter((d) => !elsewhere.has(d)),
  };
}
