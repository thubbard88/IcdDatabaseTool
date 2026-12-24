import type { Bus, CodeField, Frame, Layout, LayoutField, Project, Realization, Signal } from '../model/types';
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

/** "label 206", "Frame 2", or "" for an only frame with no name. */
export const frameName = (bus: Bus | undefined, f: Frame) => (f.label ? (bus?.protocol === 'ARINC 429' ? `label ${f.label}` : f.label) : '');

/** The address as text. An A429 label is its own address. */
export function frameAddress(bus: Bus | undefined, f: Frame): string | undefined {
  if (f.address?.trim()) return f.address.trim();
  return bus?.protocol === 'ARINC 429' && f.label && /^[0-7]{1,3}$/.test(f.label) ? '0' + f.label : undefined;
}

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
  const n = parseAddress(text);
  if (n === undefined) return `${label[0].toUpperCase() + label.slice(1)} ${text.trim()} is not a number. Use a form such as 0x18F or 399.`;
  const max = bus?.protocol === 'CAN' ? (isExtended(bus) ? 0x1fffffff : MAX_STANDARD_ID) : bus?.protocol === 'ARINC 429' ? 0o377 : 0xffffffff;
  if (n > max) return `${label[0].toUpperCase() + label.slice(1)} ${text.trim()} is above the largest value, ${bus?.protocol === 'ARINC 429' ? '0' + max.toString(8) : '0x' + max.toString(16).toUpperCase()}.`;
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

const hz = (n: number) => `${n} Hz`;

/** One line describing a realization as it is now, so it cannot fall behind the data. */
export function realizationTitle(p: Project, r: Realization): string {
  if (r.example) return r.title;
  const bus = busByName(p, r.bus);
  const [f] = r.frames;
  if (!f) return `${r.bus} · no frames · ${r.id}`;
  if (bus?.protocol === 'ARINC 429') return `${r.bus} · ${r.frames.length === 1 ? `label ${f.label ?? '?'}` : `labels ${r.frames.map((x) => x.label ?? '?').join(', ')}`} · ${r.id}`;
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
