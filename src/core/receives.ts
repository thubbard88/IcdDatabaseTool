import type { Message, Project, Realization } from './model/types';
import { pathsByMessage } from './bindings/paths';
import { pathsBetween } from './connections';
import { editRecords } from './editRecords';
import { differsFrom, wireAt, type Wire } from './expected/shown';
import { verdictIn } from './expected/source';
import { availability, type Reason } from './eligibility';
import { frameAddress, frameName, frameWord } from './frames';
import { subscriptionProblems, subscribe } from './instances/subscriptions';
import type { InstanceDesign, InterfaceInput } from './instances/types';
import { inputIsTaken } from './instances/values';
import { lostPathsTo } from './lostPaths';
import { busByName, deviceById, devicesWith, messageById, realizationsOf, roleOf, signalById } from './lookup';
import { isAttached } from './routing';
import type { Target } from '../webview/lib/router';
import { messageText } from './sources';

/**
 * What one installed LRU receives and could receive, a row for each message on each physical path (issue 307). Worked
 * out, never stored. Whether a row can be chosen, and why not, is asked of lib/eligibility.ts and of the edit itself.
 */
export interface ReceiveRow {
  /** Message.id and Realization.id. */
  key: string;
  message: Message;
  /** "ADC-1.AirData_Status" */
  name: string;
  /** Device.id of each sender. */
  from: string[];
  realization?: Realization;
  bus?: string;
  /** Port.name of the receiver on this path. Empty where nothing brings it. */
  ports: string[];
  /** Senders that do not reach the receiver over this path, though others do. */
  silent: string[];
  subscribed: boolean;
  /** What is sent beside what the input expects, where the two are not one record. */
  wire?: Wire;
  /** Why it is not available on this path. Empty: it is. */
  reasons: Reason[];
  /** The receiver has no port on this bus and gets the message by another path, so nothing is wrong. */
  unused?: true;
  /** What a search looks through, in lower case. */
  words: string;
}

/**
 * The buses that bring a message nowhere near a receiver which gets it by another path, and was never to get it there:
 * it has no port on them, and no record says that it was to (lib/lostPaths.ts). Nothing is wrong there.
 */
export function unusedBuses(p: Project, device: string, messageId: string): string[] {
  const d = deviceById(p, device);
  const sent = realizationsOf(p, messageId);
  const off = sent.filter((r) => availability(p, device, messageId, r.id).reasons.length);
  if (!d || off.length === sent.length) return [];
  const lost = new Set(lostPathsTo(p, messageId, device).map((x) => x.realization.bus));
  return off.map((r) => r.bus).filter((bus) => !isAttached(d, bus) && !lost.has(bus));
}

export function receiveRows(p: Project, device: string): ReceiveRow[] {
  const d = deviceById(p, device);
  if (!d) return [];
  return p.messages.flatMap((message): ReceiveRow[] => {
    const role = roleOf(p, message.id, device);
    const sources = devicesWith(p, message.id, 'P').filter((x) => x !== d);
    const subscribed = role === 'S';
    if (role === 'P' || (!sources.length && !subscribed)) return [];
    const from = sources.map((x) => x.id);
    const name = messageText(p, message);
    const words = [name, ...from, ...message.signalIds.map((id) => signalById(p, id)?.name ?? id)].join(' ').toLowerCase();
    const row = { message, name, from, subscribed };
    const sent = realizationsOf(p, message.id);
    if (!sent.length) return [{ ...row, key: `${message.id} `, ports: [], silent: [], reasons: availability(p, device, message.id).reasons, words }];
    const paths = pathsBetween(p, message.id, sources, d);
    const each = sent.map((r): ReceiveRow => {
      const path = paths.find((x) => x.realization === r);
      const wire = wireAt(p, device, message.id, undefined, r.id);
      return {
        ...row, ...(wire ? { wire } : {}), key: `${message.id} ${r.id}`, realization: r, bus: r.bus,
        ports: path ? [...new Set(path.to.map((e) => e.name))] : [],
        silent: path ? from.filter((x) => !path.from.some((e) => e.device === x)) : [],
        reasons: availability(p, device, message.id, r.id).reasons,
        words: `${words} ${r.bus.toLowerCase()}`,
      };
    });
    const unused = unusedBuses(p, device, message.id);
    return each.map((x) => (unused.includes(x.bus!) ? { ...x, unused: true as const } : x));
  });
}

/** The address of this row on End to end: the first signal of the message, along this path where there is one. */
export function pathTarget(p: Project, device: string, row: ReceiveRow): Target {
  const signal = row.message.signalIds[0];
  const path = row.realization && pathsByMessage(p, device, signal, row.message.id).find((x) => x.transmission === row.realization!.id);
  return { signal, message: row.message.id, receiver: device, frame: path?.frameId, port: path?.portName };
}

/** "frame 0x18F" or "5 words", and how often it is sent. */
export function frameText(p: Project, r: Realization): { frames: string; rate: string } {
  const bus = busByName(p, r.bus);
  const word = frameWord(bus);
  const [first] = r.frames;
  const address = first && frameAddress(bus, first)?.trim();
  const frames = r.frames.length > 1 ? `${r.frames.length} ${word}s` : first ? frameName(bus, first) || (address ? `${word} ${address}` : `${word} not defined`) : '';
  const rates = [...new Set(r.frames.map((f) => f.rateHz).filter((x) => x > 0))];
  return { frames, rate: rates.length ? `sent at ${rates.join(', ')} Hz` : '' };
}

/** The messages that are listed for one need: those of any revision of a definition that it accepts, those that carry its signals (`near`), and those it reads. */
export function scopeOf(d: InstanceDesign, device: string, input: InterfaceInput, near: (messageId: string) => boolean = () => false): Set<string> {
  const owner = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, x.id] as const)));
  const wanted = new Set(input.accepts.map((id) => owner.get(id) ?? id));
  const read = d.subscriptions.filter((s) => s.device === device && s.input === input.id).map((s) => s.messageId);
  return new Set([...d.messages.filter((m) => wanted.has(owner.get(m.definition) ?? m.definition) || near(m.id)).map((m) => m.id), ...read]);
}

const sentence = (t: string) => t[0].toUpperCase() + t.slice(1);
/** A row as one need sees it. `held` says why it cannot be chosen for this need although nothing is wrong with the message. */
export interface ForNeed { row: ReceiveRow; held?: string }

/**
 * The rows of one need. For a message that is not subscribed, the subscription is tried with the edit that would make it,
 * and each path is then asked about again: the input can take it at other ports than the LRU as a whole.
 */
export function forNeed(p: Project, d: InstanceDesign, device: string, input: InterfaceInput, rows: ReceiveRow[]): ForNeed[] {
  const uid = deviceById(p, device)?.uid ?? device;
  const reader = deviceById(p, device);
  const scope = scopeOf(d, uid, input, (id) => !!reader && verdictIn(p, input, reader, id).paths.length > 0);
  const taken = inputIsTaken(d.subscriptions.filter((s) => s.device === uid && s.input === input.id));
  const tried = new Map<string, Project>();
  const seen = rows.filter((row) => scope.has(row.message.id)).map((row): ForNeed => {
    if (row.subscribed) return { row };
    if (taken) return { row, held: `${input.name} has a source already. Change it above.` };
    const x = { messageId: row.message.id, device: uid, input: input.id };
    const [problem] = subscriptionProblems(d, x);
    const m = messageById(p, row.message.id)!;
    const wire = wireAt(p, device, m.id, input.id, row.realization?.id);
    const others = row.reasons.filter((r) => r.kind !== 'revision');
    if (problem && wire && !wire.accepted) return { row: { ...row, wire, reasons: [...others, { kind: 'revision' as const, text: sentence(differsFrom(wire)), at: wire.expected, wire }] } };
    if (problem) return { row: { ...row, reasons: [...row.reasons, { kind: 'revision' as const, text: problem, at: { screen: 'messages' as const, param: m.id } }] } };
    let after = tried.get(m.id);
    if (!after) tried.set(m.id, (after = editRecords(p, (y) => subscribe(y, x)).project));
    return { row: { ...row, ...(wire ? { wire } : {}), reasons: availability(after, device, m.id, row.realization?.id).reasons } };
  });
  // Another path that works for the LRU need not work for this need. With none left, each path says why.
  const works = new Set(seen.filter((x) => !x.row.reasons.length).map((x) => x.row.message.id));
  return seen.map((x) => (x.row.unused && !works.has(x.row.message.id) ? { ...x, row: { ...x.row, unused: undefined } } : x));
}
