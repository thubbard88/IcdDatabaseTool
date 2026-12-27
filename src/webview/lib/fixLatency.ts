import type { Bus, Project } from '../../core/model/types';
import { estimateBasis, priorityOf } from '../../core/busBound';
import { frameGap, invalidInputs } from '../../core/busLoad';
import type { Finding } from '../../core/checks';
import { signalNow } from './changeRate';
import { partOf, plain, TERMS, type DelayPart } from '../../core/delayModel';
import { sendersOf, withRecordsOf } from '../../core/connections';
import { forReading } from '../../core/designEdits';
import { frameReach, meantFor, reachProblem, setFrameFor, type FrameReach } from '../../core/frameReach';
import { designImpact, movedTerms, type DesignImpact } from '../../core/designImpact';
import { receiverDelays, type ReceiverDelay } from '../../core/endToEndDelay';
import { addressProblem, addressTwins, frameAddress, frameName, frameProblem, parseAddress, setFrameAddress } from '../../core/frames';
import { effectOf, type Effect } from './guided/review';
import { applyReviewed, statesOf, type Applied, type Confirmed as ConfirmedSteps, type Problem, type Step, type StepState, type Verdict } from './guided/steps';
import { faultSentence, invalidInput, isPositive, limitFaults } from '../../core/inputFaults';
import { budgetOf, missingInputs, type BudgetInput } from '../../core/latencyBudget';
import { readNumber } from '../../core/newSignal';
import { addressWords, delayRule, valueOf, withBusTypes } from '../../core/protocols';
import { busByName, list, messageById, plural, realizationsOn, roleOf, signalById } from '../../core/routing';
import { DEFAULT_METHOD, methodChoice, methodLabel, samplingMethods, setDeviceSampling } from '../../core/sampling';
import { deliveriesOf } from '../../core/shared';
import { timingPaths } from '../../core/timing';
import { analogMoves, governs, inputChanges, type InputChange } from '../../core/timingCandidate';
import { findResult, refKey, type PathRef } from '../../core/timingSelection';
import { fromSource, messageText } from '../../core/sources';
import { STANDARD_RATES_HZ } from '../../core/timingWhatIf';
import { outcomeWords } from '../../core/verdict';

/**
 * Correcting one delivery that is late, or that cannot be judged. Only what the
 * delay model works with can be tried. The limit is never one of them.
 */

export type StepId = 1 | 2 | 3 | 4;
export const STEPS: Step<StepId>[] = [{ id: 1, label: 'Diagnosis' }, { id: 2, label: 'Correction' }, { id: 3, label: 'Comparison' }, { id: 4, label: 'Review' }];

/** What to change. Left empty, a value stays as it is. */
export interface Correction {
  /** Rate at which the receiver reads, in Hz, as typed. */
  receiverHz: string;
  /** SamplingMethod.id */
  method: string;
  /** The ID of the frame, where that decides which frame goes first. */
  address: string;
  /** The ID is for this LRU only, and not for everyone who sends the message. */
  only?: true;
}
export interface FixDraft extends Correction {
  ref?: PathRef;
  /** The path that is broken down in the comparison. */
  shown?: PathRef;
  /** Left to set something that is missing. */
  away?: true;
}
export interface FixStart { ref?: PathRef }

const NOTHING: Correction = { receiverHz: '', method: '', address: '' };
export const newFix = (_p: Project, how: FixStart = {}): FixDraft => ({ ...NOTHING, ...(how.ref ? { ref: how.ref } : {}) });
export const isChosen = (c: Correction) => !!(c.receiverHz.trim() || c.method || c.address.trim());

/** What is known of the path now. */
export interface Diagnosis {
  /** "[Mach] to FCC-A on CAN-A" */
  label: string;
  /** Absent when no delay can be worked out. */
  result?: ReceiverDelay;
  /** What has to be set or corrected first, with where. */
  missing: { text: string; edit?: BudgetInput['edit'] }[];
  /** The path is not there, or there is nothing to hold it against. */
  problem?: string;
}

const partsOf = (p: Project, ref: PathRef) => {
  const realization = p.realizations.find((r) => r.id === ref.realization);
  const frame = realization?.frames.find((f) => f.id === ref.frame);
  return { realization, frame, bus: realization && busByName(p, realization.bus), signal: signalById(p, ref.signal), message: realization && messageById(p, realization.messageId) };
};

export function diagnose(p: Project, ref: PathRef): Diagnosis {
  return withBusTypes(p.busTypes, () => {
    const { frame, bus, signal, message } = partsOf(p, ref);
    const label = `${signal?.name ?? ref.signal}${message ? fromSource(p, message.id) : ''} to ${ref.receiver}${bus ? ` on ${bus.name}` : ''}`;
    const way = deliveriesOf(p).signals.find((d) => d.signal.id === ref.signal && d.receiver === ref.receiver && d.message.id === message?.id)?.routes.find((r) => r.frame?.id === ref.frame && r.realization.id === ref.realization);
    if (!way || !signal || !bus || !frame) return { label, missing: [], problem: 'This path is not in the project any more. Choose another delivery.' };
    const result = way.result as ReceiverDelay | undefined;
    if (signal.endToEndMs === undefined && result?.status !== 'overloaded') return { label, result, missing: [], problem: `${signal.name} has no end-to-end limit, so nothing says that it is late.` };
    const onSignal: BudgetInput['edit'] = { to: 'signals', param: signal.id, label: `Edit ${signal.name}` };
    const wrong = limitFaults(signal).map((x) => ({ text: faultSentence(x), edit: onSignal }));
    if (result) return { label, result, missing: [...wrong, ...missingInputs(budgetOf(p, result)).map((i) => ({ text: `${i.label}: ${i.none}.`, edit: i.edit }))] };
    // Without a figure the reason can be in another frame of the bus, so each one is named.
    const frames = realizationsOn(p, bus.name).flatMap((r) => r.frames.flatMap((f) => {
      const edit: BudgetInput['edit'] = { to: 'messages', param: r.messageId, target: { realization: r.id, frame: f.id }, label: `Edit ${frameName(bus, f) || f.id}` };
      const faults = invalidInputs(bus, f);
      const gap = faults.length ? undefined : frameGap(p, bus, r, f);
      return [...faults.map((x) => ({ text: `${invalidInput(x)}.`, edit })), ...(gap ? [{ text: `${f.id} has ${gap}.`, edit }] : [])];
    }));
    const known = [...wrong, ...frames];
    return { label, missing: known.length ? known : [{ text: `${list(way.reasons)}.`, edit: { to: 'buses', param: bus.name, label: `Open ${bus.name}` } }] };
  });
}

const PARTS: DelayPart[] = ['specified', 'access', 'frame', 'receive', 'method'];
/** The known terms, largest first. */
export const contributors = (r: ReceiverDelay): { part: DelayPart; label: string; ms: number; share: number }[] => {
  const total = r.knownMs?.worst;
  return PARTS.flatMap((part) => { const v = partOf(r, part); return 'none' in v || !(v.worst > 0) || !total ? [] : [{ part, label: TERMS[part].label, ms: v.worst, share: v.worst / total }]; }).sort((a, b) => b.ms - a.ms);
};

const numberOf = (text: string) => { const n = readNumber(text); return isPositive(n) ? n : undefined; };

/** Whom another ID or rate of the frame is for, where that can be asked. */
export const reachIn = (p: Project, ref: PathRef, setting: 'address' | 'rate'): FrameReach | undefined => frameReach(p, ref.frame, setting);
function withAddress(p: Project, ref: PathRef, address: string, only: boolean): Project {
  const meant = meantFor(reachIn(p, ref, 'address'), only);
  return meant === 'definition' ? setFrameAddress(p, ref.frame, address) : meant ? setFrameFor(p, ref.frame, 'address', only, { address, priority: undefined }) : p;
}

/** The design with the correction in it. The same object when that changes nothing. */
export function candidateOf(p: Project, d: FixDraft | (Correction & { ref: PathRef })): Project {
  if (!d.ref) return p;
  const hz = numberOf(d.receiverHz);
  let next = p;
  if (hz !== undefined || d.method) next = setDeviceSampling(next, d.ref.receiver, { ...(hz === undefined ? {} : { rateHz: hz }), ...(d.method ? { method: d.method } : {}) });
  if (d.address.trim()) next = withAddress(next, d.ref, d.address.trim(), !!d.only);
  return next;
}

/** One path worked out again. Only its own bus has a say in it, which keeps a large project quick. */
const again = (p: Project, ref: PathRef): ReceiverDelay | undefined => {
  const bus = p.realizations.find((r) => r.id === ref.realization)?.bus;
  return findResult(receiverDelays(timingPaths(withRecordsOf(p, forReading(p, { realizations: p.realizations.filter((r) => r.bus === bus) })))), ref);
};

const cures = (r: ReceiverDelay | undefined): r is ReceiverDelay => !!r && r.status !== 'overloaded' && !r.late && !r.missing.length;

export interface Option {
  id: string;
  label: string;
  /** What to fill in. Absent for a frame rate, which is changed in the steps made for it. */
  set?: Correction;
  frameHz?: number;
  after: ReceiverDelay;
  /** Why it cannot be used although the path would be in time. */
  blocking: string[];
  /** Other deliveries that would become late. */
  regressions: string[];
}
export interface Options {
  options: Option[];
  /** Why a kind of change is not among them. */
  notes: string[];
  /** Set when nothing can mend the path: what is in the way. */
  constraint?: string;
}

/** Whether the ID of a frame decides which goes first on a bus. */
export const hasPriority = (p: Project, bus: Bus | undefined): boolean => !!bus && withBusTypes(p.busTypes, () => valueOf(delayRule(bus.protocol))?.kind === 'priority');

/** Free IDs ahead of the one the frame has, the smallest move first. Nothing when it is first, or the order is not known. */
function placesAhead(p: Project, ref: PathRef): string[] {
  const { frame, bus } = partsOf(p, ref);
  const priority = (f: NonNullable<typeof frame>) => priorityOf(bus, f);
  const own = frame && priority(frame);
  if (!frame || !bus || own === undefined) return [];
  const ahead = realizationsOn(p, bus.name).flatMap((r) => r.frames).filter((f) => f !== frame).map(priority).filter((n): n is number => n !== undefined && n < own).sort((a, b) => b - a);
  return ahead.flatMap((n, i) => (n - 1 > (ahead[i + 1] ?? -1) ? [`0x${(n - 1).toString(16).toUpperCase()}`] : [])).filter((text) => !addressProblem(bus, text));
}

/** What the delay model can try for a late path, with the smallest change of each kind that brings it within its limit. */
export function optionsFor(p: Project, r: ReceiverDelay, ref: PathRef): Options {
  return withBusTypes(p.busTypes, () => optionsIn(p, r, ref));
}

function optionsIn(p: Project, r: ReceiverDelay, ref: PathRef): Options {
  const options: Option[] = [];
  const notes: string[] = [];
  const { bus, frame, bound } = r.path;
  const { receiver } = ref;
  const own = refKey(ref);
  // A released definition cannot be changed, so there a change of the frame is for this LRU, if its interface permits that.
  const rate = reachIn(p, ref, 'rate');
  const onlyHere = !!rate?.released && rate.permitted;
  const rateFixed = reachProblem(rate, onlyHere, 'rate');
  const id = reachIn(p, ref, 'address');
  const here = id?.released && id.permitted ? { only: true as const } : {};
  const idFixed = reachProblem(id, !!here.only, 'address');
  const add = (id: string, label: string, next: Project, after: ReceiverDelay, more: Pick<Option, 'set' | 'frameHz'>) => {
    const impact = designImpact(p, next);
    options.push({ id, label, after, ...more, blocking: impact.blocking, regressions: impact.paths.filter((x) => x.after?.late && !x.before?.late && refKey(x.ref) !== own).map((x) => x.label) });
  };
  const tryOut = (id: string, label: string, set: Correction): boolean => {
    const next = candidateOf(p, { ...set, ref });
    const after = again(next, ref);
    if (!cures(after)) return false;
    add(id, label, next, after, { set });
    return true;
  };

  if (r.status === 'overloaded') {
    notes.push(`How often ${receiver} reads does not matter while the bus holds the frame up without a limit.`);
    // Less traffic is the only way out, as far as what the signals need allows it.
    const slower = rateFixed ? [] : STANDARD_RATES_HZ.filter((hz) => hz < frame.rateHz).reverse();
    for (const frameHz of slower) {
      const next = setFrameFor(p, frame.id, 'rate', onlyHere, { rateHz: frameHz });
      const after = again(next, ref);
      if (!after || after.status === 'overloaded' || after.late) continue;
      add('frame', `Send the frame at ${frameHz} Hz`, next, after, { frameHz });
      break;
    }
    if (rateFixed) notes.push(rateFixed);
    else if (!options.some((o) => o.id === 'frame')) notes.push('Sending this frame alone less often is not enough. Others on the bus have to be sent less often, or be moved to another bus.');
  }

  const rates = STANDARD_RATES_HZ.filter((hz) => hz > (r.sampling.rateHz ?? 0));
  const k = r.sampling.choice.method?.delay.worst ?? 0;
  const quick = methodLabel(methodChoice(p, { id: '', title: '', ports: [], diagram: { x: 0, y: 0 }, sampling: { method: DEFAULT_METHOD } }));
  const ahead = !idFixed && hasPriority(p, bus) && bound.status !== 'unknown' ? placesAhead(p, ref) : [];
  const reading = (more: Partial<Correction>, id: string, label: string) => rates.some((hz) => tryOut(id, `${receiver} reads at ${hz} Hz${label}`, { ...NOTHING, receiverHz: String(hz), ...more }));
  if (r.status !== 'overloaded') {
    if (!reading({}, 'receiver', '')) notes.push(`No standard rate up to ${rates.at(-1) ?? r.sampling.rateHz} Hz at which ${receiver} could read is enough by itself.`);
    if (k > 0 && !tryOut('method', `${receiver} uses ${quick}`, { ...NOTHING, method: DEFAULT_METHOD })) notes.push(`${quick} in place of the sampling method of ${receiver} is not enough by itself.`);
  }
  if (!hasPriority(p, bus)) { if (r.status !== 'overloaded') notes.push(`Which frame goes first on ${bus.name} is not set by a frame ID, so no other order can be tried here.`); }
  else if (idFixed) notes.push(idFixed);
  else if (bound.status === 'unknown') notes.push(`Another frame ID cannot be judged yet: ${bound.reason} Until the order is known, the time on the bus is ${estimateBasis(bound).replace('An e', 'an e')}`);
  else if (!ahead.length) notes.push(`${frameName(bus, frame) || frame.id} has no free ID ahead of the one it has, so its place on the bus cannot be improved.`);
  else {
    const move = (address: string) => tryOut('order', `The frame gets the ID ${address}, ahead of ${plural(ahead.indexOf(address) + 1, 'more frame')}`, { ...NOTHING, address, ...here });
    // Going first helps the most, so where that is not enough nothing between is.
    const enough = cures(again(candidateOf(p, { ...NOTHING, address: ahead.at(-1)!, ...here, ref }), ref));
    if (enough) ahead.some(move);
    else notes.push(`Even with the first place on ${bus.name} the frame ID is not enough by itself.`);
  }
  // Several changes together, only where no single one does it.
  if (!options.length && r.status !== 'overloaded') {
    const first = ahead.at(-1);
    void (
      (k > 0 && reading({ method: DEFAULT_METHOD }, 'both', ` and uses ${quick}`))
      || (first && reading({ address: first, ...here }, 'both', `, and the frame gets the ID ${first}`))
      || (k > 0 && first && reading({ method: DEFAULT_METHOD, address: first, ...here }, 'both', ` and uses ${quick}, and the frame gets the ID ${first}`))
    );
  }

  if (r.status !== 'overloaded') {
    // A faster frame helps only a method that waits for more of them, and only while the frame is what it waits for.
    const faster = rateFixed ? [] : STANDARD_RATES_HZ.filter((hz) => hz > frame.rateHz);
    const helps = (after: ReceiverDelay | undefined) => !!after?.knownMs && after.knownMs.worst < r.knownMs!.worst - 1e-9;
    let any = false;
    for (const frameHz of faster) {
      const next = setFrameFor(p, frame.id, 'rate', onlyHere, { rateHz: frameHz });
      const after = again(next, ref);
      any ||= helps(after);
      if (!helps(after) || !cures(after)) continue;
      add('frame', `Send the frame at ${frameHz} Hz`, next, after, { frameHz });
      break;
    }
    if (rateFixed) notes.push(rateFixed);
    else if (!options.some((o) => o.id === 'frame')) {
      notes.push(any ? 'A faster frame shortens the reconstruction, but not enough by itself.' : 'A faster frame does not shorten this delay: the wait for the next transmission is already inside the specified delay.');
    }
  }
  return { options, notes, ...(options.some((o) => !o.blocking.length) ? {} : { constraint: constraintOf(p, r, options) }) };
}

/** What stands in the way of every supported change, said by the part that is too long by itself. */
function constraintOf(p: Project, r: ReceiverDelay, options: Option[]): string {
  const { signal, bus, bound } = r.path;
  if (options.length) return `Each change that would be enough breaks another rule: ${[...new Set(options.flatMap((o) => o.blocking))].join(' ')}`;
  if (!r.knownMs) return `${bound.status === 'overload' ? bound.reason : `${bus.name} has no room for this frame.`} The load of ${bus.name} has to come down first.`;
  const limit = r.limitMs!;
  const fixed = (r.specifiedMs ?? 0) + r.frameMs;
  const sender = list(sendersOf(p, r.path.realization)) || 'the publisher';
  const over = (ms: number) => (ms > limit ? `more than the limit of ${limit} ms` : `the whole limit of ${limit} ms, with nothing left for ${r.receiver} to read it`);
  if (fixed >= limit) return `The specified delay of ${signal.name}, ${plain(r.specifiedMs ?? 0)} ms, and the Transmission Time, ${plain(r.frameMs)} ms, take ${over(fixed)}. No receiver, frame rate or frame ID can change that. ${sender} would have to be ready sooner, which is another specification.`;
  const toBus = (r.specifiedMs ?? 0) + r.busMs!.worst;
  if (toBus >= limit) return `The specified delay and the time on the bus take ${plain(toBus)} ms${r.byEstimate ? ' by estimate' : ''}, ${over(toBus)}. ${r.byEstimate ? `The wait for the bus is not proven. ${bound.status === 'unknown' ? bound.reason : ''}` : `The wait for ${bus.name} would have to be shorter.`}`.trim();
  return `The specified delay and the time on the bus take ${plain(toBus)} of ${limit} ms, which leaves ${plain(limit - toBus)} ms for ${r.receiver}. No standard rate reads that quickly.`;
}

const step2 = (p: Project, d: FixDraft): Problem[] => withBusTypes(p.busTypes, () => {
  const out: Problem[] = [];
  if (!d.ref) return out;
  const { frame, bus, realization } = partsOf(p, d.ref);
  const device = p.devices.find((x) => x.id === d.ref!.receiver);
  if (!isChosen(d)) out.push({ field: 'receiverHz', text: 'Nothing changes yet. Use one of the changes, or enter your own.' });
  if (d.receiverHz.trim()) {
    const hz = numberOf(d.receiverHz);
    if (hz === undefined) out.push({ field: 'receiverHz', text: 'Enter a rate above zero, in Hz.' });
    else if (hz === device?.sampling?.rateHz) out.push({ field: 'receiverHz', text: `${d.ref.receiver} reads at ${hz} Hz already. Leave it blank, or enter another rate.` });
  }
  if (d.method) {
    if (!samplingMethods(p).some((m) => m.id === d.method)) out.push({ field: 'method', text: `The sampling method ${d.method} is not in the project any more. Choose another.` });
    else if (methodChoice(p, device).id === d.method) out.push({ field: 'method', text: `${d.ref.receiver} uses this method already. Leave it as it is, or choose another.` });
  }
  if (d.address.trim() && bus && frame && realization) {
    const next = withAddress(p, d.ref, d.address.trim(), !!d.only);
    const fixed = reachProblem(reachIn(p, d.ref, 'address'), !!d.only, 'address');
    const f = next.realizations.find((r) => r.id === realization.id)!.frames.find((x) => x.id === frame.id)!;
    const why = !hasPriority(p, bus) ? `Another ${addressWords(bus).noun} does not change which frame goes first on ${bus.name}.` : frameProblem(bus, f);
    const [twin] = why ? [] : addressTwins(bus, realizationsOn(next, bus.name).flatMap((r) => r.frames.map((x) => ({ f: x, r }))), f);
    if (fixed) out.push({ field: 'address', text: fixed });
    else if (why) out.push({ field: 'address', text: why });
    else if (twin) out.push({ field: 'address', text: `${twin.f.id} of ${twin.r.id} has this ID already.` });
    else if (parseAddress(d.address) === parseAddress(frameAddress(bus, frame))) out.push({ field: 'address', text: 'The frame has this ID already. Leave it blank, or enter another.' });
  }
  return out;
});

export function problemsByStep(p: Project, d: FixDraft, deep = true): Record<1 | 2 | 3, Problem[]> {
  const one: Problem[] = [];
  if (!d.ref) one.push({ field: 'ref', text: 'Choose a delivery.' });
  else {
    const { problem, missing, result: r } = diagnose(p, d.ref);
    const failed = !!r && (r.status === 'overloaded' || r.late);
    if (problem) one.push({ field: 'ref', text: problem });
    // A known part over the limit is late whatever is missing, and what is missing at the receiver can be given here.
    else if (missing.length && !failed) one.push(...missing.map((x) => ({ text: `${x.text} Set it first, then come back here.` })));
    else if (!failed) one.push({ text: `This delivery is ${r?.byEstimate ? 'within its limit by estimate' : 'within its limit'}, so there is nothing to correct.` });
  }
  const two = step2(p, d);
  return { 1: one, 2: two, 3: deep && !one.length && !two.length ? impactOf(p, d).blocking.map((text) => ({ text })) : [] };
}

/** One answer for each draft, as several steps ask for it. A draft is never changed in place. */
const answers = new WeakMap<FixDraft, { p: Project; impact: DesignImpact; next: Project }>();
function answerOf(p: Project, d: FixDraft) {
  const had = answers.get(d);
  if (had?.p === p) return had;
  const next = candidateOf(p, d);
  const bus = p.realizations.find((r) => r.id === d.ref?.realization)?.bus;
  // The other receivers of the frame are shown whether or not they change.
  const made = { p, next, impact: designImpact(p, next, (r) => r.path.frame.id === d.ref?.frame, bus ? [bus] : []) };
  answers.set(d, made);
  return made;
}
export const impactOf = (p: Project, d: FixDraft): DesignImpact => answerOf(p, d).impact;

/** What each step was decided on. */
function inputs(p: Project, d: FixDraft, step: StepId): Record<string, string> {
  const x = d.ref && diagnose(p, d.ref);
  const out: Record<string, string> = { 'the delivery': JSON.stringify(d.ref ?? null), 'its delay now': JSON.stringify([x?.problem, x?.missing.map((m) => m.text), x?.result?.status, x?.result?.knownDelayMs, x?.result?.limitMs]) };
  if (step >= 2) out['the correction'] = JSON.stringify([d.receiverHz.trim(), d.method, d.address.trim(), ...(d.only ? ['only'] : [])]);
  if (step >= 3) {
    const { paths, loads } = impactOf(p, d);
    out['the results'] = JSON.stringify([paths.map((y) => [y.ref, ...[y.before, y.after].map((r) => [r?.status, r?.knownDelayMs, r?.limitMs, r?.error?.worst])]), loads.map((l) => [l.bus.name, l.before.pct, l.after.pct, l.bus.loadLimitPct])]);
  }
  return out;
}

export type Confirmed = ConfirmedSteps<StepId>;
export const confirmFix = (p: Project, d: FixDraft, step: StepId, so: Confirmed): Confirmed => ({ ...so, [step]: inputs(p, d, step) });
export const fixStates = (p: Project, d: FixDraft, so: Confirmed, problems = problemsByStep(p, d)): Record<StepId, StepState> => statesOf(STEPS, so, (step) => inputs(p, d, step), problems);

/** What decides the delay. Terms that take the same are all named, since none of them governs alone. */
export function decides(r: ReceiverDelay): string {
  const all = contributors(r);
  const top = all.filter((c) => Math.abs(c.ms - (all[0]?.ms ?? 0)) < 1e-9);
  return r.status === 'overloaded' || r.missing.length || top.length < 2 ? governs(r) : `${list(top.map((c) => c.label))}, ${top[0].ms.toFixed(2)} ms each`;
}

/** How the path stands, and what that rests on. An estimate within the limit is never called more than that. */
export function standing(r: ReceiverDelay | undefined): string {
  if (!r) return 'No delay can be worked out.';
  const { bound } = r.path;
  const words = `${outcomeWords(r)}: `;
  if (!r.knownMs) return `${words}no limit can be put on the delay. ${bound.status === 'overload' ? bound.reason : ''}`.trim();
  const margin = r.knownMarginMs;
  const ms = (n: number) => `${plain(Math.abs(n))} ms`;
  const room = margin === undefined ? '' : ` of ${r.limitMs} ms, ${margin === 0 ? 'exactly at the limit' : margin < 0 ? `${ms(margin)} over` : `${ms(margin)} to spare`}`;
  const why = [r.missing.length ? `${list(r.missing)}.` : '', r.byEstimate ? `This is an estimate, not verified: ${bound.status === 'unknown' ? bound.reason : ''}` : ''].filter(Boolean).join(' ');
  return `${words}${r.missing.length ? 'the known part is ' : ''}${ms(r.knownMs.worst)}${room}. ${why}`.trim();
}

export interface FixReview extends Effect<StepId>, Verdict<StepId> {
  impact: DesignImpact;
  next: Project;
  changes: InputChange[];
  /** The path before and after. */
  before?: ReceiverDelay;
  after?: ReceiverDelay;
  /** What it does to the path, in words. */
  words: string[];
  /** Deliveries that are late now and stay so. */
  remaining: string[];
  /** Deliveries that would become late. */
  regressions: string[];
  /** Signals that reach the receiver, which reads all of them in the same way. */
  sharing: string[];
}

const STEP_OF: Record<string, StepId> = { latency: 2, 'delay-unlimited': 2, address: 2, 'address-reused': 2, 'bus-load': 2 };

/** ", for ADC-L only", or nothing where nobody has to be told. */
function whom(p: Project, d: FixDraft): string {
  const x = d.ref && reachIn(p, d.ref, 'address');
  return !x ? '' : meantFor(x, !!d.only) === 'installation' ? `, for ${x.lru} only` : `, in ${x.definition}`;
}

/** One review for each draft: Comparison, Review and Apply all ask for it. */
const reviews = new WeakMap<FixDraft, { p: Project; review: FixReview }>();
export function reviewFix(p: Project, d: FixDraft): FixReview {
  const had = reviews.get(d);
  if (had?.p === p) return had.review;
  const review = reviewed(p, d);
  reviews.set(d, { p, review });
  return review;
}

function reviewed(p: Project, d: FixDraft): FixReview {
  const problems = problemsByStep(p, d);
  const wrong = ([1, 2] as const).flatMap((step) => problems[step].map((problem) => ({ step: step as StepId, problem })));
  const { next, impact } = answerOf(p, d);
  const candidate = wrong.length ? p : next;
  const own = impact.paths.find((x) => d.ref && refKey(x.ref) === refKey(d.ref));
  const [before, after] = [own?.before, own?.after];
  const still = impact.paths.filter((x) => x !== own && x.after?.late);
  const words: string[] = [];
  if (before && after) {
    const terms = movedTerms(before, after);
    const less = (before.knownMs?.worst ?? Infinity) - (after.knownMs?.worst ?? Infinity);
    if (before.status !== 'overloaded' && after.status !== 'overloaded') {
      words.push(!(Math.abs(less) > 1e-9) ? `The delay to ${after.receiver} does not get shorter by this.`
        : `The delay to ${after.receiver} gets ${Math.abs(less).toFixed(2)} ms ${less > 0 ? 'shorter' : 'longer'}: ${terms.map((t) => `${t.label} ${t.ms < 0 ? '−' : '+'}${Math.abs(t.ms).toFixed(2)} ms`).join(', ')}.`);
    }
    words.push(`Now it is ${standing(before)}`, `Then it would be ${standing(after)}`);
  }
  const reader = !!d.ref && (!!d.receiverHz.trim() || !!d.method);
  const { frame, bus, message } = d.ref ? partsOf(p, d.ref) : {};
  const sharing = reader ? [...new Set(p.messages.filter((m) => roleOf(p, m.id, d.ref!.receiver) === 'S').flatMap((m) => m.signalIds))].map((id) => signalById(p, id)?.name ?? id) : [];
  return {
    ...effectOf(p, candidate, (f: Finding) => STEP_OF[f.rule]), candidate, next, impact, before, after, words, sharing,
    remaining: still.filter((x) => x.before?.late).map((x) => `${x.label}: ${standing(x.after)}`),
    regressions: [...still.filter((x) => !x.before?.late).map((x) => `${x.label}: ${standing(x.after)}`), ...(reader ? analogMoves(p, next, d.ref!.receiver).filter((x) => x.endsWith(', which is late.')) : [])],
    blocking: [...wrong, ...problems[3].map((problem) => ({ step: 2 as StepId, problem }))],
    changes: wrong.length || !d.ref ? [] : [
      ...inputChanges(p, next, d.ref),
      ...(d.address.trim() && frame && bus ? [{ record: `${message ? messageText(p, message) : ''} on ${bus.name} (${frame.id})`, field: `${addressWords(bus).title}${whom(p, d)}`, before: frameAddress(bus, frame) ?? 'Not set', after: d.address.trim() }] : []),
    ],
  };
}

/** The changed project, or why the draft cannot be applied to the project as it is now. */
export const applyFix = (same: boolean, p: Project, d: FixDraft, accepted?: string): Applied => applyReviewed(same, () => reviewFix(p, d), accepted);

/** Whether what was applied is still there. */
export function fixIsIn(p: Project, d: FixDraft): boolean {
  if (!d.ref) return false;
  const { frame, bus } = partsOf(p, d.ref);
  const s = p.devices.find((x) => x.id === d.ref!.receiver)?.sampling;
  return isChosen(d) && (!d.receiverHz.trim() || s?.rateHz === numberOf(d.receiverHz)) && (!d.method || s?.method === d.method) && (!d.address.trim() || (!!frame && frameAddress(bus, frame) === d.address.trim()));
}

/** Moves a draft to another version of the same project. */
export function rebaseFix(p: Project, d: FixDraft): { draft: FixDraft; notes: string[] } {
  if (!d.ref) return { draft: d, notes: [] };
  const now = signalNow(p, d.ref.signal)?.id ?? d.ref.signal;
  if (now === d.ref.signal) return { draft: d, notes: [] };
  const { shown: _gone, ...rest } = d;
  return { draft: { ...rest, ref: { ...d.ref, signal: now } }, notes: [`${d.ref.signal} was replaced by ${now} in the meantime. The draft is about ${now} now.`] };
}

