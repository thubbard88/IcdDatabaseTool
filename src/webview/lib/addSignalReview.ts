import type { Project, Signal } from '../model/types';
import { allReceivers, draftPublishers, emptyMessage, emptySignal, freshId, messageIdOf, messageProblems, signalIdOf, signalProblems, type Problem } from './addSignal';
import { usedIds } from './usedIds';
import { candidateOf, encodingBasis, framesProblems, nextFrameId, type Draft } from './addSignalFrames';
import { checkRoutes, routeProblems, type RouteCheck } from './addSignalRoutes';
import { busLoad } from './busLoad';
import { compareDesigns, type ChangedItem } from './changes';
import { runChecks, type Finding, type Unassessed } from './checks';
import { hasDelay, type ReceiverDelay } from './endToEndDelay';
import { busByName, deviceById, messageById, publishersOf, receiversOn, signalById } from './routing';
import { missingParts } from './targets';
import { timingPaths, untimed } from './timing';

/** Step 5, and what holds the five steps together: which are done, what is stale, and the one edit at the end. */

export type StepId = 1 | 2 | 3 | 4 | 5;
export const STEPS: { id: StepId; label: string }[] = [
  { id: 1, label: 'Logical signal' }, { id: 2, label: 'Message and LRUs' }, { id: 3, label: 'Physical check' }, { id: 4, label: 'Frame assignment' }, { id: 5, label: 'Review' },
];

export function newDraft(p: Project, messageId?: string): Draft {
  const m = messageId ? messageById(p, messageId) : undefined;
  return {
    ids: { signal: freshId(p, 'signals'), message: freshId(p, 'messages') },
    signal: emptySignal(),
    message: m ? { ...emptyMessage(), ...existingMessage(p, m.id) } : emptyMessage(),
    staged: [], routes: {}, assignments: {},
  };
}

/** Choosing a message that exists starts from the roles it has. */
export function existingMessage(p: Project, id: string) {
  const m = messageById(p, id);
  const pubs = m ? publishersOf(p, m) : [];
  return {
    mode: 'existing' as const, existing: id, publisher: pubs.length === 1 ? pubs[0] : '',
    receivers: m ? p.devices.filter((d) => p.roles[id]?.[d.id] === 'S').map((d) => d.id) : [], accepted: undefined,
  };
}

/** Problems of each step, against the project given. */
export function problemsByStep(base: Project, d: Draft, check: RouteCheck = checkRoutes(base, d)): Record<1 | 2 | 3 | 4, Problem[]> {
  return { 1: signalProblems(base, d), 2: messageProblems(base, d), 3: routeProblems(base, d, check), 4: framesProblems(base, d, check) };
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

export type Confirmed = Partial<Record<StepId, Record<string, string>>>;
export const confirm = (base: Project, d: Draft, step: StepId, so: Confirmed): Confirmed => ({ ...so, [step]: inputs(base, d, step, checkRoutes(base, d)) });

export interface StepState {
  /** Finished, and nothing it rests on has changed since. */
  done: boolean;
  /** Every step before it is finished. */
  open: boolean;
  /** What changed since the step was finished. */
  changed: string[];
}

export function stepStates(base: Project, d: Draft, so: Confirmed, check: RouteCheck = checkRoutes(base, d), problems = problemsByStep(base, d, check)): Record<StepId, StepState> {
  const out = {} as Record<StepId, StepState>;
  let open = true;
  for (const { id } of STEPS) {
    const was = so[id];
    const now = was && inputs(base, d, id, check);
    const changed = was ? Object.keys(now!).filter((k) => now![k] !== was[k]) : [];
    const done: boolean = id !== 5 && open && !!was && !changed.length && !problems[id].length;
    out[id] = { done, open, changed };
    open = open && done;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Review

export interface Affected {
  key: string;
  label: string;
  before?: ReceiverDelay;
  after?: ReceiverDelay;
}

export interface Followup {
  finding: Finding;
  /** Step of the draft where it is mended. */
  step?: StepId;
  /** The first record it is about that is in the project now, and so can be opened. */
  target?: Finding['targets'][number];
  /** The error the project had already about the same message and LRU, when this only restates it. */
  was?: Finding;
}

export interface Review {
  candidate: Project;
  check: RouteCheck;
  signal?: Signal;
  items: ChangedItem[];
  /** The draft cannot be applied while there are any. */
  blocking: { step: StepId; problem: Problem }[];
  added: Followup[];
  resolved: Finding[];
  /** Findings the project had already, that this does not change. */
  existing: number;
  unassessed: Unassessed[];
  loads: { bus: string; before: number; after: number; limit?: number }[];
  /** The new signal at each receiver and bus. No result where the delay cannot be worked out. */
  delays: { receiver: string; bus: string; result?: ReceiverDelay; why?: string }[];
  affected: Affected[];
  /** LRUs that handle the signal and have no software variable for it. */
  unmapped: string[];
  /** Set when errors are left that someone has to accept knowingly. */
  evidence?: string;
}

const STEP_OF: Record<string, StepId> = {
  'unique-signal': 1, reference: 2, interface: 3, 'lone-device': 3, overlap: 4, payload: 4, encoding: 4, address: 4, 'address-reused': 4, rate: 4, 'rate-faster': 4,
  membership: 4, 'not-carried': 3, 'bus-load': 4, latency: 4, 'specified-delay': 4, 'delay-unlimited': 4,
};
const stepOf = (f: Finding): StepId | undefined => STEP_OF[f.rule] ?? (f.rule.startsWith('routing-') ? (/publisher$|publishers$|subscriber$/.test(f.rule) ? 2 : 3) : undefined);
/** A route keeps its subject when the reason it does not work changes, for example from not wired to not assigned. */
const routeSubject = (f: Finding) => (f.rule.startsWith('routing-') ? f.id.slice(f.rule.length + 1) : undefined);
const delayKey = (r: ReceiverDelay) => [r.path.realization.id, r.path.frame.id, r.path.signal.id, r.receiver].join('|');

const gapOf = (u: Unassessed) => u.gap ?? `${u.item}|${u.text}`;
/**
 * What is not judged now, but was judged or absent before. One that was open already is not new because its text now lists or counts the
 * signal being added too, or gives another figure. It is when any other signal joins it.
 */
export function newlyOpen(was: Unassessed[], now: Unassessed[], adding: string | undefined): Unassessed[] {
  const had = new Map<string, Set<string>>();
  for (const u of was) had.set(gapOf(u), new Set([...(had.get(gapOf(u)) ?? []), ...(u.covers ?? [])]));
  return now.filter((u) => {
    const before = had.get(gapOf(u));
    return !before || u.covers?.some((x) => x !== adding && !before.has(x));
  });
}

export function reviewOf(base: Project, d: Draft): Review {
  const check = checkRoutes(base, d);
  const problems = problemsByStep(base, d, check);
  const candidate = candidateOf(base, d, check);
  const id = signalIdOf(d);
  const signal = signalById(candidate, id);
  const message = messageById(candidate, messageIdOf(d));
  const [was, now] = [runChecks(base), runChecks(candidate)];
  const known = new Map(was.findings.map((f) => [f.id, f.evidence]));
  const left = new Set(now.findings.map((f) => f.id));
  const added = now.findings.filter((f) => known.get(f.id) !== f.evidence).map((finding): Followup => ({
    // The route of another message is not part of this draft, so no step mends it.
    finding, step: routeSubject(finding) && finding.item !== message?.name ? undefined : stepOf(finding),
    target: finding.targets.find((t) => (t.param || t.target) && !missingParts(base, t).length),
    was: routeSubject(finding) ? was.findings.find((f) => f.level === 'Error' && routeSubject(f) === routeSubject(finding)) : undefined,
  }));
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
  const errors = added.filter((x) => x.finding.level === 'Error' && !x.was);
  const users = [...draftPublishers(base, d), ...allReceivers(base, d)];
  return {
    candidate, check, signal, added, affected, delays,
    items: compareDesigns(base, candidate),
    blocking: ([1, 2, 3, 4] as const).flatMap((step) => problems[step].map((problem) => ({ step, problem }))),
    resolved: was.findings.filter((f) => !left.has(f.id) && !added.some((x) => x.was === f)),
    existing: now.findings.length - added.length,
    unassessed: newlyOpen(was.unassessed, now.unassessed, signal?.name),
    loads: candidate.buses.filter((b) => b.bitRate && check.buses.includes(b.name)).map((b) => {
      const prior = busByName(base, b.name);
      return { bus: b.name, before: prior ? busLoad(base, prior).pct : 0, after: busLoad(candidate, b).pct, ...(b.loadLimitPct !== undefined ? { limit: b.loadLimitPct } : {}) };
    }),
    unmapped: users.filter((x) => deviceById(candidate, x) && !candidate.mappings.some((m) => m.device === x && m.signalId === id && m.variable)),
    ...(errors.length ? { evidence: JSON.stringify(errors.map((x) => [x.finding.id, x.finding.evidence])) } : {}),
  };
}

export type Refusal = 'changed' | 'blocked' | 'unaccepted';
export type Applied = { ok: true; project: Project } | { ok: false; why: Refusal; text: string };

/**
 * The changed project, worked out again from the project as it is at this
 * moment; or why the draft cannot be applied to it. Never edits anything.
 */
export function applyDraft(live: Project, base: Project, d: Draft, accepted?: string): Applied {
  if (live !== base) return { ok: false, why: 'changed', text: 'The project changed after this draft was checked. Nothing was applied. Check the draft against the project as it is now.' };
  const r = reviewOf(live, d);
  if (r.blocking.length) return { ok: false, why: 'blocked', text: `Nothing was applied. ${r.blocking[0].problem.text}` };
  if (r.evidence && r.evidence !== accepted) return { ok: false, why: 'unaccepted', text: 'Nothing was applied. Confirm the open errors first.' };
  return { ok: true, project: r.candidate };
}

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
