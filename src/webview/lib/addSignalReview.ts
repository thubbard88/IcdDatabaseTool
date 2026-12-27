import type { Project, Signal } from '../../core/model/types';
import { allReceivers, draftPublishers, emptyMessage, emptySignal, freshId, messageIdOf, messageProblems, signalIdOf, signalProblems, type Problem } from './addSignal';
import { draftId, usedIds } from '../../core/usedIds';
import { candidateOf, encodingBasis, framesProblems, nextFrameId, type Draft } from './addSignalFrames';
import { checkRoutes, routeProblems, type RouteCheck } from './addSignalRoutes';
import { busLoad } from '../../core/busLoad';
import type { Finding } from '../../core/checks';
import { hasDelay, type ReceiverDelay } from '../../core/endToEndDelay';
import { userOf, withoutVariable } from '../../core/signalCatalogue';
import { withStaged } from '../../core/hardware';
import { effectOf, newlyOpen, routeSubject, type Effect } from './guided/review';
import { applyReviewed, statesOf, type Applied, type Confirmed as ConfirmedSteps, type Step, type StepState } from './guided/steps';
import { busByName, messageById, publishersOf, receiversOn, signalById, subscribersOf } from '../../core/routing';
import { timingPaths, untimed } from '../../core/timing';
import { withoutUnavailable } from '../../core/subscribeGuard';

/** Step 5, and what holds the five steps together: which are done, what is stale, and the one edit at the end. */

export type StepId = 1 | 2 | 3 | 4 | 5;
export const STEPS: Step<StepId>[] = [
  { id: 1, label: 'Logical signal' }, { id: 2, label: 'Message and LRUs' }, { id: 3, label: 'Physical check' }, { id: 4, label: 'Frame assignment' }, { id: 5, label: 'Review' },
];

/** The message to start from, by its ID, or `alone` for the definition and nothing else. */
export type SignalStart = string | { alone: true };
export const stepsOf = (d: Draft) => (d.alone ? STEPS.filter((x) => x.id === 1 || x.id === 5) : STEPS);

export function newDraft(p: Project, how?: SignalStart): Draft {
  const messageId = typeof how === 'string' ? how : undefined;
  const m = messageId ? messageById(p, messageId) : undefined;
  return {
    ids: { signal: draftId(p, 'signals'), message: draftId(p, 'messages') },
    // From a message the wish is a signal of the catalogue, so step 1 opens on that choice (issue 381).
    signal: { ...emptySignal(), ...(m ? { mode: 'reuse' as const } : {}) },
    message: m ? { ...emptyMessage(), ...existingMessage(p, m.id) } : emptyMessage(),
    staged: [], routes: {}, assignments: {}, ...(typeof how === 'object' ? { alone: true as const } : {}),
  };
}

/** Choosing a message that exists starts from the roles it has. */
export function existingMessage(p: Project, id: string) {
  const m = messageById(p, id);
  const pubs = m ? publishersOf(p, m) : [];
  return {
    mode: 'existing' as const, existing: id, publisher: pubs.length === 1 ? pubs[0] : '',
    receivers: m ? subscribersOf(p, m) : [], accepted: undefined,
  };
}

/** The project step 2 chooses from: with the subsystems that came with an LRU defined for this draft. */
export const withSubsystems = (base: Project, d: Draft): Project => (d.staged.some((e) => e.kind === 'subsystem') ? { ...base, subsystems: withStaged(base, d.staged).project.subsystems } : base);

/** Problems of each step, against the project given. */
export function problemsByStep(base: Project, d: Draft, check: RouteCheck = checkRoutes(base, d)): Record<1 | 2 | 3 | 4, Problem[]> {
  if (d.alone) return { 1: signalProblems(base, d), 2: [], 3: [], 4: [] };
  return { 1: signalProblems(base, d), 2: messageProblems(withSubsystems(base, d), d), 3: routeProblems(base, d, check), 4: framesProblems(base, d, check) };
}

/** What each step was decided on: a name for the reader, and the value at that moment. */
function inputs(base: Project, d: Draft, step: StepId, check: RouteCheck): Record<string, string> {
  const s = signalById(check.project, signalIdOf(d));
  const all: Record<string, string> = {};
  if (step >= 2) all['the signal'] = signalIdOf(d);
  if (step >= 3) {
    all['the message'] = messageIdOf(d);
    all['the publisher'] = draftPublishers(base, d).join();
    all['the receivers'] = allReceivers(base, d).join();
  }
  if (step >= 4) {
    all['the signal’s type, range or resolution'] = encodingBasis(s);
    all['the update rate'] = JSON.stringify([s?.rateHz, s?.onChange]);
    all['the specified delay'] = String(s?.latencyMs);
    all['the end-to-end limit'] = String(s?.endToEndMs);
    all['the chosen buses'] = check.buses.join();
    all['the bus settings'] = JSON.stringify(check.buses.map((b) => busByName(check.project, b)?.settings));
  }
  return all;
}

export type Confirmed = ConfirmedSteps<StepId>;
export const confirm = (base: Project, d: Draft, step: StepId, so: Confirmed): Confirmed => ({ ...so, [step]: inputs(base, d, step, checkRoutes(base, d)) });

export const stepStates = (base: Project, d: Draft, so: Confirmed, check: RouteCheck = checkRoutes(base, d), problems = problemsByStep(base, d, check)): Record<StepId, StepState> =>
  statesOf(stepsOf(d), so, (step) => inputs(base, d, step, check), problems);

// ---------------------------------------------------------------------------
// Review

export interface Affected {
  key: string;
  label: string;
  before?: ReceiverDelay;
  after?: ReceiverDelay;
}

export interface Review extends Effect<StepId> {
  candidate: Project;
  check: RouteCheck;
  signal?: Signal;
  /** The draft cannot be applied while there are any. */
  blocking: { step: StepId; problem: Problem }[];
  loads: { bus: string; before: number; after: number; limit?: number }[];
  /** The new signal at each receiver and bus. No result where the delay cannot be worked out. */
  delays: { receiver: string; bus: string; result?: ReceiverDelay; why?: string }[];
  affected: Affected[];
  /** LRUs that handle the signal and have no software variable for it. One that reads it from several sources is named with each that lacks one. */
  unmapped: string[];
}

const STEP_OF: Record<string, StepId> = {
  'unique-signal': 1, reference: 2, interface: 3, 'lone-device': 3, overlap: 4, payload: 4, encoding: 4, address: 4, 'address-reused': 4, rate: 4, 'rate-faster': 4,
  membership: 4, 'not-carried': 3, 'bus-load': 4, latency: 4, 'specified-delay': 4, 'delay-unlimited': 4,
};
const stepOf = (f: Finding): StepId | undefined => STEP_OF[f.rule] ?? (f.rule.startsWith('routing-') ? (/publisher$|publishers$|subscriber$/.test(f.rule) ? 2 : 3) : undefined);
const delayKey = (r: ReceiverDelay) => [r.path.realization.id, r.path.frame.id, r.path.signal.id, r.receiver].join('|');

export { newlyOpen };

export function reviewOf(base: Project, d: Draft): Review {
  const check = checkRoutes(base, d);
  const problems = problemsByStep(base, d, check);
  const { project: candidate, left } = withoutUnavailable(base, candidateOf(base, d, check));
  const id = signalIdOf(d);
  const signal = signalById(candidate, id);
  const message = messageById(candidate, messageIdOf(d));
  // The route of another message is not part of this draft, so no step mends it.
  const effect = effectOf(base, candidate, (f) => (routeSubject(f) && routeSubject(f)!.split('/')[0] !== message?.id ? undefined : stepOf(f)), signal?.name);
  const [before, after] = [base, candidate].map((p) => timingPaths(p).flatMap((x) => x.results));
  const old = new Map(before.map((r) => [delayKey(r), r]));
  const fresh = new Map(after.map((r) => [delayKey(r), r]));
  const affected = [...new Set([...old.keys(), ...fresh.keys()])].flatMap((key): Affected[] => {
    const [a, b] = [old.get(key), fresh.get(key)];
    const r = (b ?? a)!;
    if (r.path.signal.id === id && !a) return [];
    return a?.status === b?.status && a?.knownDelayMs === b?.knownDelayMs && a?.limitMs === b?.limitMs ? [] : [{ key, label: `${r.path.signal.name} to ${r.receiver} on ${r.path.bus.name}`, before: a, after: b }];
  });

  const skipped = untimed(candidate);
  const delays = check.buses.flatMap((bus) => {
    const reached = message ? receiversOn(candidate, message, bus) : [];
    return check.routes.filter((r) => r.chosen.includes(bus) || reached.includes(r.receiver)).map((r) => {
      const result = after.find((x) => x.path.signal.id === id && x.path.bus.name === bus && x.receiver === r.receiver);
      const why = result ? undefined : !signal || !hasDelay(signal) ? 'No specified delay is set, so the delay is not worked out.' : skipped.find((x) => x.signal.id === id && x.realization.bus === bus)?.reason.concat('.') ?? 'It is not delivered here yet.';
      return { receiver: r.receiver, bus, result, why };
    });
  });
  return {
    ...effect, left, candidate, check, signal, affected, delays,
    blocking: ([1, 2, 3, 4] as const).flatMap((step) => problems[step].map((problem) => ({ step, problem }))),
    loads: candidate.buses.filter((b) => b.bitRate && check.buses.includes(b.name)).map((b) => {
      const prior = busByName(base, b.name);
      return { bus: b.name, before: prior ? busLoad(base, prior).pct : 0, after: busLoad(candidate, b).pct, ...(b.loadLimitPct !== undefined ? { limit: b.loadLimitPct } : {}) };
    }),
    unmapped: message ? withoutVariable(candidate, message.id, id).map(userOf) : [],
  };
}

/** The changed project, or why the draft cannot be applied to the project as it is now. */
export const applyDraft = (live: Project, base: Project, d: Draft, accepted?: string): Applied => applyReviewed(live === base, () => reviewOf(live, d), accepted);

/**
 * Moves a draft to another version of the same project. What was entered stays.
 * An ID given to someone else in the meantime is replaced by a new one.
 */
export function rebase(p: Project, d: Draft): { draft: Draft; notes: string[] } {
  const notes: string[] = [];
  const ids = { ...d.ids };
  // Added and removed again counts too: the ID then stands for that record.
  const used = usedIds(p);
  const renew = (key: keyof Draft['ids'], kind: 'signals' | 'messages') => {
    if (!used.has(d.ids[key])) return;
    ids[key] = freshId(p, kind);
    notes.push(`${d.ids[key]} was taken in the meantime. The ${key} is now ${ids[key]}.`);
  };
  renew('signal', 'signals');
  renew('message', 'messages');
  const mine = messageIdOf({ ...d, ids });
  const assignments: Draft['assignments'] = {};
  for (const [bus, a] of Object.entries(d.assignments)) {
    const r = p.realizations.find((x) => x.id === a.realizationId);
    const here = p.realizations.find((x) => x.messageId === mine && x.bus === bus && !x.example);
    // The frame it was meant for, or the ID it was to get, may now be someone else's.
    const clash = a.newFrame && ((r && r !== here) || r?.frames.some((f) => f.id === a.frameId) || (here && here.id !== a.realizationId));
    if (!clash) { assignments[bus] = a; continue; }
    const realizationId = here?.id ?? freshId(p, 'realizations', Object.values(assignments).map((x) => x.realizationId));
    const frameId = nextFrameId(p, realizationId);
    assignments[bus] = { ...a, realizationId, frameId };
    notes.push(`The new frame on ${bus} is now ${frameId}.`);
  }
  return { draft: { ...d, ids, assignments }, notes };
}

export const loadText = (pct: number) => `${pct.toFixed(2)}%`;
