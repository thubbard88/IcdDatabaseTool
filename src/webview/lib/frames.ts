import type { Bus, CodeField, Frame, Layout, LayoutField, Project, Realization, Signal } from '../model/types';
import { channelsOf } from './analogPolicy';
import { busByName, list, messageById, signalById } from './routing';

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

const octal = (n: number) => n.toString(8).padStart(3, '0');
const notLabel = (text: string) => `${text} is not a label. Labels are octal, from 0 to 377, such as 206.`;

/** An ARINC 429 label as three octal digits. "206" and "0206" are the same label: labels are octal with or without a leading zero. */
export function parseLabel(text: string | undefined): string | undefined {
  const t = text?.trim() ?? '';
  return /^0?[0-7]{1,3}$/.test(t) && parseInt(t, 8) <= 0o377 ? octal(parseInt(t, 8)) : undefined;
}

/**
 * The label of an ARINC 429 frame, or why it is in doubt. Label and address are one thing, but earlier versions
 * stored them apart and read an address without a leading zero as decimal. What such a frame should send is not
 * guessed: it has no label until someone says which.
 */
function labelOf(f: Frame): { label?: string; doubt?: string } {
  const named = f.label?.trim();
  const id = f.address?.trim();
  if (!named && !id) return {};
  const label = parseLabel(named);
  if (!id) return label ? { label } : { doubt: notLabel(named!) };
  const ask = 'Type the right label, in octal, in ID on the bus.';
  const called = named ? `This frame is called ${label ? `label ${label}` : named}, but its ID` : 'The ID of this frame';
  const n = parseAddress(id);
  // A single digit up to 7 is the same number in octal and decimal.
  if (n !== undefined && /^[1-9]/.test(id) && n > 7) {
    const meant = parseLabel(id);
    return { doubt: `${called} was saved as the plain number ${id}. ${n <= 0o377 ? `It was read as decimal, which is label ${octal(n)}` : 'It was read as decimal, which is too large for a label'}${meant ? `, but label ${meant} may have been meant` : ''}. ${ask}` };
  }
  if (n === undefined || n > 0o377) return { doubt: `${called} is ${id}, which is not a label from 0 to 377. ${ask}` };
  if (named && label !== octal(n)) return { doubt: `${called} is ${id}, which is label ${octal(n)}. ${ask}` };
  return { label: octal(n) };
}

/** What to call a frame: its ARINC 429 label, or its short name. Undefined when it has none, or the label is in doubt. */
export const frameLabel = (bus: Bus | undefined, f: Frame): string | undefined => (bus?.protocol === 'ARINC 429' ? labelOf(f).label : f.label);

/** "label 206", "Frame 2", or "" for an only frame with no name. */
export function frameName(bus: Bus | undefined, f: Frame): string {
  const label = frameLabel(bus, f);
  return label ? (bus?.protocol === 'ARINC 429' ? `label ${label}` : label) : '';
}

/** The address as text. An A429 label is its own address, written as a C octal literal: 0206. */
export function frameAddress(bus: Bus | undefined, f: Frame): string | undefined {
  if (bus?.protocol !== 'ARINC 429') return f.address?.trim() || undefined;
  const { label } = labelOf(f);
  return label && `0${label}`;
}

/** Why a stored label cannot be relied on. Only ARINC 429 frames can have this. */
export const labelDoubt = (bus: Bus | undefined, f: Frame): string | undefined => (bus?.protocol === 'ARINC 429' ? labelOf(f).doubt : undefined);

/** Why a frame cannot be sent under the ID it has, or undefined when it can. */
export const frameProblem = (bus: Bus | undefined, f: Frame): string | undefined => labelDoubt(bus, f) ?? addressProblem(bus, frameAddress(bus, f));

/** Value of a C integer literal: 399, 0x18F, or 0206 in octal. Undefined when it is not one. */
export function parseAddress(text: string | undefined): number | undefined {
  const t = text?.trim() ?? '';
  if (/^0[xX][0-9a-fA-F]+$/.test(t)) return parseInt(t, 16);
  if (/^0[0-7]+$/.test(t)) return parseInt(t, 8);
  if (/^(0|[1-9][0-9]*)$/.test(t)) return Number(t);
  return undefined;
}

/** Largest 11-bit identifier. A larger one can only be sent in an extended frame. */
export const MAX_STANDARD_ID = 0x7ff;

/** Whether a CAN bus is set to 29-bit identifiers. */
export const isExtended = (bus: Bus | undefined) => bus?.protocol === 'CAN' && /29/.test(bus.settings.find(([k]) => k === 'Identifier length')?.[1] ?? '');

/** Why an address cannot be used on this bus, or undefined when it can. */
export function addressProblem(bus: Bus | undefined, text: string | undefined): string | undefined {
  const label = bus?.protocol === 'ARINC 429' ? 'label' : bus?.protocol === 'Ethernet' ? 'message ID' : 'frame ID';
  if (!text?.trim()) return `No ${label} has been chosen.`;
  if (bus?.protocol === 'ARINC 429') return parseLabel(text) ? undefined : notLabel(text.trim());
  const n = parseAddress(text);
  if (n === undefined) return `${label[0].toUpperCase() + label.slice(1)} ${text.trim()} is not a number. Use a form such as 0x18F or 399.`;
  const max = bus?.protocol === 'CAN' ? (isExtended(bus) ? 0x1fffffff : MAX_STANDARD_ID) : 0xffffffff;
  if (n > max) return `${label[0].toUpperCase() + label.slice(1)} ${text.trim()} is above the largest value, 0x${max.toString(16).toUpperCase()}.`;
  return undefined;
}

export function setFrame(p: Project, frameId: string, change: Partial<Frame>): Project {
  return {
    ...p,
    realizations: p.realizations.map((r) => (r.frames.some((f) => f.id === frameId)
      ? { ...r, frames: r.frames.map((f) => (f.id === frameId ? (Object.fromEntries(Object.entries({ ...f, ...change }).filter(([, v]) => v !== undefined)) as unknown as Frame) : f)) }
      : r)),
  };
}

/**
 * Sets, or with empty text clears, the ID a frame has on its bus. On ARINC 429 the label and the address change
 * together, and so do the names auto-assign made from the old label, or the header would still say Label_206.
 */
export function setFrameAddress(p: Project, frameId: string, text: string): Project {
  const r = p.realizations.find((x) => x.frames.some((f) => f.id === frameId));
  const f = r?.frames.find((x) => x.id === frameId);
  if (!r || !f) return p;
  const protocol = busByName(p, r.bus)?.protocol;
  if (protocol !== 'ARINC 429') {
    const address = text.trim() || undefined;
    // On CAN the ID is the priority, so one that stood in for it until now must not go on overruling it.
    return setFrame(p, frameId, protocol === 'CAN' && address ? { address, priority: undefined } : { address });
  }
  const label = parseLabel(text);
  const change: Partial<Frame> = { label, address: label && `0${label}` };
  const old = f.label?.trim();
  if (label && old) {
    if (f.code?.name === `Label_${old}`) change.code = { ...f.code, name: `Label_${label}` };
    if (f.layout) change.layout = { ...f.layout, fields: f.layout.fields.map((x) => (x.tag === 'LBL' && x.detail?.endsWith(`octal ${old}`) ? { ...x, detail: x.detail.slice(0, -old.length) + label } : x)) };
  }
  return setFrame(p, frameId, change);
}

/** Every signal a realization brings, in its frames or on its analog channels. */
export const signalsOf = (p: Project, r: Realization): string[] => [...new Set([...r.frames.flatMap((f) => frameSignals(p, r, f).signalIds), ...channelsOf(p, r).map((c) => c.signalId)])];

const hz = (n: number) => `${n} Hz`;

/** One line describing a realization as it is now, so it cannot fall behind the data. */
export function realizationTitle(p: Project, r: Realization): string {
  if (r.example) return r.title;
  const bus = busByName(p, r.bus);
  const [f] = r.frames;
  if (bus?.protocol === 'Analog') return `${r.bus} · ${r.channels?.length ?? 0} analog ${r.channels?.length === 1 ? 'channel' : 'channels'} · ${r.id}`;
  if (!f) return `${r.bus} · no frames · ${r.id}`;
  if (bus?.protocol === 'ARINC 429') return `${r.bus} · ${r.frames.length === 1 ? `label ${frameLabel(bus, f) ?? '?'}` : `labels ${r.frames.map((x) => frameLabel(bus, x) ?? '?').join(', ')}`} · ${r.id}`;
  const what = bus?.protocol === 'Ethernet' ? 'message ID' : 'frame ID';
  const size = (n: number | undefined) => (n === undefined ? 'size not set' : bus?.protocol === 'CAN' ? `DLC ${n}` : `${n} bytes`);
  if (r.frames.length === 1) return `${r.bus} · ${what} ${frameAddress(bus, f) ?? 'not set'} · ${size(f.payloadBytes)} · transmitted at ${hz(f.rateHz)} · ${r.id}`;
  return `${r.bus} · ${r.frames.length} frames · ${r.frames.map((x) => `${x.label ?? x.id} ${frameAddress(bus, x) ?? `${what} not set`} at ${hz(x.rateHz)}`).join(', ')} · ${r.id}`;
}

export interface RateNote {
  text: string;
  /** False when a signal is sent slower than it needs. */
  ok: boolean;
}

/** How the transmitted rates compare with what the signals need, from the data as it is now. */
export function rateNote(p: Project, r: Realization): RateNote | undefined {
  if (r.example) return r.rateNote ? { text: r.rateNote, ok: true } : undefined;
  const slow: string[] = [];
  const fast: string[] = [];
  let compared = 0;
  for (const f of r.frames) {
    for (const s of frameSignals(p, r, f).signalIds.map((id) => signalById(p, id)).filter((x): x is Signal => !!x)) {
      if (s.onChange || !s.rateHz) continue;
      compared += 1;
      if (f.rateHz < s.rateHz) slow.push(`${s.name} is sent at ${hz(f.rateHz)} but needs ${hz(s.rateHz)}`);
      else if (f.rateHz > s.rateHz) fast.push(`${s.name} ${Number((f.rateHz / s.rateHz).toPrecision(3))}×`);
    }
  }
  if (slow.length) return { ok: false, text: `${slow.join('; ')}.` };
  if (!compared) return undefined;
  return { ok: true, text: `Meets the update rate of ${compared === 1 ? 'its signal' : `all ${compared} periodic signals`}.${fast.length ? ` Sent faster than required: ${list(fast)}.` : ''} Latency is checked in Timing.` };
}
