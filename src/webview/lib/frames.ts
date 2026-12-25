import type { Bus, CodeField, Frame, Layout, LayoutField, Project, Realization, Signal } from '../model/types';
import { channelsOf } from './analogPolicy';
import { setFrame } from './designEdits';
import { rateEnough } from './endToEndDelay';
import { addressChange, addressesClash, addressProblem as problemOn, addressWords, carriesChannels, carriesFrames, frameId, payloadRule, scheduleRule, valueOf, type ScheduleId } from './protocols';
import { extendedBus } from './protocols/can';
import { numberAddress } from './protocols/read';
import { busByName, list, messageById, signalById } from './routing';

export { parseLabel } from './protocols/arinc429';
export { MAX_STANDARD_ID } from './protocols/can';
export { parseAddress } from './protocols/read';

/** What a frame carries, what it is called and how it is addressed. */

export interface Membership {
  /** Signal IDs the frame carries. */
  signalIds: string[];
  /** Set when the data does not say which of several frames carries which signal. */
  ambiguous?: boolean;
}

export const layoutSignals = (l: Layout | undefined): string[] =>
  [...new Set(l?.fields.flatMap((f) => [f.signalId, ...codeEntries(f).map((c) => c.signalId)].filter((x): x is string => !!x)) ?? [])];

export const codeEntries = (f: LayoutField): CodeField[] => (f.code === undefined ? [] : Array.isArray(f.code) ? f.code : [f.code]);

/** Explicit membership first; an only frame carries the whole message; otherwise what its layout shows. */
export function frameSignals(p: Project, r: Realization, f: Frame): Membership {
  if (f.signalIds) return { signalIds: f.signalIds };
  if (r.frames.length === 1) return { signalIds: messageById(p, r.messageId)?.signalIds ?? layoutSignals(f.layout) };
  return f.layout ? { signalIds: layoutSignals(f.layout) } : { signalIds: [], ambiguous: true };
}

/** Where one signal sits in a layout, and its entry in generated code. */
export function placeOf(l: Layout | undefined, signalId: string): { field: LayoutField; code?: CodeField } | undefined {
  for (const field of l?.fields ?? []) {
    const entries = codeEntries(field);
    const own = entries.find((c) => c.signalId === signalId);
    if (own) return { field, code: own };
    if (field.signalId === signalId) return { field, code: entries.find((c) => c.signalId === undefined) };
  }
  return undefined;
}

/** What to call a frame: its ARINC 429 label, or its short name. Undefined when it has none, or the label is in doubt. */
export const frameLabel = (bus: Bus | undefined, f: Frame): string | undefined => frameId(bus, f).name;

/** What one frame is called on a bus: a word on ARINC 429, a channel on an analog link. */
export const frameWord = (bus: Pick<Bus, 'protocol'> | undefined): string => (!bus ? 'frame' : carriesChannels(bus) ? 'channel' : valueOf(scheduleRule(bus.protocol))?.unit ?? 'frame');

/** "label 206", "Frame 2", or "" for an only frame with no name. */
export function frameName(bus: Bus | undefined, f: Frame): string {
  const label = frameLabel(bus, f);
  const words = addressWords(bus);
  return label ? (words.isName ? `${words.noun} ${label}` : label) : '';
}

/** The address as text. An A429 label is its own address, written as a C octal literal: 0206. */
export const frameAddress = (bus: Bus | undefined, f: Frame): string | undefined => frameId(bus, f).text;

/** Why a stored label cannot be relied on. Only ARINC 429 frames can have this. */
export const labelDoubt = (bus: Bus | undefined, f: Frame): string | undefined => frameId(bus, f).doubt;

/** Why a frame cannot be sent under the ID it has, or undefined when it can. */
export const frameProblem = (bus: Bus | undefined, f: Frame): string | undefined => labelDoubt(bus, f) ?? addressProblem(bus, frameAddress(bus, f));

/** A frame as the word schedule of its bus reads it. Nothing for a protocol that lists no words. */
export const wordOn = (bus: Bus, f: Frame): ScheduleId | undefined => valueOf(scheduleRule(bus.protocol))?.idOf(f);

/**
 * The other source, where one of two words records SDI 00 and the other something else. 00 can mean all receivers, or a
 * fourth source, so whether a receiver can tell the two apart is not certain.
 */
export const beside00 = (a: ScheduleId | undefined, b: ScheduleId | undefined): string | undefined =>
  (a?.source === undefined || b?.source === undefined || a.source === b.source ? undefined : a.source === '00' ? b.source : b.source === '00' ? a.source : undefined);

/** Both record the source that their words are of, the SDI of ARINC 429, and the two tell them apart for certain. */
export const sourcesDiffer = (a: ScheduleId | undefined, b: ScheduleId | undefined): boolean => a?.source !== undefined && b?.source !== undefined && a.source !== b.source && !beside00(a, b);

/** Those of the given frames of one bus that would collide with this one. The one place that decides it, for Checks and the headers. */
export const addressTwins = <T extends { f: Frame }>(bus: Bus, frames: T[], f: Frame): T[] =>
  frames.filter((x) => x.f !== f && addressesClash(bus, frameAddress(bus, x.f) ?? '', frameAddress(bus, f) ?? '') && !sourcesDiffer(wordOn(bus, x.f), wordOn(bus, f)));

/** Whether a CAN bus is set to 29-bit identifiers. */
export const isExtended = (bus: Bus | undefined) => !!bus && extendedBus(bus);

const anyNumber = numberAddress('frame ID', '');

/** Why an address cannot be used on this bus, or undefined when it can. */
export function addressProblem(bus: Bus | undefined, text: string | undefined): string | undefined {
  const a = bus && problemOn(bus, text);
  if (a?.status === 'known') return a.value;
  if (a?.status === 'none' && carriesFrames(bus!)) return text?.trim() ? `Frames on ${bus!.name} have no ID. Leave it blank.` : undefined;
  if (!text?.trim()) return 'No frame ID has been chosen.';
  // Frames do not belong on a discrete link, but one that is there is still held to the usual form of an ID.
  return bus && a?.status === 'none' ? anyNumber.problem(bus, text) : undefined;
}

/** Sets, or with empty text clears, the ID a frame has on its bus, and whatever the protocol says goes with it. */
export function setFrameAddress(p: Project, id: string, text: string): Project {
  const r = p.realizations.find((x) => x.frames.some((f) => f.id === id));
  const f = r?.frames.find((x) => x.id === id);
  if (!r || !f) return p;
  return setFrame(p, id, 'undecided', addressChange(busByName(p, r.bus), f, text));
}

/** Every signal a realization brings, in its frames or on its analog channels. */
export const signalsOf = (p: Project, r: Realization): string[] => [...new Set([...r.frames.flatMap((f) => frameSignals(p, r, f).signalIds), ...channelsOf(p, r).map((c) => c.signalId)])];

const hz = (n: number) => `${n} Hz`;

/** One line describing a realization as it is now, so it cannot fall behind the data. */
export function realizationTitle(p: Project, r: Realization): string {
  if (r.example) return r.title;
  const bus = busByName(p, r.bus);
  const [f] = r.frames;
  if (bus && carriesChannels(bus)) return `${r.bus} · ${r.channels?.length ?? 0} analog ${r.channels?.length === 1 ? 'channel' : 'channels'} · ${r.id}`;
  if (!f) return `${r.bus} · no frames · ${r.id}`;
  const { noun: what, isName } = addressWords(bus);
  if (isName) return `${r.bus} · ${what}${r.frames.length === 1 ? '' : 's'} ${r.frames.map((x) => frameLabel(bus, x) ?? '?').join(', ')} · ${r.id}`;
  const dlc = bus && valueOf(payloadRule(bus.protocol))?.dlc;
  const size = (n: number | undefined) => (n === undefined ? 'size not set' : dlc ? `DLC ${n}` : `${n} bytes`);
  if (r.frames.length === 1) return `${r.bus} · ${what} ${frameAddress(bus, f) ?? 'not set'} · ${size(f.payloadBytes)} · transmitted at ${hz(f.rateHz)} · ${r.id}`;
  return `${r.bus} · ${r.frames.length} frames · ${r.frames.map((x) => `${x.label ?? x.id} ${frameAddress(bus, x) ?? `${what} not set`} at ${hz(x.rateHz)}`).join(', ')} · ${r.id}`;
}

export interface RateNote {
  text: string;
  /** False when a signal is sent slower than it needs. */
  ok: boolean;
  /** True when a signal states no rate that it needs, so that nobody can tell. */
  open?: true;
}

/** How the transmitted rates compare with what the signals need, from the data as it is now. */
export function rateNote(p: Project, r: Realization): RateNote | undefined {
  if (r.example) return r.rateNote ? { text: r.rateNote, ok: true } : undefined;
  const slow: string[] = [];
  const fast: string[] = [];
  const unrequired = new Set<string>();
  let compared = 0;
  for (const f of r.frames) {
    for (const s of frameSignals(p, r, f).signalIds.map((id) => signalById(p, id)).filter((x): x is Signal => !!x)) {
      if (!s.onChange && s.rateHz === undefined) unrequired.add(s.name);
      if (s.onChange || !s.rateHz) continue;
      compared += 1;
      if (f.rateHz < s.rateHz) slow.push(`${s.name} is sent at ${hz(f.rateHz)} but needs ${hz(s.rateHz)}`);
      else {
        const enough = rateEnough(s, s.rateHz);
        if (f.rateHz > enough) fast.push(`${s.name} ${Number((f.rateHz / enough).toPrecision(3))}×`);
      }
    }
  }
  const open = unrequired.size ? `No required rate is stated for ${list([...unrequired])}, so ${unrequired.size === 1 ? 'its rate is' : 'their rates are'} not compared.` : '';
  if (slow.length) return { ok: false, text: [`${slow.join('; ')}.`, open].filter(Boolean).join(' ') };
  if (!compared) return open ? { ok: true, open: true, text: open } : undefined;
  return { ok: true, ...(open ? { open: true } : {}), text: `${open ? `${open} Meets the update rate of ${compared === 1 ? 'the other signal' : `the ${compared} others`}` : `Meets the update rate of ${compared === 1 ? 'its signal' : `all ${compared} periodic signals`}`}.${fast.length ? ` Sent faster than required: ${list(fast)}.` : ''} The specified delay is checked on Checks and Timing.` };
}
