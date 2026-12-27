import type { Project } from '../../core/model/types';
import { emptyMessage, emptySignal, freshId, newMessageProblems, readRequirements, withLogical, type MessageForm } from './addSignal';
import { encodingBasis, type Draft as SignalDraft } from './addSignalFrames';
import { checkRoutes, routeProblems, type RouteCheck } from './addSignalRoutes';
import { buildPlan, fitPlan, newRealizationId, proposePlan, renamePlan, type Made, type Plan } from './addMessagePlan';
import type { Finding } from '../../core/checks';
import { generateHeader, type Definition } from '../../core/codegen';
import { requiredDeliveries, type SignalDelivery } from '../../core/deliveries';
import { editDefinition } from '../../core/designEdits';
import { designImpact, type DesignImpact } from '../../core/designImpact';
import { unstage, withStaged, type StagedEdit } from '../../core/hardware';
import { effectOf, type Effect } from './guided/review';
import { applyReviewed, statesOf, type Applied, type Confirmed, type Problem, type Step, type StepState } from './guided/steps';
import type { Made as HandedBack } from './guided/session';
import { busByName, deviceById, messageById, signalById } from '../../core/routing';
import { draftId, usedIds } from '../../core/usedIds';
import { DELIVERY_VERDICT, worstVerdict, type Verdict } from '../../core/verdict';
import { withoutUnavailable } from '../../core/subscribeGuard';

/**
 * The draft behind Messages, Add message: a logical message, and
 * the frames that carry it on each bus. The logical message can be applied
 * without them. It is then without a frame yet, and is called that: only what every
 * receiver gets is a complete mapping.
 */

export type StepId = 1 | 2 | 3 | 4;
export const STEPS: Step<StepId>[] = [{ id: 1, label: 'Message and signals' }, { id: 2, label: 'LRUs and route' }, { id: 3, label: 'Frames' }, { id: 4, label: 'Review' }];

export interface MessageDraft extends Pick<MessageForm, 'name' | 'description' | 'requirements' | 'subsystem' | 'newSubsystem' | 'publisher' | 'receivers'> {
  /** Message.id, chosen once when the draft is started. */
  id: string;
  /** Signal.id of each, in order. One that is defined in this draft is among the staged definitions too. */
  signals: string[];
  /** Hardware and signals that were missing. */
  staged: StagedEdit[];
  /** Buses chosen for each receiver. One left out follows the proposal. */
  routes: Record<string, string[]>;
  /** Receivers that are knowingly left without a route. */
  later: string[];
  /** The bus this was started from, proposed before others. */
  prefer?: string;
  /** By bus. One for a bus that is not chosen any more is kept, and not used. */
  plans: Record<string, Plan>;
}

/** What a draft can start with. */
export interface MessageStart { bus?: string; publisher?: string }

export function newMessage(p: Project, { bus, publisher }: MessageStart = {}): MessageDraft {
  return {
    id: draftId(p, 'messages'), name: '', description: '', requirements: '', subsystem: '', newSubsystem: '', signals: [],
    publisher: publisher && deviceById(p, publisher) ? publisher : '', receivers: [], staged: [], routes: {}, later: [], ...(bus ? { prefer: bus } : {}), plans: {},
  };
}

export const nameOfMessage = (d: MessageDraft) => d.name.trim();
/** The project with what the draft has staged, but without the message. */
export const stagedIn = (base: Project, d: MessageDraft): Project => withStaged(base, d.staged).project;

/** The draft as Add Signal would have it for one of its signals, once the message is there. */
export const asSignalDraft = (d: MessageDraft, signalId: string, mode: MessageForm['mode'] = 'existing'): SignalDraft => ({
  ids: { signal: signalId, message: d.id }, signal: { ...emptySignal(), mode: 'reuse', reuse: signalId },
  message: {
    ...emptyMessage(), mode, existing: d.id, name: d.name, description: d.description, requirements: d.requirements, subsystem: d.subsystem, newSubsystem: d.newSubsystem, publisher: d.publisher, receivers: d.receivers,
  },
  staged: [], routes: d.routes, ...(d.prefer ? { prefer: d.prefer } : {}), assignments: {},
});

/** The project with the message, its signals and roles. `p` has the staged definitions. */
function withMessage(p: Project, d: MessageDraft): Project {
  const signalIds = d.signals.filter((id) => signalById(p, id));
  if (!signalIds.length) return p;
  return editDefinition(withLogical(p, asSignalDraft(d, signalIds[0], 'new')), d.id, (m) => ({ ...m, signalIds }));
}

/** Whether the publisher reaches each receiver. `project` has the message in it, but no frame. */
export function checkMessage(base: Project, d: MessageDraft): RouteCheck {
  const { project, problems } = withStaged(base, d.staged);
  return { ...checkRoutes(withMessage(project, d), asSignalDraft(d, d.signals[0] ?? ''), base), staged: problems };
}

/** Receivers without a route that were left so on purpose. */
export const leftOpen = (d: MessageDraft, check: RouteCheck): string[] => check.routes.filter((r) => !r.chosen.length && d.later.includes(r.receiver) && deviceById(check.project, r.receiver)).map((r) => r.receiver);

export interface Mapped { project: Project; frames: Made[]; problems: Problem[] }
/** The candidate: everything in the draft, with the frames on each chosen bus. */
export function mapMessage(d: MessageDraft, check: RouteCheck): Mapped {
  return check.buses.reduce<Mapped>((so, bus) => {
    if (!d.plans[bus]) return { ...so, problems: [...so.problems, { text: `Lay out the message on ${bus}.` }] };
    const got = buildPlan(so.project, (id) => asSignalDraft(d, id), bus, d.plans[bus]);
    const open = d.signals.filter((id) => signalById(check.project, id) && !d.plans[bus].fields.some((f) => f.signalId === id))
      .map((id): Problem => ({ field: `${bus}-${id}-frameId`, text: `Choose a frame on ${bus} for ${signalById(check.project, id)!.name}, or leave it out.` }));
    return { project: got.project, frames: [...so.frames, ...got.frames], problems: [...so.problems, ...open, ...got.problems] };
  }, { project: check.project, frames: [], problems: [] });
}

/** Adds a layout for every bus that has none, and one for each signal that came later. What was entered stays. */
export function withPlans(base: Project, d: MessageDraft, check: RouteCheck = checkMessage(base, d)): MessageDraft {
  let { plans } = d;
  for (const bus of check.buses) {
    const own = plans[bus];
    const plan = own ? fitPlan(check.project, d.id, bus, own) : proposePlan(check.project, d.id, bus, newRealizationId(check.project, plans));
    if (plan !== own) plans = { ...plans, [bus]: plan };
  }
  return plans === d.plans ? d : { ...d, plans };
}

// ---------------------------------------------------------------------------
// Checking

function signalProblems(p: Project, d: MessageDraft): Problem[] {
  if (!d.signals.length) return [{ field: 'signals', text: 'Choose at least one signal.' }];
  return d.signals.flatMap((id): Problem[] => {
    const s = signalById(p, id);
    // One that is staged and does not fit is said so there.
    if (!s) return d.staged.some((e) => e.kind === 'signal' && e.signal.id === id) ? [] : [{ field: 'signals', text: `${id} is no longer in the catalogue. Take it out of the message.` }];
    return s.retiredBy ? [{ field: 'signals', text: `${s.name} is retired and replaced by ${s.retiredBy}. Use ${s.retiredBy} instead.` }] : [];
  });
}

function roleProblems(p: Project, d: MessageDraft): Problem[] {
  const out: Problem[] = [];
  if (!d.publisher) out.push({ field: 'publisher', text: 'Choose the LRU that publishes it.' });
  else if (!deviceById(p, d.publisher)) out.push({ field: 'publisher', text: `${d.publisher} is not in the project yet. Define it, or choose another LRU.` });
  if (!d.receivers.length) out.push({ field: 'receivers', text: 'Choose at least one receiving LRU.' });
  if (d.receivers.includes(d.publisher)) out.push({ field: 'receivers', text: `${d.publisher} publishes the message, so it cannot also receive it.` });
  return out;
}

export function problemsByStep(base: Project, d: MessageDraft, check: RouteCheck = checkMessage(base, d), mapped: Mapped = mapMessage(d, check)): Record<1 | 2 | 3, Problem[]> {
  const hardware = stagedIn(base, d);
  const stale = check.staged.map((x): Problem & { signal: boolean } => ({ field: `staged-${x.index}`, text: `A staged definition no longer fits: ${x.text}`, signal: d.staged[x.index].kind === 'signal' }));
  const plain = (signal: boolean) => stale.filter((x) => x.signal === signal).map(({ field, text }) => ({ field, text }));
  const refs = readRequirements(d.requirements).map((r) => r.id);
  const open = new Set(leftOpen(d, check).map((r) => `route-${r}`));
  const roles = roleProblems(hardware, d);
  return {
    1: [
      ...newMessageProblems(hardware, d, d.id), ...(new Set(refs).size < refs.length ? [{ field: 'requirements', text: 'A requirement is listed twice.' }] : []),
      ...signalProblems(hardware, d), ...plain(true),
    ],
    2: [...roles, ...plain(false), ...(d.publisher ? routeProblems(base, asSignalDraft(d, d.signals[0] ?? ''), { ...check, staged: [] }).filter((x) => !open.has(x.field ?? '')) : [])],
    3: mapped.problems,
  };
}

function inputs(d: MessageDraft, step: StepId, check: RouteCheck): Record<string, string> {
  if (step < 3) return {};
  const signals = d.signals.map((id) => signalById(check.project, id));
  return {
    'the signals': d.signals.join(), 'the publisher': d.publisher, 'the chosen buses': check.buses.join(),
    'the type, range or resolution of a signal': JSON.stringify(signals.map(encodingBasis)), 'the rate a signal needs': JSON.stringify(signals.map((s) => [s?.rateHz, s?.onChange])),
    'the bus settings': JSON.stringify(check.buses.map((b) => busByName(check.project, b)?.settings)),
  };
}
export const confirmMessage = (base: Project, d: MessageDraft, step: StepId, so: Confirmed<StepId>): Confirmed<StepId> => ({ ...so, [step]: inputs(d, step, checkMessage(base, d)) });
export const messageStates = (base: Project, d: MessageDraft, so: Confirmed<StepId>, check: RouteCheck = checkMessage(base, d), problems = problemsByStep(base, d, check)): Record<StepId, StepState> =>
  statesOf(STEPS, so, (step) => inputs(d, step, check), problems);

// ---------------------------------------------------------------------------
// How far the message is mapped

export interface Mapping {
  /** 'logical' while nothing arrives, 'complete' only when each signal has a route to each receiver. */
  state: 'logical' | 'partial' | 'complete';
  deliveries: SignalDelivery[];
  /** Deliveries that a frame brings to the receiver. */
  carried: number;
  /** For the end-to-end limits. Never better than its worst delivery. */
  verdict: Verdict;
}
export const isCarried = (x: SignalDelivery) => x.routes.length > 0;

export function mappingOf(p: Project, messageId: string): Mapping {
  const deliveries = requiredDeliveries(p).signals.filter((x) => x.message.id === messageId);
  const carried = deliveries.filter(isCarried).length;
  return { state: !carried ? 'logical' : carried < deliveries.length ? 'partial' : 'complete', deliveries, carried, verdict: worstVerdict(deliveries.map((x) => DELIVERY_VERDICT[x.state])) };
}
export const mappingText = (m: Mapping) => (m.state === 'complete' ? 'Mapping complete' : m.state === 'partial' ? 'Mapping incomplete' : 'Without a frame yet');

// ---------------------------------------------------------------------------
// Review

export interface MessageReview extends Effect<StepId> {
  candidate: Project;
  check: RouteCheck;
  /** The draft cannot be applied while there are any. */
  blocking: { step: StepId; problem: Problem }[];
  mapping: Mapping;
  impact: DesignImpact;
  frames: (Made & { header?: Definition })[];
}

const STEP_OF: Record<string, StepId> = {
  reference: 1, interface: 2, 'lone-device': 2, overlap: 3, payload: 3, encoding: 3, address: 3, 'address-reused': 3, rate: 3, 'rate-faster': 3, membership: 3, 'not-carried': 3, 'bus-load': 3, latency: 3, 'specified-delay': 3, 'delay-unlimited': 3,
};

/** The paths of the message itself first. */
function impactOn(before: Project, after: Project, id: string): DesignImpact {
  const impact = designImpact(before, after);
  const own = (x: DesignImpact['paths'][number]) => (x.after ?? x.before)!.path.realization.messageId === id;
  return { ...impact, paths: [...impact.paths.filter(own), ...impact.paths.filter((x) => !own(x))] };
}

export function reviewMessage(base: Project, d: MessageDraft): MessageReview {
  const check = checkMessage(base, d);
  const mapped = mapMessage(d, check);
  const problems = problemsByStep(base, d, check, mapped);
  const { project: candidate, left } = withoutUnavailable(base, mapped.project);
  const name = messageById(candidate, d.id)?.name;
  // The route of another message is not part of this draft, so no step mends it.
  const stepOf = (f: Finding): StepId | undefined => (f.rule.startsWith('routing-') ? (f.item === name ? 2 : undefined) : STEP_OF[f.rule]);
  const headers = new Map(check.buses.flatMap((b) => generateHeader(candidate, b, 'cpp', 'values').definitions.map((x) => [x.frameId, x] as const)));
  return {
    ...effectOf(base, candidate, stepOf), left, candidate, check,
    // What arrives is asked for every receiver that was chosen, also one whose subscription is left out.
    mapping: mappingOf(mapped.project, d.id),
    // A bus defined in the draft is there before too, with nothing on it.
    impact: impactOn(check.project, candidate, d.id),
    frames: mapped.frames.map((f) => ({ ...f, header: headers.get(f.plan.id) })),
    blocking: ([1, 2, 3] as const).flatMap((step) => problems[step].map((problem) => ({ step, problem }))),
  };
}

/** The changed project, or why the draft cannot be applied to the project as it is now. */
export const applyMessage = (same: boolean, base: Project, d: MessageDraft, accepted?: string): Applied => applyReviewed(same, () => reviewMessage(base, d), accepted);

// ---------------------------------------------------------------------------
// Changing the draft

const signalsOf = (edits: StagedEdit[]) => edits.flatMap((e) => (e.kind === 'signal' ? [e.signal.id] : []));
/** Takes a staged definition back. A signal that was defined here leaves the message with it. */
export function takeBack(base: Project, d: MessageDraft, index: number): MessageDraft {
  const staged = unstage(base, d.staged, index);
  const gone = signalsOf(d.staged).filter((id) => !signalsOf(staged).includes(id));
  return { ...d, staged, signals: d.signals.filter((id) => !gone.includes(id)) };
}

export const SIGNAL = 'signal';
/** Takes what another workflow made for this one. */
export function takeMade(d: MessageDraft, ask: string, { id, edits }: HandedBack): MessageDraft {
  const next = { ...d, staged: [...d.staged, ...edits] };
  if (ask === SIGNAL && !edits.some((e) => e.kind !== 'signal')) return { ...next, signals: [...new Set([...d.signals, id])] };
  // The LRU may have been given another name than the one it was asked for by.
  if (!edits.some((e) => e.kind === 'device' && e.id === id)) return next;
  return { ...next, publisher: d.publisher === ask ? id : d.publisher, receivers: d.receivers.map((x) => (x === ask ? id : x)) };
}

/** Moves a draft to another version of the same project. What was entered stays, under IDs that are still free. */
export function rebaseMessage(p: Project, d: MessageDraft): { draft: MessageDraft; notes: string[] } {
  const notes: string[] = [];
  const used = usedIds(p);
  let next = d;
  if (used.has(d.id)) {
    next = { ...next, id: freshId(p, 'messages') };
    notes.push(`${d.id} was taken in the meantime. The message is now ${next.id}.`);
  }
  for (const was of signalsOf(d.staged).filter((id) => used.has(id))) {
    const id = freshId(p, 'signals', signalsOf(next.staged));
    const to = (x: string) => (x === was ? id : x);
    next = {
      ...next, signals: next.signals.map(to), staged: next.staged.map((e) => (e.kind === 'signal' && e.signal.id === was ? { ...e, signal: { ...e.signal, id } } : e)),
      plans: Object.fromEntries(Object.entries(next.plans).map(([b, x]) => [b, { ...x, fields: x.fields.map((f) => ({ ...f, signalId: to(f.signalId) })) }])),
    };
    notes.push(`${was} was taken in the meantime. The new signal is now ${id}.`);
  }
  for (const [bus, plan] of Object.entries(next.plans)) {
    if (!used.has(plan.realizationId) && !plan.frames.some((f) => used.has(f.id))) continue;
    const renamed = renamePlan(p, plan, newRealizationId(p, next.plans));
    next = { ...next, plans: { ...next.plans, [bus]: renamed } };
    notes.push(`${plan.realizationId} was taken in the meantime. What carries the message on ${bus} is now ${renamed.realizationId}.`);
  }
  return { draft: next, notes };
}
