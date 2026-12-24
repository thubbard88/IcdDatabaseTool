import type { Bus, Frame, Message, Project, Realization, Signal } from '../model/types';
import { compareDesigns } from './changes';
import type { Finding } from './checks';
import { designImpact, movedTerms, type DesignImpact, type PathChange } from './designImpact';
import { fixedFor, formOf, replacementOf } from './editSignal';
import { changeMany } from './editSignals';
import { frameReach, meantFor, reachProblem, reachText, setFrameFor, type FrameReach } from './frameReach';
import { frameAddress, frameName, frameSignals } from './frames';
import { effectOf, type Effect } from './guided/review';
import { applyReviewed, statesOf, type Applied, type Confirmed as ConfirmedSteps, type Problem, type Step, type StepState, type Verdict } from './guided/steps';
import { isPositive } from './inputFaults';
import { readNumber } from './newSignal';
import { receiversOf } from './connections';
import { busByName, list, messageById, plural, signalById } from './routing';
import type { InputChange } from './timingCandidate';
import type { PathRef } from './timingSelection';

/**
 * Changing the rate of a signal. The rate it needs and the rate a frame is sent
 * at are two choices: neither is ever changed because the other one is.
 */

export type StepId = 1 | 2 | 3 | 4;
export const STEPS: Step<StepId>[] = [{ id: 1, label: 'Proposed rate' }, { id: 2, label: 'Frames' }, { id: 3, label: 'Comparison' }, { id: 4, label: 'Review' }];

export interface RateDraft {
  signalId: string;
  /** As typed, in Hz. */
  rate: string;
  /** The signal is to need this rate. */
  requirement: boolean;
  /** Frames to send at another rate, by ID. Null follows the proposed rate. */
  frames: Record<string, string | null>;
  /** Those of them that are changed for one LRU only, and not in the definition of the message. */
  only?: string[];
  /** The path it was started from. */
  ref?: PathRef;
}

export interface RateStart {
  signal?: string;
  ref?: PathRef;
  rateHz?: number;
}

export const newRate = (_p: Project, how: RateStart = {}): RateDraft => ({
  signalId: how.signal ?? how.ref?.signal ?? '', rate: how.rateHz === undefined ? '' : String(how.rateHz), requirement: false, frames: {}, ...(how.ref ? { ref: how.ref } : {}),
});

/** A frame that carries the signal, on a bus. */
export interface RatePlace {
  realization: Realization;
  frame: Frame;
  message: Message;
  bus: Bus;
  /** "AirData on CAN-A, 0x18F" */
  at: string;
  /** Other signals in the same frame, which get its rate too. */
  others: Signal[];
  receivers: string[];
  /** Set where the change can be meant for several LRUs or for one. */
  reach?: FrameReach;
}

/** Every frame that carries the signal, on every bus, and the places where no frame can be told. */
export function placesOf(p: Project, signalId: string): { places: RatePlace[]; unclear: string[] } {
  const places: RatePlace[] = [];
  const unclear: string[] = [];
  for (const realization of p.realizations.filter((r) => !r.example)) {
    const [message, bus] = [messageById(p, realization.messageId), busByName(p, realization.bus)];
    if (!message || !bus) continue;
    for (const frame of realization.frames) {
      const { signalIds, ambiguous } = frameSignals(p, realization, frame);
      const at = `${message.name} on ${bus.name}, ${frameName(bus, frame) || frameAddress(bus, frame) || frame.id}`;
      if (ambiguous && message.signalIds.includes(signalId)) unclear.push(at);
      if (signalIds.includes(signalId)) places.push({ reach: frameReach(p, frame.id, 'rate'), realization, frame, message, bus, at, others: signalIds.flatMap((id) => (id === signalId ? [] : signalById(p, id) ?? [])), receivers: receiversOf(p, realization) });
    }
  }
  return { places, unclear };
}

const numberOf = (text: string) => { const n = readNumber(text); return isPositive(n) ? n : undefined; };
export const proposedHz = (d: RateDraft) => numberOf(d.rate);
export const frameHz = (d: RateDraft, frameId: string) => (d.frames[frameId] === undefined ? undefined : numberOf(d.frames[frameId] ?? d.rate));
export const isOnly = (d: RateDraft, frameId: string) => !!d.only?.includes(frameId);
/** The frame through whose choice another one changes too, as both have the rate of the definition. */
export const changedWith = (d: RateDraft, places: RatePlace[], x: RatePlace): RatePlace | undefined =>
  (d.frames[x.frame.id] !== undefined || x.reach?.set ? undefined : places.find((y) => y !== x && d.frames[y.frame.id] !== undefined && y.reach?.frames.includes(x.frame.id) && meantFor(y.reach, isOnly(d, y.frame.id)) === 'definition'));
/** The rate a frame would be sent at, whether it was chosen or changes with another. */
export const nextHz = (d: RateDraft, places: RatePlace[], x: RatePlace): number | undefined => frameHz(d, (changedWith(d, places, x) ?? x).frame.id);
/** The rate the signal would need. Undefined when it is sent on change or states none. */
export const requiredHz = (p: Project, d: RateDraft) => { const s = signalById(p, d.signalId); return s?.onChange ? undefined : d.requirement ? proposedHz(d) : s?.rateHz; };
/** "every 10 ms" */
export const periodText = (hz: number) => `every ${Number((1000 / hz).toPrecision(5))} ms`;
export const frameField = (id: string) => `frame-${id}`;
export const frameRateField = (id: string) => `frame-rate-${id}`;

/** How the required rate would be changed: in place, or by a new signal where the definition is fixed. */
const required = (p: Project, d: RateDraft) => changeMany(p, [d.signalId], 'rateHz', d.rate);

export function problemsByStep(p: Project, d: RateDraft, deep = true): Record<1 | 2 | 3, Problem[]> {
  const s = signalById(p, d.signalId);
  const one: Problem[] = [];
  if (!s) one.push({ field: 'signal', text: d.signalId ? `${d.signalId} is not in this project any more. Choose another signal.` : 'Choose a signal.' });
  else if (s.retiredBy) one.push({ field: 'signal', text: `${s.name} (${s.id}) is retired. Choose ${s.retiredBy} instead.` });
  const hz = proposedHz(d);
  if (hz === undefined) one.push({ field: 'rate', text: 'Enter a rate above zero, in Hz.' });
  else if (s && !s.retiredBy && d.requirement) {
    const { why } = required(p, d).rows[0];
    if (why) one.push({ field: 'requirement', text: s.rateHz === hz ? `${s.name} needs ${hz} Hz already. Untick this, or enter another rate.` : `The required rate cannot be changed. ${why}` });
  }

  const two: Problem[] = [];
  const { places } = placesOf(p, d.signalId);
  for (const x of places) {
    const id = x.frame.id;
    if (d.frames[id] === undefined) continue;
    const to = frameHz(d, id);
    if (to === undefined) two.push({ field: d.frames[id] === null ? undefined : frameRateField(id), text: `Enter a rate above zero for ${x.at}.` });
    else if (reachProblem(x.reach, isOnly(d, id), 'rate')) two.push({ field: frameField(id), text: `${x.at}: ${reachProblem(x.reach, isOnly(d, id), 'rate')}` });
    else if (to === x.frame.rateHz) two.push({ field: frameField(id), text: `${x.at} is sent at ${to} Hz already. Untick it, or give it another rate.` });
    // Two rates for one frame of the definition cannot both be meant.
    const other = places.find((y) => y !== x && d.frames[y.frame.id] !== undefined && y.reach?.frames.includes(id) && [x, y].every((z) => meantFor(z.reach, isOnly(d, z.frame.id)) === 'definition') && frameHz(d, y.frame.id) !== to);
    if (other && places.indexOf(other) < places.indexOf(x)) two.push({ field: frameRateField(id), text: `${x.at} and ${other.at} have one definition, so they get one rate. Untick one of them.` });
  }
  if (!d.requirement && !places.some((x) => d.frames[x.frame.id] !== undefined)) two.push({ field: places[0] && frameField(places[0].frame.id), text: 'Nothing changes yet. Choose a frame, or go back and change the rate that the signal needs.' });
  return { 1: one, 2: two, 3: deep && !one.length && !two.length ? impactOf(p, d).blocking.map((text) => ({ text })) : [] };
}

/** The project with the frames changed, and the required rate not. */
const withFrames = (p: Project, d: RateDraft): Project => placesOf(p, d.signalId).places.reduce((q, x) => {
  const hz = frameHz(d, x.frame.id);
  return hz === undefined || hz === x.frame.rateHz ? q : setFrameFor(q, x.frame.id, 'rate', isOnly(d, x.frame.id), { rateHz: hz });
}, p);

/**
 * The change with the signal under the ID it has now, also where it will be
 * replaced. Every figure is the same, and each stays next to what it was.
 */
function likeNow(p: Project, d: RateDraft): Project {
  const hz = proposedHz(d);
  const q = withFrames(p, d);
  return d.requirement && hz !== undefined ? { ...q, signals: q.signals.map((s) => (s.id === d.signalId ? { ...s, rateHz: hz } : s)) } : q;
}

/** The design as it would be once applied. */
export const candidateOf = (p: Project, d: RateDraft): Project => { const q = withFrames(p, d); return d.requirement ? required(q, d).project : q; };

/** One answer for each draft, as several steps ask for it. A draft is never changed in place. */
const answers = new WeakMap<RateDraft, { p: Project; impact: DesignImpact; next: Project }>();
function answerOf(p: Project, d: RateDraft) {
  const had = answers.get(d);
  if (had?.p === p) return had;
  const next = likeNow(p, d);
  const made = { p, next, impact: designImpact(p, next, (r) => r.path.signal.id === d.signalId) };
  answers.set(d, made);
  return made;
}
export const impactOf = (p: Project, d: RateDraft): DesignImpact => answerOf(p, d).impact;

/** What each step was decided on. */
function inputs(p: Project, d: RateDraft, step: StepId): Record<string, string> {
  const s = signalById(p, d.signalId);
  const { places } = placesOf(p, d.signalId);
  const out: Record<string, string> = { 'the rate the signal needs now': JSON.stringify([s?.rateHz, s?.onChange]) };
  if (step >= 2) {
    out['the signal'] = d.signalId;
    out['the proposed rate'] = JSON.stringify([d.rate.trim(), d.requirement]);
    out['the frames that carry it'] = JSON.stringify(places.map((x) => [x.frame.id, x.frame.rateHz, x.bus.name, x.others.map((o) => o.id), x.receivers, ...(x.reach ? [[x.reach.definition, x.reach.released, x.reach.permitted, x.reach.set, x.reach.frames]] : [])]));
  }
  if (step >= 3) {
    out['the frames to change'] = JSON.stringify(places.map((x) => nextHz(d, places, x) ?? null));
    const { paths, loads } = impactOf(p, d);
    out['the results'] = JSON.stringify([paths.map((x) => [x.ref, ...[x.before, x.after].map((r) => [r?.status, r?.knownDelayMs, r?.limitMs, r?.error?.worst])]), loads.map((l) => [l.bus.name, l.before.pct, l.after.pct, l.bus.loadLimitPct])]);
  }
  return out;
}

export type Confirmed = ConfirmedSteps<StepId>;
export const confirmRate = (p: Project, d: RateDraft, step: StepId, so: Confirmed): Confirmed => ({ ...so, [step]: inputs(p, d, step) });
export const rateStates = (p: Project, d: RateDraft, so: Confirmed, problems = problemsByStep(p, d)): Record<StepId, StepState> => statesOf(STEPS, so, (step) => inputs(p, d, step), problems);

const ms = (n: number) => `${n.toFixed(2)} ms`;
/** Tells what sending more or less often does to the delay of the signal, and what it does not. */
export function delayWords(impact: DesignImpact, d: RateDraft): string[] {
  const own = impact.paths.filter((x) => x.ref.signal === d.signalId && x.before && x.after && x.before.path.frame.rateHz !== x.after.path.frame.rateHz) as Required<PathChange>[];
  if (!own.length) return [];
  const known = own.filter((x) => x.before.knownMs && x.after.knownMs);
  const by = (x: Required<PathChange>) => x.after.knownMs!.worst - x.before.knownMs!.worst;
  const same = known.filter((x) => Math.abs(by(x)) < 1e-9);
  const raised = same.some((x) => x.after.path.frame.rateHz > x.before.path.frame.rateHz);
  const out: string[] = [];
  const names = (xs: PathChange[]) => list([...new Set(xs.map((x) => `${x.ref.receiver} on ${x.after!.path.bus.name}`))]);
  if (same.length) {
    out.push(raised
      ? `Sending the frame more often does not shorten the end-to-end delay to ${names(same)}. The wait for the next transmission is already inside the specified delay. What can shorten it is a receiver that reads more often.`
      : `The end-to-end delay to ${names(same)} stays the same.`);
  }
  for (const x of known.filter((y) => !same.includes(y))) {
    const n = by(x);
    out.push(`The delay to ${names([x])} gets ${ms(Math.abs(n))} ${n < 0 ? 'shorter' : 'longer'}${x.after.byEstimate ? ', by estimate' : ''}: ${movedTerms(x.before, x.after).map((t) => `${t.label} ${t.ms < 0 ? '−' : '+'}${ms(Math.abs(t.ms))}`).join(', ')}.`);
  }
  const late = own.filter((x) => x.before.late && x.after.late && x.after.status !== 'overloaded');
  if (late.length) out.push(`The delay to ${names(late)} is over the end-to-end limit now, and stays over it.`);
  const errors = known.filter((x) => x.before.error && x.after.error);
  const steady = errors.filter((x) => x.before.sampling.spacingMs === x.after.sampling.spacingMs);
  if (steady.length) out.push(`The value error from sampling stays the same at ${names(steady)}, because the receiver reads no more often than the frame is sent.`);
  const off = errors.filter((x) => !steady.includes(x));
  if (off.length) out.push(`The time between the values that ${names(off)} ${off.length === 1 ? 'uses' : 'use'} changes, and with it the value error from sampling.`);
  return out;
}

export interface RateReview extends Effect<StepId>, Verdict<StepId> {
  impact: DesignImpact;
  /** The same change with the signal under its present ID, for comparing paths. */
  next: Project;
  changes: InputChange[];
  /** The signal that takes over, where the definition is fixed. */
  newId?: string;
  /** Definitions that change for several LRUs, with how many that reaches. */
  shared: string[];
  /** What follows a replaced signal and someone has to look at. */
  attention: string[];
}

const STEP_OF: Record<string, StepId> = { rate: 2, 'rate-faster': 2, 'specified-delay': 2, 'bus-load': 2, latency: 2, 'delay-unlimited': 2 };

export function reviewRate(p: Project, d: RateDraft): RateReview {
  const problems = problemsByStep(p, d);
  const wrong = ([1, 2] as const).flatMap((step) => problems[step].map((problem) => ({ step: step as StepId, problem })));
  const { next, impact } = answerOf(p, d);
  const candidate = wrong.length ? p : candidateOf(p, d);
  const s = signalById(p, d.signalId);
  const hz = proposedHz(d);
  const effect = effectOf(p, next, (f: Finding) => STEP_OF[f.rule]);
  const said = new Set(effect.added.map(({ finding: f }) => `${f.item}: ${f.text}`));
  const form = s && { ...formOf(s), rateHz: d.rate.trim() };
  const framed = withFrames(p, d);
  const swap = !wrong.length && d.requirement && form && fixedFor(p, s.id, form) ? replacementOf(framed, s.id, form) : undefined;
  return {
    ...effect, items: compareDesigns(p, candidate), candidate, next, impact,
    blocking: [...wrong, ...problems[3].map((problem) => ({ step: 2 as StepId, problem }))],
    ...(swap ? { newId: swap.id } : {}),
    shared: [...new Set(placesOf(p, d.signalId).places.flatMap((x) => (d.frames[x.frame.id] !== undefined && x.reach && x.reach.uses.transmissions.length > 1 && meantFor(x.reach, isOnly(d, x.frame.id)) === 'definition' ? [`${x.reach.definition}: ${reachText(x.reach.uses)}`] : [])))],
    attention: swap?.attention.filter((x) => !said.has(x)) ?? [],
    changes: [
      ...(d.requirement && s ? [{ record: `${s.name} (${s.id})`, field: 'Rate it needs', before: s.rateHz === undefined ? 'Not set' : `${s.rateHz} Hz`, after: `${hz} Hz${swap ? `, in the new signal ${swap.id}` : ''}` }] : []),
      ...placesOf(p, d.signalId).places.flatMap((x, _i, places) => { const to = nextHz(d, places, x); return to === undefined || to === x.frame.rateHz ? [] : [{ record: `${x.at} (${x.frame.id})`, field: x.reach ? (meantFor(x.reach, isOnly(d, x.frame.id)) === 'installation' && !changedWith(d, places, x) ? `Frame rate, for ${x.reach.lru} only` : `Frame rate, in ${x.reach.definition}`) : 'Frame rate', before: `${x.frame.rateHz} Hz`, after: `${to} Hz` }]; }),
    ],
  };
}

/** The changed project, or why the draft cannot be applied to the project as it is now. */
export const applyRate = (same: boolean, p: Project, d: RateDraft, accepted?: string): Applied => applyReviewed(same, () => reviewRate(p, d), accepted);

/** The signal the draft is about, by the ID it has in this project. */
export const signalNow = (p: Project, id: string): Signal | undefined => { const s = signalById(p, id); return s?.retiredBy ? signalById(p, s.retiredBy) : s; };

/** Whether what was applied is still there. */
export function rateIsIn(p: Project, d: RateDraft): boolean {
  const frames = new Map(p.realizations.flatMap((r) => r.frames.map((f) => [f.id, f.rateHz])));
  return (!d.requirement || signalNow(p, d.signalId)?.rateHz === proposedHz(d)) && Object.keys(d.frames).every((id) => frames.get(id) === frameHz(d, id));
}

/** Moves a draft to another version of the same project. */
export function rebaseRate(p: Project, d: RateDraft): { draft: RateDraft; notes: string[] } {
  const notes: string[] = [];
  const now = signalNow(p, d.signalId);
  const signalId = now?.id ?? d.signalId;
  if (signalId !== d.signalId) notes.push(`${d.signalId} was replaced by ${signalId} in the meantime. The draft is about ${signalId} now.`);
  const { places } = placesOf(p, signalId);
  const gone = Object.keys(d.frames).filter((id) => !places.some((x) => x.frame.id === id));
  if (gone.length) notes.push(`${plural(gone.length, 'frame')} that you chose no longer ${gone.length === 1 ? 'carries' : 'carry'} the signal: ${gone.join(', ')}. ${gone.length === 1 ? 'It is' : 'They are'} left out.`);
  return { draft: { ...d, signalId, frames: Object.fromEntries(Object.entries(d.frames).filter(([id]) => !gone.includes(id))), ...(d.only ? { only: d.only.filter((id) => !gone.includes(id)) } : {}), ...(d.ref ? { ref: { ...d.ref, signal: signalId } } : {}) }, notes };
}
