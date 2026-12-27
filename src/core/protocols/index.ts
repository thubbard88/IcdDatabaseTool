import type { Bus, BusType, Frame, Layout } from '../model/types';
import { bitRateFaults, invalidInput } from '../inputFaults';
import { analog } from './analog';
import { arinc429 } from './arinc429';
import { can } from './can';
import { canFd } from './canFd';
import { entryOf, isNotSet } from './custom';
import { discrete } from './discrete';
import { ethernet } from './ethernet';
import { flexray } from './flexray';
import { parsePercent } from './read';
import { rs422 } from './rs422';
import {
  known, none, unassessed, type AddressRule, type Answer, type BusView, type CompleteEntry, type Defaults, type DelayRule, type Drawing, type FrameId, type FrameView, type Load,
  type LoadText, type PackingRule, type PayloadRule, type PortRule, type ProtocolEntry, type Rules, type ScheduleRule, type SettingHelp, type WirePart,
} from './types';

export * from './types';

/**
 * The protocols there are, and the questions the rest of the program may ask about one. Every question can be asked
 * of any protocol, including one with no entry or an entry with gaps: the answer is then `unassessed`, with a reason
 * to show. Nothing outside this folder should compare the name of a protocol.
 *
 * A project can define bus types of its own, which are protocols like the others for as long as that project is the
 * one being worked on. `setBusTypes` says which project that is; `withBusTypes` changes it while another version of the
 * design is looked at, such as the committed one, in which a type of the same name can say something else.
 */

/** In the order they are offered. */
const COMPLETE: CompleteEntry[] = [can, canFd, arinc429, ethernet, rs422, flexray, discrete, analog];
const entries = new Map<string, ProtocolEntry>(COMPLETE.map((e) => [e.name, e]));

/** Adds a protocol, or replaces one, and returns the way back. */
export function registerProtocol(e: ProtocolEntry): () => void {
  const was = entries.get(e.name);
  entries.set(e.name, e);
  return () => { if (was) entries.set(e.name, was); else entries.delete(e.name); };
}

type Own = ReadonlyMap<string, ProtocolEntry>;
const NONE: Own = new Map();
const made = new WeakMap<BusType[], Own>();
function entriesOf(types: BusType[] | undefined): Own {
  if (!types?.length) return NONE;
  let own = made.get(types);
  if (!own) made.set(types, (own = new Map(types.map((t) => [t.name, entryOf(t, (name) => entries.get(name))]))));
  return own;
}

/** The types of the project being worked on. */
let own: Own = NONE;
export function setBusTypes(types: BusType[] | undefined): void { own = entriesOf(types); }
/** Stands for the types in use now. The same object for the same types, so that a result that rests on them can be kept by it. */
export const busTypesInUse = (): object => own;
/** Does some work with the bus types of one version of a design. */
export function withBusTypes<T>(types: BusType[] | undefined, work: () => T): T {
  const [was, wasSaid] = [own, said];
  own = entriesOf(types);
  if (!said || own !== was) said = new Map();
  try { return work(); } finally { [own, said] = [was, wasSaid]; }
}

/**
 * What was already answered about a bus. A run of the checks asks the same of each of a few buses for every frame on it. Only for
 * as long as one piece of work lasts, with one set of bus types: nothing changes a bus meanwhile, and nothing is kept after it.
 */
let said: Map<(bus: BusView) => unknown, Map<BusView, unknown>> | undefined;
function onceForBus<T>(ask: (bus: BusView) => T): (bus: BusView) => T {
  return (bus) => {
    if (!said) return ask(bus);
    let known = said.get(ask) as Map<BusView, T> | undefined;
    if (!known) said.set(ask, known = new Map());
    if (known.has(bus)) return known.get(bus)!;
    const answer = ask(bus);
    known.set(bus, answer);
    return answer;
  };
}

/** What a project says about a name goes before what a later version may know under it. */
const entryFor = (protocol: string) => own.get(protocol) ?? entries.get(protocol);
const all = () => [...[...entries.values()].filter((e) => !own.has(e.name)), ...own.values()];

export const protocolNames = (): string[] => all().map((e) => e.name);
/** Those this version has itself, whatever the project defines. */
export const builtInProtocols = (): string[] => [...entries.keys()];
/** Whether there is anything to say about buses with this protocol. */
export const isKnownProtocol = (protocol: string): boolean => !!entryFor(protocol);
/** Protocols a bus can be created with on Buses. */
export const busProtocols = (): string[] => all().filter((e) => e.defaults).map((e) => e.name);

/** What each rule tells, for the reason shown when an entry does not have it. */
const TELLS: Record<keyof Rules, string> = {
  screen: 'where its buses are edited', carries: 'what it carries', defaults: 'what a new bus starts with', kind: 'how a bus is described', conflict: 'which settings contradict each other',
  address: 'how frames are addressed', payload: 'how much a frame carries', framing: 'framing', wire: 'how long a frame takes', load: 'how load is counted', loadText: 'how load is described', delay: 'in which order frames are sent',
  assumption: 'what its figures assume', singleTransmitter: 'how many LRUs may transmit', packing: 'how signals are packed', drawing: 'how a frame is drawn', schedule: 'how its frames are listed', ports: 'which ports fit',
};

/** One rule of a protocol. A key that is missing is unassessed; one set to undefined has nothing to say. */
function rule<K extends keyof Rules>(protocol: string, key: K): Answer<NonNullable<Rules[K]>> {
  const e = entryFor(protocol);
  if (!e) return unassessed(`${protocol} is an unknown bus type.`);
  if (!(key in e)) return unassessed(e.because?.(key) ?? `This version does not know ${TELLS[key]} on ${protocol}.`);
  const value = (e as Partial<Rules>)[key];
  return value === undefined ? none(`This does not apply to ${protocol}.`) : known(value as NonNullable<Rules[K]>);
}
const then = <T, U>(a: Answer<T>, next: (value: T) => Answer<U>): Answer<U> => (a.status === 'known' ? next(a.value) : a);
/** The value of an answer, or undefined when there is none or nobody knows. Only where the two need not be told apart. */
export const valueOf = <T>(a: Answer<T>): T | undefined => (a.status === 'known' ? a.value : undefined);

// ---------------------------------------------------------------------------
// Buses and their settings

export const screenOf = (protocol: string): Rules['screen'] => valueOf(rule(protocol, 'screen')) ?? 'buses';
export const defaultsOf = (protocol: string): Answer<Defaults> => rule(protocol, 'defaults');
export const singleTransmitter = (protocol: string): boolean => valueOf(rule(protocol, 'singleTransmitter')) ?? false;

/** Taken to be frames when nobody has said, so that what it carries is reported as not assessed and not left out. */
const carried = (protocol: string) => valueOf(rule(protocol, 'carries')) ?? 'frames';
export const carriesFrames = (bus: Pick<Bus, 'protocol'>) => carried(bus.protocol) === 'frames';
export const carriesChannels = (bus: Pick<Bus, 'protocol'>) => carried(bus.protocol) === 'channels';
export const carriesLevels = (bus: Pick<Bus, 'protocol'>) => carried(bus.protocol) === 'levels';

/** The name alone is always true, so this needs no other answer. */
export const kindText = (bus: Pick<BusView, 'protocol' | 'settings' | 'bitRate'>): string => valueOf(rule(bus.protocol, 'kind'))?.(bus) ?? bus.protocol;

const settingsOf = (protocol: string) => valueOf(defaultsOf(protocol))?.settings ?? [];

/** What a setting means and changes. Undefined for one that came with the data and that the protocol does not define. */
export const settingHelp = (protocol: string, label: string): SettingHelp | undefined =>
  [...settingsOf(protocol), ...(valueOf(defaultsOf(protocol))?.alsoKept ?? [])].find((s) => s.label === label)?.help;

/** Why a setting's text is not usable, or undefined when it is, or is only kept as text. */
export function settingProblem(bus: BusView, label: string, text: string): string | undefined {
  if (label === 'Load limit') return !(text.trim() && isNotSet(text)) && parsePercent(text) === undefined ? 'Enter a percentage from 1 to 100.' : undefined;
  const s = settingsOf(bus.protocol).find((x) => x.label === label);
  if (s?.reader && s.reader.read(text) === undefined) return s.reader.hint;
  return text === bus.settings.find(([l]) => l === label)?.[1] ? s?.stored?.(bus) : undefined;
}

/**
 * A bus with one setting changed. The text is always kept as typed. A speed or load limit that cannot be read is no
 * longer known, so nothing goes on using the last one that could.
 */
export function withSetting<B extends BusView & { kind: string }>(bus: B, label: string, text: string): B {
  const next = { ...bus, settings: bus.settings.map(([l, v]): [string, string] => [l, l === label ? text : v]) };
  if (label === valueOf(defaultsOf(bus.protocol))?.rateLabel) {
    next.bitRate = settingsOf(bus.protocol).find((s) => s.label === label)?.reader?.read(text) as number | undefined;
  }
  if (label === 'Load limit') next.loadLimitPct = parsePercent(text);
  // The line somebody wrote for a type nobody knows says more than its name.
  return isKnownProtocol(bus.protocol) ? { ...next, kind: kindText(next) } : next;
}

/** "A", "A and B", "A, B and C". */
const joined = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** Settings the calculations need and cannot read. */
const unread = (bus: BusView): [label: string, text: string][] =>
  bus.settings.filter(([label, text]) => { const r = settingsOf(bus.protocol).find((s) => s.label === label)?.reader; return r && r.read(text) === undefined; });
/** Settings the calculations need that are not there. The speed is stored as a number too, so it is not one of them. */
function absent(bus: BusView): string[] {
  const rate = valueOf(defaultsOf(bus.protocol))?.rateLabel;
  return settingsOf(bus.protocol).filter((s) => s.reader && s.reader.usual === undefined && s.label !== rate && !bus.settings.some(([l]) => l === s.label)).map((s) => s.label);
}

function settingsFault(bus: BusView): string | undefined {
  const cannot = unread(bus);
  const blank = [...cannot.filter(([, text]) => /^\s*not set\s*$/i.test(text)).map(([l]) => l), ...absent(bus)];
  const garbled = cannot.map(([l]) => l).filter((l) => !blank.includes(l));
  if (garbled.length) return `${joined(garbled)} of ${bus.name} cannot be read`;
  return blank.length ? `${joined(blank)} of ${bus.name} ${blank.length === 1 ? 'is' : 'are'} not set` : undefined;
}

/** Why load and timing cannot be worked out for a bus, or undefined when they can. Reads on as "..., so its load is not judged". */
export const notAssessed = onceForBus((bus): string | undefined => {
  if (!carriesFrames(bus)) return `${bus.name} carries no frames`;
  const wire = rule(bus.protocol, 'wire');
  if (wire.status === 'unassessed') return wire.reason.replace(/\.$/, '');
  const [bad] = bus.bitRate ? bitRateFaults(bus) : [];
  return settingsFault(bus) ?? (bad && invalidInput(bad)) ?? (bus.bitRate ? valueOf(rule(bus.protocol, 'conflict'))?.(bus) : `${bus.name} has no bit rate`);
});
const assessed = <T>(bus: BusView, next: () => Answer<T>): Answer<T> => { const why = notAssessed(bus); return why ? unassessed(`${why}.`) : next(); };

// ---------------------------------------------------------------------------
// Addresses

const plainAddress = { noun: 'frame ID', title: 'Frame ID', placeholder: '' };
/** The words for the ID of a frame. A protocol that says nothing about IDs gets the usual ones. */
export const addressWords = (bus: Pick<Bus, 'protocol'> | undefined): Pick<AddressRule, 'noun' | 'title' | 'placeholder' | 'isName'> =>
  (bus && valueOf(rule(bus.protocol, 'address'))) ?? plainAddress;

/** The ID of a frame as stored. A protocol with no rule still shows what is there. */
export function frameId(bus: Pick<Bus, 'protocol'> | undefined, f: Frame): FrameId {
  const r = bus && valueOf(rule(bus.protocol, 'address'));
  return r ? r.of(f) : { text: f.address?.trim() || undefined, name: f.label };
}

/** What a frame changes when it is given an ID, or with empty text loses it. */
export const addressChange = (bus: Pick<Bus, 'protocol'> | undefined, f: Frame, text: string): Partial<Frame> =>
  (bus && valueOf(rule(bus.protocol, 'address'))?.change?.(f, text)) ?? { address: text.trim() || undefined };

/** Known, with the problem or undefined for none. */
export const addressProblem = (bus: BusView, text: string | undefined): Answer<string | undefined> =>
  then(rule(bus.protocol, 'address'), (r) => known(text?.trim() ? r.problem(bus, text) : `No ${r.noun} has been chosen.`));

export const addressesClash = (bus: Pick<Bus, 'protocol'>, a: string, b: string): boolean => valueOf(rule(bus.protocol, 'address'))?.clash(a, b) ?? a.trim() === b.trim();
/** An address in the one form its protocol has for it, so that two that collide read the same. */
export const addressNormal = (bus: Pick<Bus, 'protocol'>, text: string): string => valueOf(rule(bus.protocol, 'address'))?.normal?.(text) ?? text.trim();
/** The integer a generated header declares for an address. */
export const addressCode = (bus: Pick<Bus, 'protocol'> | undefined, text: string): string => (bus && valueOf(rule(bus.protocol, 'address'))?.code?.(text)) ?? text;

// ---------------------------------------------------------------------------
// Payload

export const payloadRule = (protocol: string): Answer<PayloadRule> => rule(protocol, 'payload');
/** Whether the framing of a link is part of what describes its messages. */
export const hasFraming = (protocol: string): boolean => valueOf(rule(protocol, 'framing')) === true;

/** Settings of this bus that its payload limit rests on and that cannot be read. */
export function limitUnread(bus: BusView): string[] {
  const rests = valueOf(payloadRule(bus.protocol))?.rests ?? [];
  return [...unread(bus).map(([l]) => l), ...absent(bus)].filter((l) => rests.includes(l));
}

/** The largest payload of one frame. This is the only place it comes from. */
export const payloadLimit = onceForBus((bus): Answer<{ bytes: number; why: string }> => then(payloadRule(bus.protocol), (r) => {
  const open = limitUnread(bus);
  return open.length ? unassessed(`${joined(open)} of ${bus.name} cannot be read.`) : r.limit(bus);
}));

/** What is wrong with a payload size. One that is not set, or that nothing is known to limit, is not a problem here. */
export function payloadProblem(bus: BusView, payloadBytes: number | undefined): string | undefined {
  const r = valueOf(payloadRule(bus.protocol));
  const bytes = payloadBytes ?? r?.fixed?.bytes;
  if (bytes === undefined) return undefined;
  if (!Number.isInteger(bytes) || bytes < 0) return `Payload is ${bytes} bytes. It must be a whole number, zero or more.`;
  if (r?.fixed) return bytes === r.fixed.bytes ? undefined : `Payload is ${bytes} bytes, but ${r.fixed.what} is always ${r.fixed.bytes}.`;
  const limit = valueOf(payloadLimit(bus));
  if (limit && bytes > limit.bytes) return `Payload is ${bytes} bytes, but ${limit.why} carries at most ${limit.bytes}.`;
  return r?.sizes && r.sizes.next(bytes) !== bytes ? `Payload is ${bytes} bytes, which is not ${r.sizes.what}.` : undefined;
}

// ---------------------------------------------------------------------------
// Load and delay

/** Bits of one frame by the rate they are sent at. It needs only the settings the length itself rests on. */
export const wireParts = (bus: BusView, f: FrameView): Answer<WirePart[]> => then(rule(bus.protocol, 'wire'), (r) => r(bus, f));

const bitsOf = (parts: WirePart[]) => parts.reduce((n, p) => n + p.bits, 0);
/** Seconds for bits at one or more rates, added up rate by rate so that a figure at one rate is a single division. */
function secondsOf(parts: { bits: number; bitRate?: number }[]): number {
  const byRate = new Map<number, number>();
  for (const p of parts) byRate.set(p.bitRate ?? NaN, (byRate.get(p.bitRate ?? NaN) ?? 0) + p.bits);
  return [...byRate].reduce((sum, [rate, bits]) => sum + bits / rate, 0);
}

/** All bits of a frame, whatever their rate. NaN when a setting it rests on cannot be read, and 0 where there are no frames. */
export function wireBits(bus: BusView, f: FrameView): number {
  const a = wireParts(bus, f);
  return a.status === 'known' ? bitsOf(a.value) : a.status === 'none' ? 0 : NaN;
}
/** Time these frames take, each sent once. NaN when one of them has no known length or rate. */
export const sendMs = (bus: BusView, frames: FrameView[]): number =>
  secondsOf(frames.flatMap((f) => valueOf(wireParts(bus, f)) ?? [{ bits: NaN }])) * 1000;

/** Share of the bus these frames use. One frame that cannot be sized leaves the whole figure open. */
export const loadOf = (bus: BusView, frames: Frame[]): Answer<Load> => then(rule(bus.protocol, 'wire'), () => assessed(bus, () => {
  const own = valueOf(rule(bus.protocol, 'load'));
  if (own) return known(own(bus, frames));
  const parts: WirePart[] = [];
  let framesPerSecond = 0;
  for (const f of frames) {
    const a = wireParts(bus, f);
    if (a.status !== 'known') return a;
    parts.push(...a.value.map((p) => ({ ...p, bits: p.bits * f.rateHz })));
    framesPerSecond += f.rateHz;
  }
  return known({ pct: secondsOf(parts) * 100, bitsPerSecond: bitsOf(parts), framesPerSecond });
}));
/** How the frames of a bus are listed one by one, where its protocol does so. */
export const scheduleRule = (protocol: string): Answer<ScheduleRule> => rule(protocol, 'schedule');
export const loadText = (protocol: string): LoadText | undefined => valueOf(rule(protocol, 'loadText'));

/** What the load and delay figures take for granted. */
export const assumption = (bus: BusView): Answer<string> => then(rule(bus.protocol, 'assumption'), (r) => assessed(bus, () => known(r(bus))));

export const delayRule = (protocol: string): Answer<DelayRule> => rule(protocol, 'delay');

// ---------------------------------------------------------------------------
// Auto-assign, drawing and ports

export interface Packing extends Omit<PackingRule, 'capacityBits'> {
  /** Bits for signals in one frame. */
  capacityBits: number;
  /** Payload to send for this many bytes of fields. Undefined when no frame holds them. */
  payloadFor: (bytes: number) => number | undefined;
}
/** How auto-assign fills a frame: up to the payload limit, in a size that can be sent. */
export const packing = (bus: BusView): Answer<Packing> => then(rule(bus.protocol, 'packing'), (r) => {
  const limit = payloadLimit(bus);
  // One datagram takes everything, so it can be proposed before anybody knows whether it fits.
  if (limit.status !== 'known' && r.capacityBits === undefined && r.style !== 'bytes') return unassessed(limit.reason);
  const capacityBits = r.capacityBits ?? (valueOf(limit)?.bytes ?? Infinity) * 8;
  const most = valueOf(limit)?.bytes ?? capacityBits / 8;
  const size = valueOf(payloadRule(bus.protocol));
  const next = (n: number) => size?.fixed?.bytes ?? (size?.sizes ? size.sizes.next(n) : n);
  return known({ ...r, capacityBits, payloadFor: (bytes: number) => { const n = next(Math.max(1, bytes)); return n !== undefined && n <= most && bytes <= n ? n : undefined; } });
});
export const packingStyle = (bus: Pick<Bus, 'protocol'> | undefined) => bus && valueOf(rule(bus.protocol, 'packing'))?.style;

const drawing = (bus: Pick<Bus, 'protocol'>): Answer<Drawing> => rule(bus.protocol, 'drawing');
export const emptyLayout = (bus: BusView, payloadBytes: number, more?: { address?: string; numeric?: boolean }): Answer<Layout> => then(drawing(bus), (d) => known(d.layout(payloadBytes, more)));
/** Whether it is still to be said which byte order the bus uses. */
export const orderOpen = (bus: Pick<Bus, 'protocol'>): boolean => { const d = valueOf(drawing(bus)); return !d || !!d.orderOpen; };
/** Whether the bus sends whole words, so that no value has a byte order of its own. */
export const wholeWords = (bus: Pick<Bus, 'protocol'> | undefined): boolean => !!bus && !!valueOf(drawing(bus))?.wholeWords;
/** The protocol's own way of counting positions, where it has one. */
export const ownConvention = (bus: Pick<Bus, 'protocol'> | undefined, l: Layout): string | undefined => (bus && valueOf(drawing(bus))?.convention?.(l));

export const portRule = (protocol: string): Answer<PortRule> => rule(protocol, 'ports');

/** Whether a port can be wired to a bus of this protocol. The same protocol always fits. */
export const portFits = (busProtocol: string, port: { protocol: string; variant?: string }): boolean =>
  port.protocol === busProtocol || (valueOf(portRule(busProtocol))?.accepts?.(port.protocol, port.variant) ?? false);
