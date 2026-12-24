import type { Frame, Layout } from '../../model/types';
import { responseTime, type BusBound, type PeriodicFrame } from '../busBound';
import { parseBitRate, parsePercent } from '../busEdit';
import { parseAddress } from '../frames';
import { arinc429 } from './arinc429';
import { can } from './can';
import { canFd } from './canFd';
import { discrete } from './discrete';
import { ethernet } from './ethernet';
import { flexray } from './flexray';
import { rs422 } from './rs422';
import {
  known, none, unassessed, type AddressRule, type Answer, type BusView, type CompleteEntry, type Defaults, type Drawing, type FrameId, type Load, type LoadText,
  type Packing, type PayloadRule, type PortRule, type ProtocolEntry, type Rules, type WireTime,
} from './types';

export * from './types';

/**
 * The protocols there are, and the questions the rest of the program may ask about one. Every question can be asked
 * of any protocol, including one with no entry or an entry with gaps: the answer is then `unassessed`, with a reason
 * to show. Nothing outside this folder should compare the name of a protocol.
 */

/** In the order they are offered. */
const COMPLETE: CompleteEntry[] = [can, canFd, arinc429, ethernet, rs422, flexray, discrete];
const entries = new Map<string, ProtocolEntry>(COMPLETE.map((e) => [e.name, e]));

/** Adds a protocol, or replaces one, and returns the way back. */
export function registerProtocol(e: ProtocolEntry): () => void {
  const was = entries.get(e.name);
  entries.set(e.name, e);
  return () => { if (was) entries.set(e.name, was); else entries.delete(e.name); };
}

export const protocolNames = (): string[] => [...entries.keys()];
/** Protocols a bus can be created with on Buses. */
export const busProtocols = (): string[] => [...entries.values()].filter((e) => e.defaults).map((e) => e.name);

/** One rule of a protocol. A key that is missing is unassessed; one set to undefined has nothing to say. */
function rule<K extends keyof Rules>(protocol: string, key: K, what: string): Answer<NonNullable<Rules[K]>> {
  const e = entries.get(protocol);
  if (!e) return unassessed(`${protocol} is not a protocol this version knows, so ${what} is not assessed.`);
  if (!(key in e)) return unassessed(`${protocol} does not say, so ${what} is not assessed.`);
  const value = (e as ProtocolEntry & Partial<Rules>)[key];
  return value === undefined ? none(`This does not apply to ${protocol}.`) : known(value as NonNullable<Rules[K]>);
}
const then = <T, U>(a: Answer<T>, next: (value: T) => Answer<U>): Answer<U> => (a.status === 'known' ? next(a.value) : a);

/** Why nothing that depends on the settings can be worked out. */
export function unreadableSettings(bus: BusView): string | undefined {
  const r = rule(bus.protocol, 'unreadable', 'whether the settings can be read');
  return r.status === 'known' ? r.value(bus) : undefined;
}
function readable<T>(bus: BusView, next: () => Answer<T>): Answer<T> {
  const why = unreadableSettings(bus);
  return why ? unassessed(why) : next();
}

// ---------------------------------------------------------------------------
// Buses and their settings

export const screenOf = (protocol: string): Answer<Rules['screen']> => rule(protocol, 'screen', 'where it is edited');
export const defaultsOf = (protocol: string): Answer<Defaults> => rule(protocol, 'defaults', 'what a new bus starts with');
export const singleTransmitter = (protocol: string): Answer<boolean> => rule(protocol, 'singleTransmitter', 'how many devices may transmit');

/** The name alone is always true, so this needs no other answer. */
export function kindText(bus: Pick<BusView, 'protocol' | 'settings' | 'bitRate'>): string {
  const r = rule(bus.protocol, 'kind', 'its description');
  return r.status === 'known' ? r.value(bus) : bus.protocol;
}

/** Why a setting's text is not usable, or undefined when it is, or is only kept as text. */
export function settingProblem(bus: BusView, label: string, text: string): string | undefined {
  if (label === 'Load limit') return parsePercent(text) === undefined ? 'Enter a percentage from 1 to 100.' : undefined;
  const d = defaultsOf(bus.protocol);
  return d.status === 'known' ? d.value.settings.find((s) => s.label === label)?.problem?.(text) : undefined;
}

/** A bus with one setting changed. The text is kept as typed; the speed and load limit follow it only when it can be read. */
export function withSetting<B extends BusView & { kind: string }>(bus: B, label: string, text: string): B {
  const settings = bus.settings.map(([l, v]): [string, string] => [l, l === label ? text : v]);
  const next = { ...bus, settings };
  const d = defaultsOf(bus.protocol);
  if (d.status === 'known' && label === d.value.rateLabel) next.bitRate = parseBitRate(text) ?? next.bitRate;
  if (label === 'Load limit') next.loadLimitPct = parsePercent(text) ?? next.loadLimitPct;
  return { ...next, kind: kindText(next) };
}

// ---------------------------------------------------------------------------
// Addresses

export const addressRule = (protocol: string): Answer<AddressRule> => rule(protocol, 'address', 'the ID of a frame');

/** The ID of a frame as stored. A protocol with no rule still shows what is there. */
export function frameId(bus: BusView, f: Frame): FrameId {
  const r = addressRule(bus.protocol);
  return r.status === 'known' ? r.value.of(f) : { text: f.address?.trim() || undefined, name: f.label };
}

/** Known, with the problem or undefined for none. */
export const addressProblem = (bus: BusView, text: string | undefined): Answer<string | undefined> =>
  then(addressRule(bus.protocol), (r) => known(text?.trim() ? r.problem(bus, text) : `No ${r.noun} has been chosen.`));

export const addressesClash = (bus: BusView, a: string, b: string): Answer<boolean> => then(addressRule(bus.protocol), (r) => known(r.clash(a, b)));

// ---------------------------------------------------------------------------
// Payload

export const payloadRule = (protocol: string): Answer<PayloadRule> => rule(protocol, 'payload', 'the payload of a frame');
export const payloadLimit = (bus: BusView): Answer<{ bytes: number; why: string }> => then(payloadRule(bus.protocol), (r) => readable(bus, () => r.limit(bus)));

/** Known, with the problem or undefined for none. A size that is not set is not a problem here. */
export function payloadProblem(bus: BusView, payloadBytes: number | undefined): Answer<string | undefined> {
  return then(payloadRule(bus.protocol), (r) => {
    const bytes = payloadBytes ?? r.fixed?.bytes;
    if (bytes === undefined) return known(undefined);
    if (!Number.isInteger(bytes) || bytes < 0) return known(`Payload is ${bytes} bytes. It must be a whole number, zero or more.`);
    if (r.fixed) return known(bytes === r.fixed.bytes ? undefined : `Payload is ${bytes} bytes, but ${r.fixed.what} is always ${r.fixed.bytes}.`);
    const limit = payloadLimit(bus);
    if (limit.status === 'unassessed') return limit;
    if (limit.status === 'known' && bytes > limit.value.bytes) return known(`Payload is ${bytes} bytes, but ${limit.value.why} carries at most ${limit.value.bytes}.`);
    return known(r.sizes && r.sizes.next(bytes) !== bytes ? `Payload is ${bytes} bytes, which is not ${r.sizes.what}.` : undefined);
  });
}

// ---------------------------------------------------------------------------
// Load and delay

export const wireTime = (bus: BusView, f: Frame): Answer<WireTime> => then(rule(bus.protocol, 'wire', 'the length of a frame'), (r) => readable(bus, () => r(bus, f)));

/** Share of the bus these frames use. One frame that cannot be sized leaves the whole figure open. */
export function loadOf(bus: BusView, frames: Frame[]): Answer<Load> {
  return then(rule(bus.protocol, 'wire', 'load'), () => readable(bus, () => {
    if (!bus.bitRate) return unassessed(`${bus.name} has no bit rate.`);
    const own = entries.get(bus.protocol)?.load;
    if (own) return own(bus, frames);
    const sum: Load = { pct: 0, bitsPerSecond: 0, framesPerSecond: 0 };
    let busyMs = 0;
    for (const f of frames) {
      const t = wireTime(bus, f);
      if (t.status !== 'known') return t;
      if (t.value.ms === undefined) return unassessed(`${bus.name} has no bit rate.`);
      const rate = Math.max(0, f.rateHz);
      busyMs += t.value.ms * rate;
      sum.bitsPerSecond += t.value.bits * rate;
      sum.framesPerSecond += rate;
    }
    return known({ ...sum, pct: busyMs / 10 });
  }));
}
export const loadText = (protocol: string): Answer<LoadText> => rule(protocol, 'loadText', 'load');

/** What the load and delay figures take for granted. */
export const assumption = (bus: BusView): Answer<string> => then(rule(bus.protocol, 'assumption', 'what its figures assume'), (r) => readable(bus, () => r(bus)));

/** The longest each frame can take from being queued to being received, by frame ID. `unknown` is this result's word for unassessed. */
export function delayBounds(bus: BusView, frames: Frame[]): Map<string, BusBound> {
  const all = (b: BusBound) => new Map(frames.map((f) => [f.id, b]));
  const unknown = (reason: string) => all({ status: 'unknown', reason });
  const delay = rule(bus.protocol, 'delay', 'delay');
  if (delay.status !== 'known') return unknown(delay.reason);
  if (!bus.bitRate) return unknown('The bus has no bit rate.');
  if (frames.some((f) => !(f.rateHz > 0))) return unknown('A frame on this bus has no valid rate.');
  const why = unreadableSettings(bus);
  if (why) return unknown(why);
  if (delay.value.kind === 'schedule') return delay.value.bounds(bus, frames);

  const sendMs = new Map<string, number>();
  for (const f of frames) {
    const t = wireTime(bus, f);
    if (t.status !== 'known' || t.value.ms === undefined) return unknown(t.status === 'known' ? 'The bus has no bit rate.' : t.reason);
    sendMs.set(f.id, t.value.ms);
  }
  const load = frames.reduce((sum, f) => sum + (sendMs.get(f.id)! * f.rateHz) / 1000, 0);
  if (load >= 1) return all({ status: 'overload', reason: `The bus is asked to carry ${(load * 100).toFixed(0)}% of its capacity.` });
  const idOf = (f: Frame) => frameId(bus, f).text;
  if (delay.value.kind === 'priority') {
    // An ID the settings do not allow puts the length of the frame in doubt.
    for (const id of frames.map(idOf)) {
      const bad = id && parseAddress(id) !== undefined ? addressProblem(bus, id) : undefined;
      if (bad?.status === 'known' && bad.value) return unknown(`The frame lengths on ${bus.name} are not certain. ${bad.value}`);
    }
  }
  if (frames.length === 1) return all({ status: 'bounded', ms: sendMs.get(frames[0].id)! + (frames[0].jitterMs ?? 0) });
  if (delay.value.kind === 'unknown') return unknown(delay.value.reason(bus));

  const priority = (f: Frame) => f.priority ?? parseAddress(idOf(f));
  const missing = frames.filter((f) => priority(f) === undefined);
  if (missing.length) return unknown(`${missing.length} of ${frames.length} frames on ${bus.name} have no frame ID, so their priority is unknown.`);
  if (new Set(frames.map(priority)).size < frames.length) return unknown(`Two frames on ${bus.name} have the same priority.`);
  const set = frames.map((f): PeriodicFrame => ({ id: f.id, priority: priority(f)!, sendMs: sendMs.get(f.id)!, periodMs: 1000 / f.rateHz, jitterMs: f.jitterMs }));
  // Arbitration runs at the bit rate, also where the data goes faster.
  return new Map(frames.map((f) => [f.id, responseTime(set, f.id, 1000 / bus.bitRate!)]));
}

// ---------------------------------------------------------------------------
// Auto-assign, drawing and ports

export const packing = (bus: BusView): Answer<Packing> => then(rule(bus.protocol, 'packing', 'how signals are packed'), (r) => readable(bus, () => r(bus)));

const drawing = (protocol: string): Answer<Drawing> => rule(protocol, 'drawing', 'a frame layout');
export const emptyLayout = (bus: BusView, payloadBytes: number, address?: string): Answer<Layout> => then(drawing(bus.protocol), (d) => known(d.layout(payloadBytes, address)));

/** How positions in a layout are counted. Read from the layout itself unless the protocol has its own way. */
export function conventionText(protocol: string, l: Layout): string {
  const d = drawing(protocol);
  if (d.status === 'known' && d.value.convention) return d.value.convention(l);
  return l.unit === 'byte' ? `Bytes counted from ${l.origin}. Byte order: Unknown` : `Intel byte order, bit ${l.origin} is the lowest bit of byte 0`;
}

export const portRule = (protocol: string): Answer<PortRule> => rule(protocol, 'ports', 'which ports fit');

/** Whether a port can be wired to a bus of this protocol. The same protocol always fits. */
export const portFits = (busProtocol: string, port: { protocol: string; variant?: string }): Answer<boolean> =>
  (port.protocol === busProtocol && entries.has(busProtocol) ? known(true) : then(portRule(busProtocol), (r) => known(r.accepts?.(port.protocol, port.variant) ?? false)));
