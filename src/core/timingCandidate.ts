import type { Bus, Device, Frame, Project, Realization } from './model/types';
import { analogDelays, analogPaths, timedPaths } from './analogDelay';
import { busLoad, type BusLoad, limitText } from './busLoad';
import { isPositive } from './inputFaults';
import { NO_SPECIFIED_DELAY, slowText, tooSlow, type ReceiverDelay } from './endToEndDelay';
import { frameReach, reachProblem, tryRate } from './frameReach';
import { frameName, frameSignals } from './frames';
import { receiversOf, sendersOf } from './connections';
import { busByName, carrierBuses, deviceById, list, messageById, publishersOf, roleOf, routingIssues, signalById } from './routing';
import { methodChoice, methodLabel, setDeviceSampling } from './sampling';
import { calledWithSource, fromSource } from './sources';
import { marginText, outcomeText, signalText, timingPaths, type TimingPath } from './timing';
import { TERMS, type DelayPart } from './delayModel';
import { refKey, refOf, type PathRef } from './timingSelection';

/**
 * Trial settings for one path. A candidate is a set of values, never an edit:
 * the comparison is worked out on a changed copy with the same functions as the
 * real design, and only `applyPreview` hands a changed project back.
 */

/** Values to try. One left out stays as it is in the design. */
export interface Candidate {
  frameHz?: number;
  receiverHz?: number;
  /** SamplingMethod.id, or '' for the default. */
  method?: string;
}

/** The design with the candidate's values in it. The same object when they change nothing. */
export function withCandidate(p: Project, ref: PathRef, c: Candidate): Project {
  const frame = p.realizations.find((r) => r.id === ref.realization)?.frames.find((f) => f.id === ref.frame);
  const device = deviceById(p, ref.receiver);
  let next = p;
  if (frame && c.frameHz !== undefined && c.frameHz !== frame.rateHz) next = tryRate(next, frame.id, c.frameHz).project;
  const rateHz = c.receiverHz !== undefined && c.receiverHz !== device?.sampling?.rateHz ? c.receiverHz : undefined;
  const method = c.method !== undefined && c.method !== (device?.sampling?.method ?? '') ? c.method : undefined;
  if (device && (rateHz !== undefined || method !== undefined)) next = setDeviceSampling(next, device.id, { rateHz, method });
  return next;
}

/** Everything said about one side of the comparison. Each outcome stands alone: one passing says nothing about another. */
export interface Side {
  paths: TimingPath[];
  result?: ReceiverDelay;
  rate: { ok?: boolean; text: string };
  /** Whether the frame is sent often enough for the specified delay. */
  pace: { ok?: boolean; text: string };
  route: { ok: boolean; text: string };
  load: BusLoad;
  loadLimitPct?: number;
}

export function sideOf(p: Project, ref: PathRef, paths: TimingPath[] = timingPaths(p)): Side | undefined {
  const realization = p.realizations.find((r) => r.id === ref.realization);
  const frame = realization?.frames.find((f) => f.id === ref.frame);
  const bus = realization && busByName(p, realization.bus);
  const message = realization && messageById(p, realization.messageId);
  const signal = signalById(p, ref.signal);
  if (!frame || !bus || !message || !signal) return undefined;
  const needed = signal.onChange ? undefined : signal.rateHz;
  const slow = needed !== undefined && frame.rateHz < needed;
  const pubs = publishersOf(p, message);
  const reached = receiversOf(p, realization).includes(ref.receiver);
  const trouble = routingIssues(p).filter((i) => i.messageId === message.id && i.level === 'Error' && (i.about === '' || i.about === ref.receiver || pubs.includes(i.about)));
  return {
    paths, result: paths.flatMap((x) => x.results).find((r) => refKey(refOf(r)) === refKey(ref)),
    rate: needed === undefined
      ? { text: signal.onChange ? 'Sent on change, so no rate is required' : 'No required rate is set' }
      : { ok: !slow, text: slow ? `${frame.rateHz} Hz, slower than the ${needed} Hz required` : `${frame.rateHz} Hz meets the ${needed} Hz required` },
    pace: signal.latencyMs === undefined ? { text: NO_SPECIFIED_DELAY }
      : !(isPositive(signal.latencyMs) && isPositive(frame.rateHz)) ? { text: 'Not checked, because the specified delay or the frame rate cannot be right' }
      : tooSlow(signal.latencyMs, frame.rateHz) ? { ok: false, text: slowText(signal.latencyMs, frame.rateHz) }
        : { ok: true, text: `Sent every ${Number((1000 / frame.rateHz).toPrecision(5))} ms, within the specified delay of ${signal.latencyMs} ms` },
    route: reached && !trouble.length ? { ok: true, text: `${list(sendersOf(p, realization))} to ${ref.receiver} on ${bus.name}` } : { ok: false, text: trouble.map((i) => i.text).join(' ') || `${ref.receiver} is not reached on ${bus.name}.` },
    load: busLoad(p, bus), loadLimitPct: bus.loadLimitPct,
  };
}

/** Whether the bus is under its ceiling. Undefined when that cannot be judged. */
export const loadOk = (s: Side): boolean | undefined => (s.load.over ? false : s.loadLimitPct === undefined || s.load.unassessed || s.load.understated ? undefined : true);

export const loadText = (s: Side) => s.load.unassessed ? `Unassessed. ${s.load.unassessed}.` : `${s.load.pct.toFixed(2)}%${s.loadLimitPct === undefined ? `, no ceiling is set${s.load.over ? ' and it is more than the bus can carry' : ''}` : `, ${s.load.over ? 'over' : 'within'} the ${s.loadLimitPct}% ceiling`}${s.load.understated ? `. Understated: ${s.load.understated}` : ''}`;

/** One receiver whose result the candidate changes, or could. */
export interface Affected {
  ref: PathRef;
  label: string;
  before?: ReceiverDelay;
  after: ReceiverDelay;
}

/** One stored value the candidate would change, in words. */
export interface InputChange {
  record: string;
  field: string;
  before: string;
  after: string;
}

export interface Comparison {
  /** False when the candidate equals the design. */
  changed: boolean;
  next: Project;
  /** The inputs that differ, with old and new values. */
  changes: InputChange[];
  current: Side;
  candidate: Side;
  affected: Affected[];
  /** Why the candidate cannot be used: a rule on the bus or a rate that holds now would break. It can still be explored. */
  blocking: string[];
  /** New problems and gaps to weigh. */
  cautions: string[];
}

/** `known` is the same path in another version, as one that is only calculated with does not know its sources. */
export const pathLabel = (r: ReceiverDelay, known: ReceiverDelay = r) => {
  const frame = frameName(r.path.bus, r.path.frame);
  return `${signalText({ signal: r.path.signal, source: known.path.source ?? r.path.source })} to ${r.receiver} on ${r.path.bus.name}${frame ? `, ${frame}` : ''}`;
};

const samplingRate = (d: Device | undefined) => (d?.sampling?.rateHz ? `${d.sampling.rateHz} Hz` : 'Not configured');

export function inputChanges(p: Project, next: Project, ref: PathRef): InputChange[] {
  const out: InputChange[] = [];
  const add = (record: string, field: string, before: string, after: string) => { if (before !== after) out.push({ record, field, before, after }); };
  const at = (q: Project) => {
    const r = q.realizations.find((x) => x.id === ref.realization);
    return { r, f: r?.frames.find((x) => x.id === ref.frame), d: deviceById(q, ref.receiver) };
  };
  const [was, now] = [at(p), at(next)];
  if (was.r && was.f && now.f) add(`${messageById(p, was.r.messageId)?.name ?? was.r.id}${fromSource(p, was.r.messageId)}, ${frameName(busByName(p, was.r.bus), was.f) || was.f.id} on ${was.r.bus}`, 'Frame rate', `${was.f.rateHz} Hz`, `${now.f.rateHz} Hz`);
  add(ref.receiver, 'Sampling rate', samplingRate(was.d), samplingRate(now.d));
  add(ref.receiver, 'Sampling method', methodLabel(methodChoice(p, was.d)), methodLabel(methodChoice(next, now.d)));
  return out;
}

/** Why a bus cannot take a change, from its load before and after. */
export function loadBlock(bus: Bus, was: BusLoad, now: BusLoad): string | undefined {
  if (now.pct >= 100) return `${bus.name} would need ${now.pct.toFixed(2)}% of its capacity.`;
  return now.over && now.pct > was.pct ? `${bus.name} would be at ${now.pct.toFixed(2)}%, over ${limitText(bus, now)}.` : undefined;
}

/** Paths that would have no finite delay any more. */
export function stuckBlock(affected: { label: string; before?: ReceiverDelay; after?: ReceiverDelay }[]): string | undefined {
  const stuck = affected.filter((a) => a.after?.status === 'overloaded' && a.before?.status !== 'overloaded');
  if (!stuck.length) return undefined;
  const { bound } = stuck[0].after!.path;
  return `${bound.status === 'overload' ? bound.reason : ''} Affects ${list([...new Set(stuck.map((a) => a.label))])}.`.trim();
}

/** Signals in a frame that had a rate that is enough and would lose it. */
export function rateBlocks(next: Project, realization: Realization, frame: Frame, wasHz: number): string[] {
  return frameSignals(next, realization, frame).signalIds.flatMap((id) => {
    const s = signalById(next, id);
    return [
      ...(s && !s.onChange && s.rateHz && frame.rateHz < s.rateHz && wasHz >= s.rateHz ? [`${s.name} would be sent at ${frame.rateHz} Hz, slower than the required ${s.rateHz} Hz.`] : []),
      ...(s && tooSlow(s.latencyMs, frame.rateHz) && !tooSlow(s.latencyMs, wasHz) ? [`${s.name}: ${slowText(s.latencyMs!, frame.rateHz)}`] : []),
    ];
  });
}

/** The sampling of an LRU also sets when it reads its analog inputs, which are not among the paths on a bus. */
export function analogMoves(p: Project, next: Project, receiver: string): string[] {
  const analog = (x: Project) => analogDelays(timedPaths(analogPaths(x))).filter((r) => r.receiver === receiver);
  const was = new Map(analog(p).map((r) => [r.channel.id, r]));
  return analog(next).filter((r) => r.knownMs?.worst !== was.get(r.channel.id)?.knownMs?.worst || r.status !== was.get(r.channel.id)?.status)
    .map((r) => `${r.item.signal!.name} on ${r.item.bus.name} to ${r.receiver}, an analog path, changes as well: ${outcomeText(r)}${r.late && !was.get(r.channel.id)?.late ? ', which is late' : ''}.`);
}

/** The design against a candidate, both from the same calculation. Pure: the project given is never changed. */
export function compare(p: Project, ref: PathRef, c: Candidate, paths?: TimingPath[]): Comparison | undefined {
  const next = withCandidate(p, ref, c);
  const changed = next !== p;
  const current = sideOf(p, ref, paths);
  const candidate = changed ? sideOf(next, ref) : current;
  if (!current || !candidate) return undefined;
  const before = new Map(current.paths.flatMap((x) => x.results).map((r) => [refKey(refOf(r)), r]));
  const frameChanged = c.frameHz !== undefined && current.result?.path.frame.rateHz !== candidate.result?.path.frame.rateHz;
  const receiverChanged = changed && deviceById(next, ref.receiver) !== deviceById(p, ref.receiver);
  const affected = !changed ? [] : candidate.paths.flatMap((x) => x.results).flatMap((after): Affected[] => {
    const own = refOf(after);
    const was = before.get(refKey(own));
    const touched = (frameChanged && own.frame === ref.frame) || (receiverChanged && own.receiver === ref.receiver);
    const moved = was?.status !== after.status || was?.knownDelayMs !== after.knownDelayMs;
    return touched || moved ? [{ ref: own, label: pathLabel(after, was), before: was, after }] : [];
  });

  const blocking: string[] = [];
  const cautions: string[] = [];
  const bus = busByName(next, candidate.result?.path.bus.name ?? '');
  if (changed && bus) {
    const full = loadBlock(bus, current.load, candidate.load);
    const stuck = candidate.load.pct < 100 ? stuckBlock(affected) : undefined;
    blocking.push(...(full ? [full] : []), ...(stuck ? [stuck] : []));
    const reach = frameChanged ? frameReach(p, ref.frame, 'rate') : undefined;
    const fixed = reachProblem(reach, !!reach?.released && reach.permitted, 'rate');
    if (fixed) blocking.push(fixed);
    if (frameChanged) blocking.push(...rateBlocks(next, candidate.result!.path.realization, candidate.result!.path.frame, current.result!.path.frame.rateHz));
    for (const a of affected) {
      if (a.after.status !== 'overloaded' && a.after.late && !a.before?.late) cautions.push(`${a.label} would become late: ${marginText(a.after)}.`);
    }
    const open = affected.filter((a) => a.after.missing.length);
    if (open.length) cautions.push(`Analysis incomplete: ${list([...new Set(open.flatMap((a) => a.after.missing))])}.`);
    if (receiverChanged) cautions.push(...analogMoves(p, next, ref.receiver));
    if (affected.some((a) => a.after.byEstimate)) cautions.push('The time on the bus is an estimate, so the delay is an estimate too.');
  }
  return { changed, next, changes: changed ? inputChanges(p, next, ref) : [], current, candidate, affected, blocking, cautions };
}

/** What decides a result: a missing input, the bus, or the largest part of its delay. */
export function governs(r: ReceiverDelay): string {
  if (!r.busMs) return 'Bus capacity';
  if (r.missing.length) return `${r.missing[0].startsWith('Invalid input') ? '' : 'Missing input: '}${r.missing.join('; ')}`;
  const parts: [DelayPart, number][] = [['specified', r.specifiedMs!], ['access', r.accessMs!.worst], ['frame', r.frameMs], ['receive', r.sampling.sampleMs!.worst], ['method', r.sampling.methodMs!.worst]];
  const [part, ms] = parts.reduce((a, b) => (b[1] > a[1] ? b : a));
  return `${TERMS[part].label}, ${ms.toFixed(2)} ms`;
}

export interface Preview {
  /** The exact project the preview was worked out from. */
  basis: Project;
  next: Project;
  changes: InputChange[];
  lrus: string[];
  signals: string[];
  loads: { bus: string; before: string; after: string; ceiling: string }[];
  /** Other messages that reach the LRU whose sampling changes. */
  sharing: { messageId: string; name: string; buses: string[]; signals: string[] }[];
  affected: Affected[];
  blocking: string[];
  cautions: string[];
}

export function previewOf(p: Project, ref: PathRef, c: Candidate): Preview | undefined {
  const cmp = compare(p, ref, c);
  if (!cmp?.changed || !cmp.candidate.result || !cmp.current.result) return undefined;
  const { next, changes, affected, blocking, cautions } = cmp;
  const was = cmp.current.result.path;
  const now = cmp.candidate.result.path;
  const [oldDevice, device] = [p, next].map((x) => deviceById(x, ref.receiver));
  const frameChanged = was.frame.rateHz !== now.frame.rateHz;
  const receiverChanged = oldDevice !== device;
  const receives = receiverChanged ? next.messages.filter((m) => roleOf(next, m.id, ref.receiver) === 'S') : [];
  const names = (ids: string[]) => ids.map((id) => signalById(next, id)?.name ?? id);
  return {
    basis: p, next, changes, affected, blocking, cautions,
    lrus: [...new Set([...(frameChanged ? [...sendersOf(next, now.realization), ...now.receivers] : []), ref.receiver, ...affected.map((a) => a.ref.receiver)])],
    signals: [...new Set([...(frameChanged ? names(frameSignals(next, now.realization, now.frame).signalIds) : []), ...receives.flatMap((m) => names(m.signalIds)), ...affected.map((a) => a.after.path.signal.name)])],
    loads: frameChanged ? [{ bus: now.bus.name, before: `${cmp.current.load.pct.toFixed(2)}%`, after: `${cmp.candidate.load.pct.toFixed(2)}%`, ceiling: now.bus.loadLimitPct === undefined ? 'Not set' : `${now.bus.loadLimitPct}%` }] : [],
    sharing: receives.filter((m) => m.id !== now.message.id).map((m) => ({ messageId: m.id, name: calledWithSource(next, m), buses: carrierBuses(next, m.id, ref.receiver), signals: names(m.signalIds) })),
  };
}

/** The changed project, or the one given when it is no longer the one the preview was worked out from. */
export const applyPreview = (p: Project, preview: Preview): Project => (p === preview.basis && !preview.blocking.length ? preview.next : p);
