import type { Bus, Frame, Project, Realization } from '../../core/model/types';
import { nextFrameId } from './addSignalFrames';
import { emptyRealization, proposeAssignment } from '../../core/autoAssign';
import { editEncoding, forReading, transmit } from '../../core/designEdits';
import { addressTwins, frameLabel, frameSignals } from '../../core/frames';
import { addressChange, addressProblem, addressWords, valueOf } from '../../core/protocols';
import { list, messageById, realizationsOn, signalById } from '../../core/routing';

/** One more word for a message on a bus that lists its words: see ScheduleRule. */

export interface NewWord { messageId: string; label: string; rateHz: number; signalIds: string[] }

const realizationHere = (p: Project, bus: Bus, messageId: string): Realization | undefined => realizationsOn(p, bus.name).find((r) => r.messageId === messageId);

/** The words of this message here that carry each of its signals, by their labels. */
export function wordsWith(p: Project, bus: Bus, messageId: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const r = realizationHere(p, bus, messageId);
  for (const f of r?.frames ?? []) for (const id of frameSignals(p, r!, f).signalIds) out.set(id, [...(out.get(id) ?? []), frameLabel(bus, f) ?? f.id]);
  return out;
}

/** The fastest rate that one of the signals needs. */
export const rateFor = (p: Project, signalIds: string[]): number | undefined => Math.max(0, ...signalIds.map((id) => signalById(p, id)?.rateHz ?? 0)) || undefined;

/** The word with its bits, as auto-assign would lay out these signals alone. `note` says why there are none. */
function laidOut(p: Project, bus: Bus, w: NewWord): { frame?: Frame; note?: string; problem?: string } {
  const m = messageById(p, w.messageId)!;
  const alone = forReading(p, { messages: p.messages.map((x) => (x === m ? { ...m, signalIds: w.signalIds } : x)), realizations: p.realizations.filter((r) => r.messageId !== m.id) });
  const got = proposeAssignment(alone, m.id, { buses: [bus.name], meetLatency: false });
  const frames = got.realizations[0]?.frames ?? [];
  if (frames.length > 1) return { problem: `These signals do not go into one word: they need ${frames.length}. A number takes a word of its own, and only flags share one.` };
  return frames.length ? { frame: frames[0].frame, note: got.warnings.join(' ') || undefined } : { note: got.empty ?? 'No bit layout can be proposed, so the word is added without one.' };
}

export function wordProblems(p: Project, bus: Bus, w: { messageId: string; label: string; rate: string; signalIds: string[] }): { message?: string; label?: string; rate?: string; signals?: string } {
  const title = addressWords(bus).title;
  const label = w.label.trim() ? valueOf(addressProblem(bus, w.label)) : `Give the word a ${title.toLowerCase()}.`;
  const frames = realizationsOn(p, bus.name).flatMap((r) => r.frames.map((f) => ({ f, r })));
  const twins = label ? [] : addressTwins(bus, frames, { id: '', rateHz: 0, ...addressChange(bus, { id: '', rateHz: 0 }, w.label) });
  const rate = Number(w.rate);
  const signals = !w.signalIds.length ? 'Choose what the word carries.' : messageById(p, w.messageId) && laidOut(p, bus, { ...w, rateHz: rate }).problem;
  return {
    ...(messageById(p, w.messageId) ? {} : { message: 'Choose the message that the word belongs to.' }),
    ...(label ? { label } : twins.length ? { label: `${title} ${frameLabel(bus, twins[0].f)} is taken by ${list(twins.map((x) => messageById(p, x.r.messageId)?.name ?? x.r.id))}.` } : {}),
    ...(w.rate.trim() && Number.isFinite(rate) && rate > 0 ? {} : { rate: 'Enter how often it is sent, in Hz.' }),
    ...(signals ? { signals } : {}),
  };
}

/** Adds the word. The other words keep what they carry, also an only one that carried the whole message without saying so. */
export function addWord(p: Project, busName: string, w: NewWord): Project {
  const bus = p.buses.find((b) => b.name === busName)!;
  const { frame: laid } = laidOut(p, bus, w);
  const word = (id: string): Frame => { const f: Frame = { ...laid, id, rateHz: w.rateHz, signalIds: laid?.signalIds ?? w.signalIds }; return { ...f, ...addressChange(bus, f, w.label) }; };
  const here = realizationHere(p, bus, w.messageId);
  if (!here) { const r = emptyRealization(p, w.messageId, busName, w.rateHz); return transmit(p, { ...r, frames: [word(r.frames[0].id)] }); }
  const id = nextFrameId(p, here.id);
  return editEncoding(p, here.id, 'definition', (frames) => [...frames.map((f) => (f.signalIds || frameSignals(p, here, f).ambiguous ? f : { ...f, signalIds: frameSignals(p, here, f).signalIds })), word(id)]);
}

/** Where a word that was just added is: the last frame of its message here. */
export function addedWord(p: Project, busName: string, messageId: string): { realization: string; frame: string } | undefined {
  const bus = p.buses.find((b) => b.name === busName);
  const r = bus && realizationHere(p, bus, messageId);
  return r?.frames.length ? { realization: r.id, frame: r.frames[r.frames.length - 1].id } : undefined;
}

export const wordNote = (p: Project, bus: Bus, w: NewWord): string | undefined => laidOut(p, bus, w).note;
