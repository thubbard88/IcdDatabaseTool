import { designOfStored, keptToShow } from '../../../storage/records';
import type { Basis, Project } from '../../../core/model/types';
import { analogDelays, analogPaths, columnOf, timedPaths, type AnalogDelay, type DelayColumn } from '../analogDelay';
import { baselineProject, exportProblem, GENERATOR } from '../baselines';
import { estimateBasis } from '../busBound';
import { busLoad, loadAssumption } from '../busLoad';
import { partOf, type DelayPart } from '../delayModel';
import { analogKey, arrange, delayRows, filterRows, groupOrder, isAnalogDelay, isFiltered, searchRows, type DelayRow } from '../delayView';
import { receiverDelays, slowText, type DelayStatus, type ReceiverDelay } from '../endToEndDelay';
import { frameAddress, frameName } from '../frames';
import { addressWords, carriesChannels, withBusTypes } from '../../../core/protocols';
import { hasSeveralSources } from '../interfaceNames';
import { subscriptionOf } from '../sources';
import { busByName, deviceById, list, plural, signalById } from '../routing';
import { methodChoice, methodLabel } from '../sampling';
import { checksum } from '../sha256';
import { pendingOf } from '../shared';
import { timingPaths, transmissionText, type TimingPath } from '../timing';
import { compare, previewOf, type Candidate, type InputChange, type Preview } from '../timingCandidate';
import { refKey, refOf, type PathRef } from '../timingSelection';
import { outcomeVerdict } from '../verdict';
import { short, signed, stamp } from './format';
import { reconcile, subscriptionKey, type Subscription } from './reconcile';
import { NO_FILTER, filterText, inScope, scopeText, type Filter, type Matchable, type Scope } from './scope';

/**
 * One latency report, worked out once from one snapshot. The preview, the PDF
 * and the CSV only word what is in here, so their counts cannot disagree.
 *
 * Everything is computed over the whole project first. Scope and filters then
 * choose what to show, so bus load and delays always count all traffic.
 */

export interface ReportInput {
  project: Project;
  /** The project as it is, or a released baseline by label. */
  source: { kind: 'working'; unsaved: boolean } | { kind: 'baseline'; label: string };
  scope: Scope;
  filter: Filter;
  /** Explain the limiting, late and incomplete paths, or every one. */
  breakdown: 'limiting' | 'every';
  /** Trial values from the Timing screen. Compared, never applied. */
  candidate?: { ref: PathRef; values: Candidate };
  /** What the reader should call the project: the data has no name for it. */
  projectName?: string;
  now: Date;
  timeZone: string;
}

/** One part of a delay. A zero is a known zero; anything unknown says why instead. */
export type PartFigure = { nominal: number; worst: number; atLeast?: boolean } | { none: string };
/** An analog path has a conversion part, with its filters and settling, in place of the two parts of a bus. */
export type Parts = Record<DelayPart, PartFigure> & { conversion?: PartFigure };

/** One term of an analog path, with what it rests on. */
export interface AnalogTerm {
  label: string;
  device: string;
  column: DelayColumn;
  /** Absent when it is not known: `missing` then says what is needed. */
  ms?: { nominal: number; worst: number };
  basis?: Basis | 'derived';
  ref?: string;
  note?: string;
  missing?: string;
}

export interface AnalogFigures {
  /** The source has no converter, so it has no update rate either. */
  continuous: boolean;
  /** False when the receiver has no converter, so its sampling setting plays no part. */
  sampled: boolean;
  terms: AnalogTerm[];
  /** Whether each converter has time for its work: "DCU: 0.7 ms of 5 ms. It fits." */
  schedules: string[];
}

/** The figures of one path, for the design or for the candidate. Unrounded. */
export interface Figures {
  status: DelayStatus;
  byEstimate: boolean;
  /** Over the end-to-end limit, or without any limit to its delay. */
  late: boolean;
  /** End-to-end limit. Without one there is a delay, and no margin or verdict. */
  limitMs?: number;
  /** Why the publisher cannot meet the specified delay at this rate. */
  slow?: string;
  /** Totals, absent while incomplete or overloaded. */
  nominalMs?: number;
  worstMs?: number;
  marginMs?: number;
  /** The part that is known. Absent only when overloaded. */
  knownNominalMs?: number;
  knownWorstMs?: number;
  knownMarginMs?: number;
  /** Absent on an analog path whose source is continuous or has no rate stated. */
  frameHz?: number;
  receiverHz?: number;
  method: string;
  parts: Parts;
  /** Why it is incomplete or has no finite delay. */
  reasons: string[];
  /** What the time on the bus, or on the analog link, rests on. */
  busBasis: string;
  /** Only on an analog path. */
  analog?: AnalogFigures;
}

export interface Row extends Figures {
  /** Short name used across the report: P001. Numbered over the whole project, so it does not depend on the scope. */
  key: string;
  /** Stable IDs of realization, frame, signal and receiver. */
  id: string;
  publisher: string;
  receiver: string;
  /** Which subscription of the receiver it serves. */
  subscription?: string;
  message: string;
  messageId: string;
  realizationId: string;
  bus: string;
  protocol: string;
  frameId: string;
  /** "0x18F", "label 206" or "no frame ID". The channel ID on an analog link. */
  frame: string;
  signal: string;
  signalId: string;
  requiredHz?: number;
  /** Nobody has stated a rate, which is not the same as a signal sent on change, which needs none. */
  rateNotStated?: boolean;
  /** Decides the smallest finite margin of its receiver, alone or tied. Where no path there has a limit, the slowest delay. */
  limiting: boolean;
  candidate?: Figures;
}

export interface Tally {
  paths: number;
  signals: number;
  /** Over the limit with a finite figure, incomplete ones whose known part is already over included. */
  over: number;
  /** Of those, how many are incomplete. */
  overIncomplete: number;
  overloaded: number;
  incomplete: number;
  /** Complete, with a limit and not over it. */
  within: number;
  /** No end-to-end limit, so nothing to judge the delay by. */
  unlimited: number;
  /** Sent too slowly for the specified delay. */
  slow: number;
  estimated: number;
  bounded: number;
}

export interface ReceiverSummary {
  receiver: string;
  buses: string[];
  readRate: string;
  method: string;
  tally: Tally;
  /** Subscriptions with no modelled path. */
  uncovered: number;
  minMarginMs?: number;
  /** Slowest complete delay. */
  slowestMs?: number;
  /** Paths with that margin, ties included, or with that delay when none has a limit. */
  limiting: string[];
  candidate?: { minMarginMs?: number; slowestMs?: number; limiting: string[]; tally: Tally };
}

/** Paths whose delay is worked out in exactly the same way, explained once. */
export interface Explanation {
  id: string;
  receiver: string;
  bus: string;
  frames: string[];
  current: Figures;
  candidate?: Figures;
  /** "135 bits / 500000 bit/s". Absent on an analog link. */
  transmission?: string;
  rows: string[];
}

export interface BusRow {
  bus: string;
  protocol: string;
  /** Absent on an analog link, which has no load. */
  loadPct?: number;
  ceilingPct?: number;
  over: boolean;
  basis: string;
  assumption?: string;
  candidatePct?: number;
}

export interface CandidateReport {
  changes: InputChange[];
  loads: Preview['loads'];
  lrus: string[];
  tally: Tally;
  /** Shown paths whose figures the candidate touches. */
  affected: string[];
  /** Affected paths this report leaves out, and those of them that would become late. */
  affectedOutside: number;
  newlyLateOutside: number;
  newlyLate: string[];
  noLongerLate: string[];
  /** Limiting paths the candidate does nothing for. */
  unchangedLimiting: string[];
  blocking: string[];
  cautions: string[];
}

export interface PriorityItem {
  text: string;
  rows: string[];
}

export interface Report {
  title: string;
  projectName: string;
  snapshot: { kind: 'working' | 'baseline'; title: string; state: string; checksum: string };
  generated: string;
  /** For the date inside the file. */
  createdAt: string;
  tool: string;
  scope: string;
  filters: string;
  breakdown: ReportInput['breakdown'];
  headline: string;
  evidence: string;
  /** Only `good` may be read as a pass. */
  tone: 'bad' | 'open' | 'good';
  notices: string[];
  /** Paths in the whole project, and how many of them are left out. */
  total: number;
  excluded: number;
  tally: Tally;
  subscriptions: { requested: number; modelled: number; uncovered: number; excluded: number };
  receivers: ReceiverSummary[];
  rows: Row[];
  omissions: Subscription[];
  leftOutRoutes: Subscription[];
  explanations: Explanation[];
  buses: BusRow[];
  comparison?: CandidateReport;
  /** Some message comes from several LRUs, so lists that name a message say from which. */
  bySource?: true;
  priorities: PriorityItem[];
}

/** Closer than this is a tie: only rounding in the last binary digits. */
const TIE_MS = 1e-9;

function figures(r: ReceiverDelay): Figures {
  const { bound } = r.path;
  const parts = Object.fromEntries((['specified', 'access', 'frame', 'receive', 'method'] as const).map((k) => {
    const v = partOf(r, k);
    return [k, 'none' in v ? { none: v.none } : { nominal: v.nominal, worst: v.worst, ...(v.atLeast ? { atLeast: true } : {}) }];
  })) as Parts;
  return {
    status: r.status, byEstimate: r.byEstimate, late: r.late, limitMs: r.limitMs, slow: r.path.slow ? slowText(r.specifiedMs!, r.path.frame.rateHz) : undefined, nominalMs: r.nominalMs, worstMs: r.worstMs, marginMs: r.marginMs,
    knownNominalMs: r.knownMs?.nominal, knownWorstMs: r.knownMs?.worst, knownMarginMs: r.knownMarginMs,
    frameHz: r.path.frame.rateHz, receiverHz: r.sampling.rateHz, method: methodLabel(r.sampling.choice), parts,
    reasons: [...(bound.status === 'overload' ? [bound.reason.replace(/\.$/, '')] : []), ...r.missing],
    busBasis: bound.status === 'bounded' ? 'Proven bound, without bus errors.' : bound.status === 'overload' ? `No limit. ${bound.reason}` : `${estimateBasis(bound).replace('An e', 'E')} ${bound.reason}`,
  };
}

/** An analog part is the sum of its terms. One that is not known makes it a lower bound, or leaves nothing to say. */
function analogPart(terms: AnalogTerm[], column: DelayColumn): PartFigure {
  const own = terms.filter((t) => t.column === column);
  if (!own.length) return { none: 'Not applicable' };
  const known = own.flatMap((t) => (t.ms ? [t.ms] : []));
  if (!known.length) return { none: 'Not stated' };
  const sum = (which: 'nominal' | 'worst') => known.reduce((n, x) => n + x[which], 0);
  return { nominal: sum('nominal'), worst: sum('worst'), ...(known.length < own.length ? { atLeast: true } : {}) };
}

function analogFigures(p: Project, r: AnalogDelay): Figures {
  const device = deviceById(p, r.receiver);
  const { source } = r.channel;
  const sampled = r.end.kind === 'converter';
  const terms = r.terms.map((t): AnalogTerm => ({ label: t.label, device: t.device, column: columnOf(t.key), ms: t.ms, basis: t.basis, ref: t.ref, note: t.note, missing: t.missing }));
  const over = r.schedules.filter((s) => s.over).map((s) => `The converter of ${s.device} cannot keep up: it needs ${s.text}`);
  return {
    status: r.status, byEstimate: r.byEstimate, late: r.late, limitMs: r.limitMs, slow: r.slow, nominalMs: r.nominalMs, worstMs: r.worstMs, marginMs: r.marginMs,
    knownNominalMs: r.knownMs?.nominal, knownWorstMs: r.knownMs?.worst, knownMarginMs: r.knownMarginMs,
    frameHz: source.kind === 'converter' ? source.updateRateHz : undefined, receiverHz: sampled ? device?.sampling?.rateHz : undefined, method: sampled ? methodLabel(methodChoice(p, device)) : 'Not sampled',
    parts: { specified: analogPart(terms, 'specified'), access: { none: 'Not applicable' }, frame: { none: 'Not applicable' }, conversion: analogPart(terms, 'conversion'), receive: analogPart(terms, 'receive'), method: analogPart(terms, 'method') },
    reasons: [...over, ...r.missing],
    busBasis: over.length ? `Analog link. No limit. ${over.join('. ')}.` : r.estimates.length ? `Analog link. Estimate, because these are not datasheet limits: ${r.estimates.join(', ')}.` : 'Analog link. Every delay that is stated is a datasheet limit.',
    analog: {
      continuous: source.kind === 'direct', sampled, terms,
      schedules: r.schedules.map((s) => `${s.device}: ${s.text}. ${s.over ? 'It cannot keep up' : s.missing.length ? `Not stated: ${s.missing.join(', ')}` : 'It fits'}.`),
    },
  };
}

const figuresFor = (p: Project, r: ReceiverDelay | AnalogDelay) => (isAnalogDelay(r) ? analogFigures(p, r) : figures(r));

const figuresOf = ({ status, byEstimate, late, limitMs, slow, nominalMs, worstMs, marginMs, knownNominalMs, knownWorstMs, knownMarginMs, frameHz, receiverHz, method, parts, reasons, busBasis, analog }: Figures): Figures =>
  ({ status, byEstimate, late, limitMs, slow, nominalMs, worstMs, marginMs, knownNominalMs, knownWorstMs, knownMarginMs, frameHz, receiverHz, method, parts, reasons, busBasis, ...(analog ? { analog } : {}) });

/** In the order of the receiver delay list: by receiver, then what has no finite result, then the smallest margin. */
function allRows(p: Project, delays: DelayRow[], after: { p: Project; results: Map<string, ReceiverDelay | AnalogDelay> } | undefined): Row[] {
  const ordered = arrange(delays, { ...NO_FILTER, group: 'receiver', sort: 'margin', descending: false }, groupOrder(p, 'receiver')).flatMap((g) => g.rows);
  const digits = Math.max(3, String(ordered.length).length);
  return ordered.map(({ key: id, detail: r, publishers, signal: { id: signalId }, message }, i): Row => {
    const next = after?.results.get(id);
    const { realization, bus } = isAnalogDelay(r) ? r.item : r.path;
    const signal = signalById(p, signalId)!;
    const subscription = subscriptionOf(p, message.id, r.receiver);
    const base = {
      ...figuresFor(p, r), key: `P${String(i + 1).padStart(digits, '0')}`, id, limiting: false, receiver: r.receiver, publisher: list(publishers) || 'No publisher',
      message: message.name, messageId: message.id, realizationId: realization.id, bus: bus.name, protocol: bus.protocol,
      signal: signal.name, signalId, requiredHz: signal.onChange ? undefined : signal.rateHz, ...(!signal.onChange && signal.rateHz === undefined ? { rateNotStated: true } : {}),
      ...(next ? { candidate: figuresFor(after!.p, next) } : {}), ...(subscription ? { subscription } : {}),
    };
    if (isAnalogDelay(r)) return { ...base, frameId: r.channel.id, frame: r.channel.id };
    const { frame } = r.path;
    const name = frameName(bus, frame);
    return {
      ...base, frameId: frame.id,
      // A label is its own address, so it is not written twice.
      frame: addressWords(bus).isName && name ? name : [name, frameAddress(bus, frame)].filter(Boolean).join(' ') || `no ${addressWords(bus).noun}`,
    };
  });
}

const matchable = (r: Row): Matchable => ({ signalId: r.signalId, messageId: r.messageId, receiver: r.receiver, buses: [r.bus] });

function tallyOf(rows: (Figures & { signalId: string })[]): Tally {
  const count = (test: (r: Figures) => boolean) => rows.filter(test).length;
  return {
    paths: rows.length, signals: new Set(rows.map((r) => r.signalId)).size, over: count((r) => r.late && r.status !== 'overloaded'), overIncomplete: count((r) => r.late && r.status === 'incomplete'),
    overloaded: count((r) => r.status === 'overloaded'), incomplete: count((r) => r.status === 'incomplete'), within: count((r) => r.limitMs !== undefined && !r.late && r.status !== 'incomplete'), unlimited: count((r) => r.limitMs === undefined), slow: count((r) => !!r.slow),
    estimated: count((r) => r.status === 'estimated'), bounded: count((r) => r.status === 'bounded'),
  };
}

/** The smallest finite margin, compared before rounding, and every path that has it. Without any limit, the slowest delay instead. */
function smallest(rows: { key: string; marginMs?: number; worstMs?: number }[]): { minMarginMs?: number; slowestMs?: number; limiting: string[] } {
  const timed = rows.filter((r) => r.worstMs !== undefined);
  if (!timed.length) return { limiting: [] };
  const slowestMs = timed.reduce((m, r) => Math.max(m, r.worstMs!), 0);
  const finite = rows.filter((r) => r.marginMs !== undefined);
  if (!finite.length) return { slowestMs, limiting: timed.filter((r) => slowestMs - r.worstMs! < TIE_MS).map((r) => r.key) };
  const min = finite.reduce((m, r) => Math.min(m, r.marginMs!), Infinity);
  return { minMarginMs: min, slowestMs, limiting: finite.filter((r) => r.marginMs! - min < TIE_MS).map((r) => r.key) };
}

function receiverSummaries(p: Project, rows: Row[], uncovered: Subscription[]): ReceiverSummary[] {
  return p.devices.flatMap((d): ReceiverSummary[] => {
    const own = rows.filter((r) => r.receiver === d.id);
    const open = uncovered.filter((s) => s.receiver === d.id);
    if (!own.length && !open.length) return [];
    // One LRU has one sampling setting, so any path that uses it can speak for it.
    const voice = own.find((r) => r.analog?.sampled !== false);
    const next = own.flatMap((r) => (r.candidate ? [{ ...r.candidate, key: r.key, signalId: r.signalId }] : []));
    return [{
      receiver: d.id, buses: [...new Set(own.map((r) => r.bus))], tally: tallyOf(own), uncovered: open.length, ...smallest(own),
      readRate: !own.length ? 'No path' : !voice ? 'Not sampled' : voice.receiverHz ? `${voice.receiverHz} Hz` : 'Not configured', method: (voice ?? own[0])?.method ?? 'No path',
      ...(next.length ? { candidate: { ...smallest(next), tally: tallyOf(next) } } : {}),
    }];
  });
}

/** Groups paths when every term, and every input shown with it, is equal. Their limits may differ. */
function explain(rows: Row[], pathOf: Map<string, TimingPath>, every: boolean): Explanation[] {
  const groups = new Map<string, Row[]>();
  const calculation = (f: Figures | undefined) => f && { ...figuresOf(f), late: undefined, limitMs: undefined, marginMs: undefined, knownMarginMs: undefined };
  for (const r of rows) {
    const path = pathOf.get(r.id);
    const key = JSON.stringify([r.receiver, r.bus, path && transmissionText(path), calculation(r), calculation(r.candidate)]);
    const group = groups.get(key);
    if (group) group.push(r);
    else groups.set(key, [r]);
  }
  return [...groups.values()]
    .filter((g) => every || g.some((r) => r.late || r.slow || r.limiting || r.status === 'incomplete' || r.candidate?.late))
    .map((g, i) => {
      const path = pathOf.get(g[0].id);
      return {
        id: `E${i + 1}`, receiver: g[0].receiver, bus: g[0].bus, frames: [...new Set(g.map((r) => r.frame))], current: figuresOf(g[0]), candidate: g[0].candidate,
        transmission: path && transmissionText(path), rows: g.map((r) => r.key),
      };
    });
}

/** Why paths have no finite delay: the load on a bus, the schedule of a converter, or both. */
function overloadCause(rows: Row[]): string {
  const stuck = rows.filter((r) => r.status === 'overloaded');
  const analog = stuck.filter((r) => r.analog).length;
  return !analog ? 'the bus is overloaded' : analog === stuck.length ? 'a converter cannot keep up' : 'a bus is overloaded or a converter cannot keep up';
}

/** The finding, kept apart from how good the evidence for it is. */
function headline(t: Tally, uncovered: number, rows: Row[]): Pick<Report, 'headline' | 'tone'> {
  if (!t.paths) return { headline: 'No receiver path is modelled here, so there is no result. This is not a pass.', tone: 'open' };
  const of = `of ${plural(t.paths, 'modelled path')}`;
  const bad = [
    ...(t.over ? [`${t.over} ${of} ${t.over === 1 ? 'is' : 'are'} over the end-to-end limit`] : []),
    ...(t.overloaded ? [`${t.overloaded}${t.over ? '' : ` ${of}`} ${t.overloaded === 1 ? 'has' : 'have'} no finite delay because ${overloadCause(rows)}`] : []),
    ...(t.slow ? [`${t.slow}${t.over || t.overloaded ? '' : ` ${of}`} ${t.slow === 1 ? 'is' : 'are'} updated too slowly for the specified delay`] : []),
  ];
  if (bad.length) return { headline: bad.join(', and '), tone: 'bad' };
  const limited = t.paths - t.unlimited;
  const guessed = rows.filter((r) => r.status === 'estimated' && r.limitMs !== undefined).length;
  if (t.incomplete) return { headline: `${t.incomplete} ${of} ${t.incomplete === 1 ? 'is' : 'are'} incomplete.${limited ? ' None is known to be over its limit.' : ''}`, tone: 'open' };
  if (!limited) return { headline: `The delay of ${plural(t.paths, 'modelled path')} is worked out. No signal here has an end-to-end limit to compare it with`, tone: 'open' };
  const some = t.unlimited ? `${limited} of ${plural(t.paths, 'modelled path')} ${limited === 1 ? 'has' : 'have'} an end-to-end limit. ` : '';
  if (guessed) return { headline: `${some}None ${some ? 'of those' : of} is over its limit, but ${guessed === limited ? 'every result is' : `${plural(guessed, 'result')} ${guessed === 1 ? 'is' : 'are'}`} only an estimate`, tone: 'open' };
  if (some) return { headline: `${some}All of those are within it by a proven bound${uncovered ? `, but ${plural(uncovered, 'subscription')} could not be modelled` : ''}`, tone: 'open' };
  if (uncovered) return { headline: `All ${plural(t.paths, 'modelled path')} are within the limit, but ${plural(uncovered, 'subscription')} could not be modelled`, tone: 'open' };
  return { headline: `All ${plural(t.paths, 'modelled path')} are within the limit by a proven bound`, tone: 'good' };
}

function evidence(t: Tally): string {
  if (!t.paths) return 'There is no evidence either way.';
  const parts = [[t.bounded, 'proven'], [t.estimated, 'estimated'], [t.incomplete, 'incomplete'], [t.overloaded, 'overloaded']] as const;
  return `Evidence: ${parts.map(([n, w]) => `${n} ${w}`).join(', ')}. ${t.bounded === t.paths ? 'Processing inside the receiver is not modelled.' : 'A result that is not proven does not show compliance.'}`;
}

function prioritiesOf(receivers: ReceiverSummary[], rows: Row[], omissions: Subscription[], c: CandidateReport | undefined): PriorityItem[] {
  const out: PriorityItem[] = [];
  const say = (text: string, own: Row[] = []) => out.push({ text, rows: own.map((r) => r.key) });
  const stuck = rows.filter((r) => r.status === 'overloaded' && !r.analog);
  const behind = rows.filter((r) => r.status === 'overloaded' && r.analog);
  if (behind.length) say(`Give the converters on ${list([...new Set(behind.map((r) => r.bus))])} more time, or a lower rate. ${plural(behind.length, 'path')} there ${behind.length === 1 ? 'has' : 'have'} no finite delay.`, behind);
  if (stuck.length) say(`Reduce the load on ${list([...new Set(stuck.map((r) => r.bus))])}. ${plural(stuck.length, 'path')} there ${stuck.length === 1 ? 'has' : 'have'} no finite delay.`, stuck);
  const behindD = rows.filter((r) => r.slow);
  if (behindD.length) say(`Update ${list([...new Set(behindD.map((r) => r.signal))])} more often, or relax the specified delay. ${behindD[0].slow}`, behindD);
  for (const r of receivers.filter((x) => (x.minMarginMs ?? 0) < 0).sort((a, b) => a.minMarginMs! - b.minMarginMs!).slice(0, 3)) {
    const next = r.candidate?.minMarginMs;
    const tail = next === undefined ? '' : Math.abs(next - r.minMarginMs!) < TIE_MS ? ' The candidate does not change it.' : ` With the candidate it is ${signed(next)} ms.`;
    out.push({ text: `${r.receiver} is over the end-to-end limit on ${r.tally.over} of ${plural(r.tally.paths, 'path')}. Its smallest margin is ${signed(r.minMarginMs!)} ms.${tail}`, rows: r.limiting });
  }
  const known = rows.filter((r) => r.status === 'incomplete' && r.late);
  if (known.length) say(`${plural(known.length, 'incomplete path')} ${known.length === 1 ? 'is' : 'are'} over the limit on the known part alone.`, known);
  const open = rows.filter((r) => r.status === 'incomplete');
  if (open.length) say(`Fill in what is missing: ${list([...new Set(open.flatMap((r) => r.reasons))])}.`, open);
  if (omissions.length) say(`Settle ${plural(omissions.length, 'subscription')} without a modelled path. Each is listed with its reasons.`);
  const unproven = rows.filter((r) => r.byEstimate && r.analog);
  if (unproven.length) say(`Replace assumed and measured delays on ${list([...new Set(unproven.map((r) => r.bus))])} with datasheet limits before relying on these delays.`, unproven);
  const guessed = rows.filter((r) => r.byEstimate && !r.analog);
  if (guessed.length) say(`Record frame priorities and transmit order on ${list([...new Set(guessed.map((r) => r.bus))])} before relying on these delays. The time on the bus is an estimate there.`);
  if (c?.newlyLate.length) out.push({ text: `The candidate would make ${plural(c.newlyLate.length, 'path')} late.`, rows: c.newlyLate });
  return out;
}

function freeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }
  return value;
}

/** The project a report is about, with what identifies it, or why there is none. */
function snapshotOf({ project, source }: ReportInput): { p: Project; snapshot: Report['snapshot'] } | { problem: string } {
  if (source.kind === 'baseline') {
    const b = project.baselines.find((x) => x.label === source.label);
    const problem = b ? exportProblem(b) : `Baseline ${source.label} is not in this project.`;
    if (problem || !b?.snapshot) return { problem: problem ?? '' };
    return {
      p: baselineProject(project, b)!,
      snapshot: { kind: 'baseline', title: `Baseline ${b.label}${b.revision ? `, revision ${b.revision}` : ''}`, state: `${b.state} snapshot. Later edits are not in it.`, checksum: b.checksum ?? checksum(b.snapshot) },
    };
  }
  const pending = pendingOf(project).length;
  const rev = project.history[0]?.rev;
  return {
    p: project,
    snapshot: {
      kind: 'working', title: `Working copy based on baseline ${project.baseline}${rev ? `, revision ${rev}` : ''}`,
      state: `Draft, not a release. ${pending ? `${plural(pending, 'item')} changed since the last commit` : 'No uncommitted changes'}${source.unsaved ? ', and it holds edits that are not saved' : ''}.`,
      checksum: checksum(designOfStored(keptToShow(project))),
    },
  };
}

export function buildReport(input: ReportInput): { report: Report } | { problem: string } {
  const taken = snapshotOf(input);
  if ('problem' in taken) return taken;
  return withBusTypes(taken.p.busTypes, () => reportOn(input, taken));
}

function reportOn(input: ReportInput, { p, snapshot }: { p: Project; snapshot: Report['snapshot'] }): { report: Report } | { problem: string } {
  const where = scopeText(p, input.scope);
  if (where.problem) return { problem: where.problem };

  // The whole project first.
  const paths = timingPaths(p);
  const results = receiverDelays(paths);
  const cmp = input.candidate && compare(p, input.candidate.ref, input.candidate.values, paths);
  const preview = cmp?.changed ? previewOf(p, input.candidate!.ref, input.candidate!.values) : undefined;
  // Worked out here and not taken from the shared results, because p can be a baseline.
  const analogIn = (x: Project) => analogDelays(timedPaths(analogPaths(x)));
  const analog = analogIn(p);
  const after = cmp && preview ? {
    p: cmp.next,
    results: new Map<string, ReceiverDelay | AnalogDelay>([...receiverDelays(cmp.candidate.paths).map((r) => [refKey(refOf(r)), r] as const), ...analogIn(cmp.next).map((r) => [analogKey(r), r] as const)]),
  } : undefined;
  const delays = delayRows(p, results, analog);
  const everyRow = allRows(p, delays, after);
  const subscriptions = reconcile(p, results, analog);

  // Then what the reader asked to see.
  const keysOf = (rows: DelayRow[]) => new Set(rows.map((r) => r.key));
  const found = keysOf(searchRows(delays, input.filter.search));
  const passed = keysOf(filterRows(delays, input.filter));
  const near = everyRow.filter((r) => inScope(input.scope, matchable(r)) && found.has(r.id));
  const chosen = near.filter((r) => passed.has(r.id));
  const subKey = (r: Row) => subscriptionKey(r.messageId, r.signalId, r.receiver);
  const nearKeys = new Set(near.map(subKey));
  const open = subscriptions.filter((s) => !s.modelled && inScope(input.scope, s))
    .map((s) => ({ s, words: [s.signal, s.signalId, s.message, s.messageId, s.receiver, ...s.buses].join(' ').toLowerCase() }));
  const openFound = new Set(searchRows(open, input.filter.search).map((x) => x.s));
  // A filter on status says nothing about what has no result, so subscriptions stay in.
  const subs = subscriptions.filter((s) => (s.modelled ? nearKeys.has(subscriptionKey(s.messageId, s.signalId, s.receiver)) : openFound.has(s)));
  const omissions = subs.filter((s) => !s.modelled);

  const receivers = receiverSummaries(p, chosen, omissions);
  const limiting = new Set(receivers.flatMap((r) => r.limiting));
  const rows = chosen.map((r) => ({ ...r, limiting: limiting.has(r.key) }));
  const tally = tallyOf(rows);

  const usedBuses = [...new Set([...rows.map((r) => r.bus), ...(preview?.loads.map((l) => l.bus) ?? [])])];
  const buses = usedBuses.map((name): BusRow => {
    const bus = busByName(p, name)!;
    const basis = [...new Set(everyRow.filter((r) => r.bus === name).map((r) => r.busBasis))].join(' ') || 'No timed path.';
    if (carriesChannels(bus)) return { bus: name, protocol: bus.protocol, over: false, basis };
    const load = busLoad(p, bus);
    return {
      bus: name, protocol: bus.protocol, loadPct: load.pct, ceilingPct: bus.loadLimitPct, over: load.over || load.pct >= 100, assumption: [load.understated && `${load.understated}, so the load is understated.`, loadAssumption(bus)].filter(Boolean).join(' ') || undefined,
      basis,
      ...(cmp && preview ? { candidatePct: busLoad(cmp.next, busByName(cmp.next, name)!).pct } : {}),
    };
  });

  let comparison: CandidateReport | undefined;
  if (preview) {
    const touched = new Set([
      ...preview.affected.map((a) => refKey(a.ref)),
      // The sampling of an LRU also sets when it reads its analog inputs.
      ...everyRow.filter((r) => r.analog && r.candidate && JSON.stringify(figuresOf(r)) !== JSON.stringify(figuresOf(r.candidate))).map((r) => r.id),
    ]);
    const shown = new Set(rows.map((r) => r.id));
    const outside = everyRow.filter((r) => touched.has(r.id) && !shown.has(r.id));
    const newly = (r: Row) => !r.late && !!r.candidate?.late;
    const keys = (test: (r: Row) => boolean) => rows.filter(test).map((r) => r.key);
    comparison = {
      changes: preview.changes, loads: preview.loads, lrus: preview.lrus, blocking: preview.blocking, cautions: preview.cautions,
      tally: tallyOf(rows.flatMap((r) => (r.candidate ? [{ ...r.candidate, signalId: r.signalId }] : []))),
      affected: keys((r) => touched.has(r.id)), affectedOutside: outside.length, newlyLateOutside: outside.filter(newly).length,
      newlyLate: keys(newly), noLongerLate: keys((r) => r.late && !!r.candidate && !r.candidate.late),
      unchangedLimiting: keys((r) => r.limiting && r.candidate?.worstMs !== undefined && Math.abs(r.candidate.worstMs - r.worstMs!) < TIE_MS),
    };
  }

  const listed = new Set(subscriptions.map((s) => subscriptionKey(s.messageId, s.signalId, s.receiver)));
  const extra = rows.filter((r) => !listed.has(subKey(r))).map((r) => r.key);
  const notices = [
    ...(isFiltered(input.filter) ? [`Filtered by ${filterText(input.filter)}. ${plural(everyRow.length - rows.length, 'path')} of ${everyRow.length} ${everyRow.length - rows.length === 1 ? 'is' : 'are'} left out, so the finding is about the rest only.`] : []),
    ...(input.candidate && !preview ? ['The candidate was left out: it changes nothing, or its path is not in this version of the project.'] : []),
    ...(extra.length ? [`${plural(extra.length, 'path')} here ${extra.length === 1 ? 'carries a signal its message does' : 'carry signals their messages do'} not list. They are timed all the same, and are not counted as subscriptions.`] : []),
  ];
  const report: Report = {
    title: input.scope.kind === 'project' ? 'Latency report' : `Latency report: ${where.text}`,
    projectName: input.projectName?.trim() || 'Not named', snapshot, generated: stamp(input.now, input.timeZone), createdAt: input.now.toISOString(), tool: GENERATOR, scope: where.text,
    filters: filterText(input.filter),
    breakdown: input.breakdown, ...headline(tally, omissions.length, rows), evidence: evidence(tally), notices, total: everyRow.length, excluded: everyRow.length - rows.length, tally,
    subscriptions: { requested: subs.length, modelled: subs.length - omissions.length, uncovered: omissions.length, excluded: subscriptions.length - subs.length },
    receivers, rows, omissions, leftOutRoutes: subs.filter((s) => s.routesLeftOut.length),
    explanations: explain(rows, new Map(results.map((r) => [refKey(refOf(r)), r.path])), input.breakdown === 'every'),
    buses, comparison, ...(hasSeveralSources(p) ? { bySource: true as const } : {}), priorities: prioritiesOf(receivers, rows, omissions, comparison),
  };
  // Copied, so that nothing in the report is shared with the project it came from.
  return { report: freeze(structuredClone(report)) };
}

/** What became of a path, in words that never claim more than is known. */
export function resultText(f: Figures): string {
  return `${outcomeVerdict(f)}: ${resultWords(f)}`;
}
function resultWords(f: Figures): string {
  if (f.status === 'overloaded') return f.limitMs === undefined ? 'overloaded, no finite delay' : 'overloaded, no finite margin';
  if (f.limitMs === undefined) return f.status === 'incomplete' ? 'incomplete' : `no end-to-end limit, delay ${f.byEstimate ? 'estimated' : 'proven'}`;
  if (f.status === 'incomplete') return f.late ? 'over the limit on its known part, incomplete' : 'incomplete, not a pass';
  const basis = f.byEstimate ? 'estimated' : 'proven';
  if (f.marginMs === 0) return `exactly at the limit, ${basis}`;
  return f.late ? `over the limit, ${basis}` : f.byEstimate ? 'within the limit by estimate only' : 'within the limit, proven';
}

/** The margin as printed. An incomplete path gives the best it could be, and an overload gives none. */
export function marginOf(f: Figures): string {
  if (f.limitMs === undefined) return 'No limit';
  if (f.marginMs !== undefined) return signed(f.marginMs);
  return f.knownMarginMs === undefined ? 'None' : `at most ${signed(f.knownMarginMs)}`;
}

/** A total delay as printed. What cannot be added up is named, not left blank. */
export function delayOf(f: Figures, which: 'nominal' | 'worst'): string {
  const [total, known] = which === 'nominal' ? [f.nominalMs, f.knownNominalMs] : [f.worstMs, f.knownWorstMs];
  if (known === undefined) return 'No limit';
  return total !== undefined ? total.toFixed(2) : `at least ${known.toFixed(2)}`;
}

export function partText(part: PartFigure, which: 'nominal' | 'worst'): string {
  return 'none' in part ? part.none : `${part.atLeast ? 'at least ' : ''}${part[which].toFixed(2)}`;
}

/** The sum behind a delay, with a word in place of each part that is not known. An overloaded bus has none. */
export function sumText(f: Figures, which: 'nominal' | 'worst'): string | undefined {
  const { specified, access, frame, conversion, receive, method } = f.parts;
  const [total, known] = which === 'nominal' ? [f.nominalMs, f.knownNominalMs] : [f.worstMs, f.knownWorstMs];
  if (known === undefined) return undefined;
  const figure = (part: PartFigure, name: string) => ('none' in part ? `${name} (${part.none.toLowerCase()})` : `${part.atLeast ? 'at least ' : ''}${short(part[which])}`);
  if (conversion) {
    const parts = ([[specified, 'specified delay'], [conversion, 'conversion and filters'], [receive, 'receiver wait'], [method, 'reconstruction']] as const).filter(([part]) => !('none' in part && part.none === 'Not applicable'));
    return `${parts.map(([part, name]) => figure(part, name)).join(' + ')} = ${total === undefined ? 'at least ' : ''}${short(total ?? known)} ms`;
  }
  if ('none' in access || 'none' in frame) return undefined;
  return `${figure(specified, 'specified delay')} + ${short(access[which] + frame[which])} + ${figure(receive, 'receiver wait')} + ${figure(method, 'reconstruction')} = ${total === undefined ? 'at least ' : ''}${short(total ?? known)} ms`;
}

/** "latency-report-ICD-MSG-0142-working-1a2b3c4d.pdf" */
export function reportFileName(input: Pick<ReportInput, 'scope' | 'source' | 'filter'>, r: { snapshot: { checksum: string } }, extension: 'pdf' | 'csv'): string {
  const parts = ['latency-report', input.scope.id ?? '', isFiltered(input.filter) ? 'filtered' : '', input.source.kind === 'baseline' ? `baseline-${input.source.label}` : 'working', r.snapshot.checksum.slice(0, 8)];
  return `${parts.map((x) => x.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')).filter(Boolean).join('-')}.${extension}`;
}
