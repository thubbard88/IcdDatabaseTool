import type { Frame, Layout, LayoutField, Project, Realization } from '../../core/model/types';
import type { Problem } from './guided/steps';
import { freshId, readNumber } from './addSignal';
import { assignmentProblems, buildAssignment, encodingBasis, fixedBytes, isBnr, isNamed, newLayout, placementOf, type Assignment, type Draft, type Encoded, type Placement } from './addSignalFrames';
import { proposeAssignment } from '../../core/autoAssign';
import { forReading } from '../../core/designEdits';
import { fieldSignals } from './frameSelection';
import { usage } from '../../core/layout';
import { busByName, messageById, signalById } from '../../core/routing';
import { usedIds } from '../../core/usedIds';

/**
 * How a message goes on one bus: its frames and the place of each signal, as
 * typed. Every field is built and judged by what Add Signal uses, one after the
 * other in the project with those before it, so there is one set of rules.
 */

/** What is typed about a frame. */
export type PlanFrame = Pick<Assignment, 'label' | 'address' | 'rateHz' | 'payloadBytes' | 'byteOrder'> & { id: string };
export interface PlanField extends Placement, Encoded {
  signalId: string;
  /** PlanFrame.id, or '' for a signal that is not sent on this bus. */
  frameId: string;
  /** encodingBasis of the signal the encoding was proposed for. */
  basis: string;
}
export interface Plan {
  realizationId: string;
  frames: PlanFrame[];
  fields: PlanField[];
}

export const frameField = (bus: string, frameId: string, field: string) => `${bus}-${frameId}-${field}`;
export const signalPrefix = (bus: string, signalId: string) => `${bus}-${signalId}`;

/** An ID no frame has or had, and that nothing in the plan still refers to. */
function freeFrameId(p: Project, plan: Plan): string {
  const used = usedIds(p);
  const mine = new Set([...plan.frames.map((f) => f.id), ...plan.fields.map((f) => f.frameId)]);
  for (let n = 1; ; n++) { const id = `${plan.realizationId}-F${n}`; if (!used.has(id) && !mine.has(id)) return id; }
}

/** The auto-assignment for one bus, to be edited. Frame IDs on the bus are left for the engineer. `p` has the message without its frames. */
export function proposePlan(p: Project, messageId: string, busName: string, realizationId: string): Plan {
  const plan: Plan = { realizationId, frames: [], fields: [] };
  const m = messageById(p, messageId);
  const bus = busByName(p, busName);
  if (!m || !bus) return plan;
  const got = proposeAssignment(p, messageId, { buses: [busName] }).realizations[0]?.frames ?? [];
  const place = (signalId: string, frameId: string, layout?: Layout, field?: LayoutField) => {
    const s = signalById(p, signalId);
    if (s) plan.fields.push({ signalId, frameId, ...placementOf(bus, s, layout, field), invalid: '', reserved: '', basis: encodingBasis(s) });
  };
  for (const { frame, layout } of got) {
    const id = freeFrameId(p, plan);
    plan.frames.push({ id, label: isNamed(bus) ? frame.label ?? '' : '', address: '', rateHz: String(frame.rateHz), payloadBytes: String(fixedBytes(bus) ?? frame.payloadBytes ?? ''), byteOrder: layout.byteOrder ?? '' });
    for (const f of layout.fields) for (const s of fieldSignals(f)) if (m.signalIds.includes(s) && !plan.fields.some((x) => x.signalId === s)) place(s, id, layout, f);
  }
  if (!plan.frames.length) return byHand(p, m.signalIds, busName, plan);
  for (const id of m.signalIds) if (!plan.fields.some((x) => x.signalId === id)) place(id, plan.frames[plan.frames.length - 1].id);
  return { ...plan, fields: m.signalIds.flatMap((id) => plan.fields.find((f) => f.signalId === id) ?? []) };
}

/** Where frames cannot be proposed: one to begin with, in which the signals follow each other in whole bytes. */
function byHand(p: Project, signalIds: string[], busName: string, plan: Plan): Plan {
  const bus = busByName(p, busName)!;
  const id = freeFrameId(p, plan);
  const perByte = newLayout(bus, 1, '', false).unit === 'byte' ? 1 : 8;
  let at = 0;
  const fields = signalIds.flatMap((signalId): PlanField[] => {
    const s = signalById(p, signalId);
    if (!s) return [];
    const bytes = s.type === 'bool' || s.type === 'enum' ? 1 : 4;
    const start = at;
    at += bytes;
    return [{ signalId, frameId: id, raw: bytes === 1 ? 'u8' : 'u32', start: String(start * perByte), width: String(bytes * perByte), scale: s.resolution ?? '1', offset: String(Math.min(0, s.min ?? 0)), invalid: '', reserved: '', basis: encodingBasis(s) }];
  });
  const rate = Math.max(0, ...signalIds.map((x) => signalById(p, x)?.rateHz ?? 0));
  return { ...plan, frames: [{ id, label: '', address: '', rateHz: rate ? String(rate) : '', payloadBytes: String(fixedBytes(bus) ?? at), byteOrder: '' }], fields };
}

/** Another frame, with the rate, size and order of the one that `signalId` is in, or else of the last one. */
export function addFrame(p: Project, busName: string, plan: Plan, signalId?: string): Plan {
  const from = plan.fields.find((f) => f.signalId === signalId)?.frameId;
  const last = plan.frames.find((f) => f.id === from) ?? plan.frames[plan.frames.length - 1];
  const frame: PlanFrame = { id: freeFrameId(p, plan), label: '', address: '', rateHz: last?.rateHz ?? '', payloadBytes: last?.payloadBytes ?? String(fixedBytes(busByName(p, busName)) ?? 8), byteOrder: last?.byteOrder ?? '' };
  return { ...plan, frames: [...plan.frames, frame] };
}
/** The signals in it are left without a frame, and have to be given one. */
export const removeFrame = (plan: Plan, id: string): Plan => ({ ...plan, frames: plan.frames.filter((f) => f.id !== id) });

/** Keeps a plan in step with the signals of the message: a new one gets frames of its own, and one that is gone leaves. */
export function fitPlan(p: Project, messageId: string, busName: string, plan: Plan): Plan {
  const m = messageById(p, messageId);
  const bus = busByName(p, busName);
  if (!m || !bus) return plan;
  const typeOf = (f: PlanField) => (JSON.parse(f.basis) as unknown[])[0];
  // An encoding for another type of signal has nothing in common with the one needed now.
  const kept = plan.fields.filter((f) => m.signalIds.includes(f.signalId) && typeOf(f) === signalById(p, f.signalId)?.type);
  const missing = m.signalIds.filter((id) => signalById(p, id) && !kept.some((f) => f.signalId === id));
  if (!missing.length && kept.length === plan.fields.length) return plan;
  const emptied = (id: string) => plan.fields.some((f) => f.frameId === id) && !kept.some((f) => f.frameId === id);
  let next: Plan = { ...plan, frames: plan.frames.filter((f) => !emptied(f.id)), fields: kept };
  if (missing.length) {
    const more = proposePlan(forReading(p, { messages: p.messages.map((x) => (x === m ? { ...m, signalIds: missing } : x)) }), messageId, busName, plan.realizationId);
    for (const f of more.frames) {
      const id = freeFrameId(p, next);
      next = { ...next, frames: [...next.frames, { ...f, id }], fields: [...next.fields, ...more.fields.filter((x) => x.frameId === f.id).map((x) => ({ ...x, frameId: id }))] };
    }
  }
  return { ...next, fields: m.signalIds.flatMap((id) => next.fields.find((f) => f.signalId === id) ?? []) };
}

/** Puts a signal in another frame, at the first place that is free there. Nothing else is moved. */
export function moveSignal(plan: Plan, signalId: string, frameId: string, into: Layout | undefined, keepStart: boolean): Plan {
  return {
    ...plan, fields: plan.fields.map((f) => {
      if (f.signalId !== signalId) return f;
      const gap = into && usage(into).gaps.find((g) => g.len >= (readNumber(f.width) ?? 1));
      return { ...f, frameId, ...(frameId && !keepStart ? { start: String(gap?.start ?? (into ? f.start : 0)) } : {}) };
    }),
  };
}

export interface Made {
  bus: string;
  plan: PlanFrame;
  /** Undefined while none of its signals can be placed. */
  frame?: Frame;
  realization?: Realization;
  /** The field of each signal in it. */
  fields: Map<string, LayoutField>;
}

/** The project with the frames of a plan in it, and what is wrong with them. */
export function buildPlan(p: Project, asDraft: (signalId: string) => Draft, busName: string, plan: Plan): { project: Project; frames: Made[]; problems: Problem[] } {
  const bus = busByName(p, busName);
  const problems: Problem[] = [];
  const frames: Made[] = [];
  let project = p;
  for (const [i, f] of plan.frames.entries()) {
    const called = `frame ${i + 1}`;
    const made: Made = { bus: busName, plan: f, fields: new Map() };
    // Each signal is judged with those before it in the frame, so the last word on the frame counts them all.
    const own = new Map<string, Problem>();
    const inIt = plan.fields.filter((x) => x.frameId === f.id && signalById(p, x.signalId));
    if (!inIt.length) own.set('frame', { field: frameField(busName, f.id, 'frame'), text: `${busName}, ${called}: It carries nothing. Move a signal into it, or remove it.` });
    for (const x of inIt) {
      const { signalId, frameId, basis, ...encoding } = x;
      const { id: _id, ...typed } = f;
      const a: Assignment = { bus: busName, realizationId: plan.realizationId, frameId, newFrame: !made.frame, ...typed, ...encoding, basis };
      const draft = asDraft(signalId);
      const name = signalById(p, signalId)!.name;
      for (const { field, text } of assignmentProblems(project, draft, a)) {
        const key = field?.slice(busName.length + 1) ?? 'frame';
        if (key === 'frameId') problems.push({ field: `${signalPrefix(busName, signalId)}-frameId`, text: `${name}: ${text}` });
        else if (key in typed || key === 'frame') own.set(key, { field: frameField(busName, f.id, key), text: `${busName}, ${called}: ${text}` });
        else problems.push({ field: `${signalPrefix(busName, signalId)}-${key}`, text: `${name} on ${busName}: ${text}` });
      }
      const built = buildAssignment(project, draft, a);
      if (!built) continue;
      project = built.project;
      Object.assign(made, { frame: built.frame, realization: built.realization });
      made.fields.set(signalId, built.field);
    }
    problems.push(...own.values());
    frames.push(made);
  }
  for (const x of plan.fields) if (x.frameId && !plan.frames.some((f) => f.id === x.frameId)) problems.push({ field: `${signalPrefix(busName, x.signalId)}-frameId`, text: `Choose a frame on ${busName} for ${signalById(p, x.signalId)?.name ?? x.signalId}, or leave it out.` });
  if (!bus) problems.push({ text: `${busName} is no longer in the project.` });
  // A later frame changes the title of the realization, never the frames before it.
  return { project, frames, problems };
}

/** Whether a move keeps the position: a number on ARINC 429 always ends at bit 28. */
export const staysPut = (p: Project, busName: string, signalId: string) => isBnr(busByName(p, busName), signalById(p, signalId));

/** A realization ID for a new plan, passing over those the draft has given out. */
export const newRealizationId = (p: Project, plans: Record<string, Plan>) => freshId(p, 'realizations', Object.values(plans).map((x) => x.realizationId));

/** The same plan under IDs that are free in another version of the project. */
export function renamePlan(p: Project, plan: Plan, realizationId: string): Plan {
  const ids = new Map<string, string>();
  let next: Plan = { realizationId, frames: [], fields: [] };
  for (const f of plan.frames) { const id = freeFrameId(p, next); ids.set(f.id, id); next = { ...next, frames: [...next.frames, { ...f, id }] }; }
  return { ...next, fields: plan.fields.map((f) => ({ ...f, frameId: ids.get(f.frameId) ?? f.frameId })) };
}
