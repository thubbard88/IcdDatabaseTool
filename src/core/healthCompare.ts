import { baselineDesign, exportProblem } from './baselines';
import { cellsOf, rowsOfLru } from './bindings/cells';
import { columnOfTarget } from './bindings/columns';
import { BUILT_IN_TARGETS, INTEGRATION_KEYS } from './bindings/data';
import { designAlone } from './bindings/designAlone';
import { isNoPath, subjectOf } from './bindings/rows';
import type { Finding, FindingTarget } from './checks/types';
import { coverageOf, coveredKey, projectOf, shortOf, type Coverage, type Covered } from './covered';
import { isAboutCoverage, sortFindings } from './dispositions';
import { lostCoverage, matchOf, type CoverageFinding } from './lostCoverage';
import type { Baseline, Disposition, Project } from './model/types';
import { once } from './once';
import type { ScreenId, Target } from './places';
import { withBusTypes } from './protocols';
import { plural } from './routing';
import { checksOf, deliveriesOf } from './shared';

/**
 * Two versions of the design, held against each other figure by figure for an integration review (issue 410): a baseline
 * with another one, or with the working copy. Both sides are worked out the same way, by the checks and deliveries of this
 * version of the program, and records are matched by permanent ID as lost coverage matches them. It changes nothing.
 */

/** Said of the working copy where a label of a baseline is said of a baseline. */
export const WORKING = 'Working copy';

export type ChangeKind = 'scope' | 'mended' | 'new' | 'reopened' | 'accepted';
export const CHANGE_WORDS: Record<ChangeKind, string> = { scope: 'Scope', mended: 'Mended', new: 'New', reopened: 'Open again', accepted: 'Accepted' };
export const CHANGE_KINDS = Object.keys(CHANGE_WORDS) as ChangeKind[];

export type FigureId = 'signals' | 'connected' | 'verified' | 'unresolved' | 'errors' | 'accepted' | 'missing';

export interface Link { screen: ScreenId; param?: string; target?: Target }
/** One record behind a figure, with what each side says of it. */
export interface ComparedRecord {
  key: string;
  name: string;
  detail?: string;
  /** Undefined where nothing about it changes the figure. */
  kind?: ChangeKind;
  /** Undefined where the side does not have the record. */
  before?: string;
  after?: string;
  /** Whether each side has it in the number of the figure. */
  in: [boolean, boolean];
  why?: string;
  /** Where the record is in the working copy. None where it is not there any more. */
  link?: Link;
}
export interface Count { count: number; /** What the count is out of. Absent for a plain count. */ total?: number }
export interface Figure {
  id: FigureId;
  label: string;
  /** What is counted, and out of what. */
  unit: string;
  before?: Count;
  after?: Count;
  /** Of the count, and in percentage points where there is a share on both sides. */
  change?: { count: number; points?: number };
  /** Why there is no number, or no percentage. */
  why?: string;
  /** Set where the figure looks better because a record or a limit was taken out or made easier. */
  removed?: string;
  records: ComparedRecord[];
}
export interface Comparison { from: string; to: string; figures: Figure[] }

/** What a side has of one record: whether the figure counts it at all, and whether it is in its number. */
interface Had { counted: boolean; member: boolean; value: string; name: string; detail?: string; link?: Link }
type Records = Map<string, Had>;
interface Judged { kind?: ChangeKind; why?: string }
interface Spec {
  id: FigureId;
  label: string;
  unit: string;
  /** A plain count has no total and no share. */
  share: boolean;
  /** Which way is better. None where neither is. */
  better?: 'more' | 'less';
}

const SPECS: Record<FigureId, Spec> = {
  signals: { id: 'signals', label: 'Signals', unit: 'signals in use', share: false },
  connected: { id: 'connected', label: 'Connected deliveries', unit: 'deliveries of a signal or discrete to a receiver that arrive', share: true, better: 'more' },
  verified: { id: 'verified', label: 'Verified timing', unit: 'deliveries with an end-to-end limit that are verified', share: true, better: 'more' },
  unresolved: { id: 'unresolved', label: 'Unresolved bindings', unit: 'paths that have no flight software variable', share: true, better: 'less' },
  errors: { id: 'errors', label: 'Errors', unit: 'errors of the checks', share: false, better: 'less' },
  accepted: { id: 'accepted', label: 'Accepted warnings', unit: 'warnings accepted with a reason', share: true },
  missing: { id: 'missing', label: 'Missing limits', unit: 'deliveries of signals that have no end-to-end limit', share: true, better: 'less' },
};

/** One side: a design as a project, and the decisions that hold there. */
interface Side {
  label: string;
  project: Project;
  decisions?: Disposition[];
  /** Why its accepted warnings cannot be counted. */
  noDecisions?: string;
}

const ofBaseline = new WeakMap<Baseline, Project>();
/** A side by the label of its baseline, or the working copy for an empty one. A string says why there is none. */
function sideOf(p: Project, label: string): Side | string {
  if (!label) {
    // Names beside the ICD are in no baseline, so they are in neither side.
    const own = INTEGRATION_KEYS.some((k) => p[k] !== undefined) ? designAlone(p) : p;
    return { label: WORKING, project: own, decisions: p.dispositions };
  }
  const b = p.baselines.find((x) => x.label === label);
  if (!b) return `There is no baseline ${label}.`;
  if (!b.snapshot) return `${b.label} was recorded before baselines kept their content, so it cannot be compared.`;
  const problem = exportProblem(b);
  if (problem) return problem;
  let project = ofBaseline.get(b);
  if (!project) ofBaseline.set(b, (project = projectOf(baselineDesign(p, label)!)));
  const { decisions, accepted } = b.validation ?? {};
  return {
    label: b.label, project,
    ...(decisions ? { decisions } : accepted === 0 ? { decisions: [] } : { noDecisions: `${b.label} did not keep which warnings were accepted.` }),
  };
}

const push = <V,>(m: Map<string, V[]>, k: string, v: V) => { const had = m.get(k); if (had) had.push(v); else m.set(k, [v]); };
const idOfDevice = (d: { uid?: string; id: string }) => d.uid ?? d.id;

/** Findings of the checks by an ID in which each name is the permanent ID, so that a rename is the same finding. */
function findingsOf(p: Project) {
  const ids = new Map<string, string>([
    ...p.signals.map((s) => [s.name, s.id] as const),
    ...p.buses.map((b) => [b.name, b.id || b.name] as const),
    ...p.devices.map((d) => [d.id, idOfDevice(d)] as const),
  ]);
  const keyOf = (id: string) => {
    const at = id.indexOf(':');
    return id.slice(0, at + 1) + id.slice(at + 1).split('/').map((x) => ids.get(x) ?? x).join('/');
  };
  // What the history says of itself is of no design.
  const all = checksOf(p).findings.filter((f) => f.level !== 'Info' && f.rule !== 'history');
  return { keyOf, byKey: new Map(all.map((f) => [keyOf(f.id), f])) };
}

/** Every record of a design that a finding can be about. */
const recordIds = once((p: Project) => new Set<string>([
  ...p.signals.map((s) => s.id), ...p.messages.map((m) => m.id), ...p.devices.map(idOfDevice), ...p.buses.map((b) => b.id || b.name),
  ...p.realizations.flatMap((r) => [r.id, ...r.frames.map((f) => f.id), ...(r.channels ?? []).map((c) => c.id)]),
  ...p.discreteLinks.flatMap((l) => l.discretes.map((d) => d.id)),
]));

/** The checks whose errors rest on a limit, by the limit that lost coverage names. */
const RESTS_ON: Record<string, readonly string[]> = {
  delay: ['latency', 'delay-unlimited', 'specified-delay'], rate: ['rate', 'input-timeout', 'analog-rate'],
  resolution: ['encoding'], accuracy: ['encoding'], load: ['bus-load'], timeout: ['input-timeout'], sources: ['sources'],
};

/** Each signal at each receiver, by the IDs of the later side. */
interface Delivery { signal: string; receiver: string; c: Covered; had: Had }
const hadOf = (m: Map<string, Delivery>): Records => new Map([...m].map(([k, d]) => [k, d.had]));

export function compareHealth(p: Project, from: string, to = ''): Comparison | { problem: string } {
  const [first, second] = [sideOf(p, from), sideOf(p, to)];
  if (typeof first === 'string') return { problem: first };
  if (typeof second === 'string') return { problem: second };
  const [a, b]: Side[] = [first, second];
  const inSide = <T,>(s: Side, work: () => T) => withBusTypes(s.project.busTypes, work);
  inSide(a, () => checksOf(a.project));
  inSide(b, () => checksOf(b.project));

  const [was, now] = [coverageOf(a.project), coverageOf(b.project)];
  const match = matchOf(was, now);
  const lost = lostCoverage(a.project, b.project, p.history);
  const lostAbout = new Map<string, CoverageFinding[]>();
  for (const f of lost) for (const id of [...f.signals, ...f.lrus].map((x) => x.id)) push(lostAbout, id, f);
  const here = recordIds(p);
  /** An ID of the earlier side as the later one knows it. */
  const later = (id: string) => match.nowOf(id)?.id ?? match.wireNow(id)?.x.id ?? match.busNow(id)?.id ?? match.seat(id);

  /** What lost coverage says of a delivery: why it went, or why it is judged by less. */
  const lossOf = (signal: string, lru: string, rules: readonly string[]) => (lostAbout.get(signal) ?? []).find((f) => rules.includes(f.rule)
    && (f.rule === 'coverage-retired' ? f.id === `coverage-retired:${signal}` : !f.lrus.length || f.lrus.some((x) => x.id === lru)))
    ?? (rules.includes('coverage-retired') ? (lostAbout.get(lru) ?? []).find((f) => f.id === `coverage-retired:${lru}`) : undefined);
  const delayLoss = (signal: string, lru: string, rule: string) => { const f = lossOf(signal, lru, [rule]); return f?.id.endsWith('/delay') ? f : undefined; };

  const linkTo = (id: string, link: Link): { link?: Link } => (here.has(id) ? { link } : {});


  return { from: a.label, to: b.label, figures: [signals(), connected(), verified(), bindings(), errors(), accepted(), missing()] };

  function figure(spec: Spec, before: Records, after: Records, judge: (key: string, x: Had | undefined, y: Had | undefined) => Judged, hidden?: (x: Had, y: Had | undefined, j: Judged) => boolean): Figure {
    const records: ComparedRecord[] = [];
    /** The later side as it would be with what was taken out or made easier still counted. */
    const still: Had[] = [];
    let taken = 0;
    for (const key of new Set([...after.keys(), ...before.keys()])) {
      const [x, y] = [before.get(key), after.get(key)];
      if (!x?.counted && !y?.counted) continue;
      const j = judge(key, x, y);
      const back = !!x?.counted && (hidden ? hidden(x, y, j) : !y?.counted);
      if (back) { taken += 1; still.push(x!); } else if (y?.counted) still.push(y);
      const own = y ?? x!;
      records.push({
        key, name: own.name, ...(own.detail ? { detail: own.detail } : {}), ...j, ...(x ? { before: x.value } : {}), ...(y ? { after: y.value } : {}),
        in: [!!x?.counted && x.member, !!y?.counted && y.member], ...(own.link ? { link: own.link } : {}),
      });
    }
    const count = (all: Iterable<Had>): Count => {
      const counted = [...all].filter((x) => x.counted);
      return { count: counted.filter((x) => x.member).length, ...(spec.share ? { total: counted.length } : {}) };
    };
    const [x, y, z] = [count(before.values()), count(after.values()), count(still)];
    const shareOf = (c: Count) => (c.total ? (100 * c.count) / c.total : undefined);
    const value = (c: Count) => (spec.share ? shareOf(c) : c.count);
    const sign = spec.better === 'less' ? -1 : 1;
    const [v, w, u] = [value(x), value(y), value(z)];
    const flattered = spec.better && taken > 0 && v !== undefined && w !== undefined && (w - v) * sign > 0 && (u === undefined || (w - u) * sign > 1e-9);
    const say = (c: Count) => (spec.share ? (c.total ? `${percent(shareOf(c)!)} (${c.count} of ${c.total})` : 'nothing to count') : String(c.count));
    const points = spec.share && v !== undefined && w !== undefined ? Math.round((w - v) * 10) / 10 : undefined;
    const empty = spec.share ? [[a, x], [b, y]].filter(([, c]) => !(c as Count).total).map(([s]) => (s as Side).label) : [];
    return {
      id: spec.id, label: spec.label, unit: spec.unit, before: x, after: y, change: { count: y.count - x.count, ...(points === undefined ? {} : { points }) },
      ...(empty.length ? { why: `No percentage: there is nothing to count in ${empty.join(' and ')}.` } : {}),
      ...(flattered ? { removed: `Better ${u !== undefined && (u - v!) * sign > 0 ? 'in part ' : ''}because ${taken === 1 ? 'a record or a limit was' : 'records or limits were'} removed or made easier. With ${taken === 1 ? 'it' : `those ${taken}`} still counted, it would be ${say(z)}, not ${say(y)}.` } : {}),
      records: records.sort((m, n) => CHANGE_ORDER(m) - CHANGE_ORDER(n) || (m.name < n.name ? -1 : m.name > n.name ? 1 : 0)),
    };
  }

  function signals(): Figure {
    const of = (side: Coverage, key: (id: string) => string): Records => new Map([...side.signals.values()].map((s) => [key(s.id), {
      counted: !s.retiredBy, member: !s.retiredBy, value: s.retiredBy ? 'Retired' : 'In use', name: s.name, detail: s.id, ...linkTo(s.id, { screen: 'signals', param: s.id }),
    }]));
    return figure(SPECS.signals, of(was, later), of(now, (id) => id), (key, x, y) => {
      if (x?.counted && y?.counted) return {};
      if (y?.counted) return { kind: 'scope', why: x ? 'It is in use again.' : `New since ${a.label}.` };
      const f = lost.find((l) => l.rule === 'coverage-retired' && l.signals.some((s) => s.id === key));
      return { kind: 'scope', why: f?.text ?? (y ? 'It was retired.' : 'It was removed.') };
    });
  }

  function deliveriesBy(side: Coverage, older: boolean, value: (c: Covered) => Pick<Had, 'counted' | 'member' | 'value'>): Map<string, Delivery> {
    const names = new Map(side.project.devices.map((d) => [idOfDevice(d), d.id]));
    return new Map([...side.deliveries.values()].map((c) => {
      const signal = older ? later(c.signal.id) : c.signal.id;
      const receiver = older ? match.seat(c.receiver) : c.receiver;
      const detail = `${c.signal.id}, to ${names.get(c.receiver) ?? c.name}`;
      return [coveredKey(signal, receiver), { signal: c.signal.id, receiver: c.receiver, c, had: { ...value(c), name: c.signal.name, detail, ...linkTo(signal, { screen: 'signals', param: signal }) } }];
    }));
  }
  /** Why a delivery is not there on one side. */
  function went(old: Delivery | undefined, x: Had | undefined, y: Had | undefined): Judged {
    if (y?.counted) return { kind: 'scope', why: `New since ${a.label}.` };
    const f = old && lossOf(old.signal, old.receiver, ['coverage-retired', 'coverage-receiver-lost']);
    return { kind: 'scope', why: f?.text ?? (x ? 'The delivery is not asked for any more.' : undefined) };
  }

  function connected(): Figure {
    const value = (c: Covered) => ({ counted: true, member: arrives(c), value: arrives(c) ? `Arrives on ${onBuses(c)}` : 'Does not arrive' });
    const [x, y] = [deliveriesBy(was, true, value), deliveriesBy(now, false, value)];
    const wires = (s: Side, older: boolean): Records => {
      const names = new Map(s.project.devices.map((d) => [d.id, idOfDevice(d)]));
      return new Map(deliveriesOf(s.project).discretes.map((d) => {
        const lru = names.get(d.receiver) ?? d.receiver;
        const id = older ? later(d.discrete.id) : d.discrete.id;
        const ok = d.state !== 'disconnected';
        return [`${id}/${older ? match.seat(lru) : lru}`, { counted: !!d.receiver, member: ok, value: ok ? `Connected by ${d.link}` : 'Not connected', name: d.discrete.name, detail: `discrete, to ${d.receiver}`, ...linkTo(id, { screen: 'discretes', param: id }) }];
      }));
    };
    return figure(SPECS.connected, new Map([...hadOf(x), ...wires(a, true)]), new Map([...hadOf(y), ...wires(b, false)]), (key, m, n) => {
      if (!m || !n) return went(x.get(key), m, n);
      return m.member === n.member ? {} : { kind: n.member ? 'mended' : 'new' };
    });
  }

  function verified(): Figure {
    const value = (c: Covered) => {
      const limit = c.signal.endToEndMs;
      return { counted: limit !== undefined, member: c.verdict === 'Verified', value: limit === undefined ? `No limit${c.delay ? `. ${c.delay}` : ''}` : `${shortOf(c)}. Limit ${limit} ms` };
    };
    const [x, y] = [deliveriesBy(was, true, value), deliveriesBy(now, false, value)];
    const mended = new Set(lost.filter((f) => f.rule === 'coverage-mended').map((f) => f.id));
    /** The limit is easier now, and the delay is not within that of before. */
    const eased = (key: string) => { const old = x.get(key); return old && !mended.has(`coverage-mended:${coveredKey(old.signal, old.receiver)}`) ? delayLoss(old.signal, old.receiver, 'coverage-limit-relaxed') : undefined; };
    return figure(SPECS.verified, hadOf(x), hadOf(y), (key, m, n) => {
      if (!m?.counted || !n?.counted) {
        const old = x.get(key);
        if (n && !n.counted && old) return { kind: 'scope', why: delayLoss(old.signal, old.receiver, 'coverage-limit-removed')?.text ?? 'The end-to-end limit was removed.' };
        if (m && !m.counted && n?.counted) return { kind: 'scope', why: 'An end-to-end limit was set.' };
        return went(old, m, n);
      }
      if (m.member === n.member) return {};
      const easier = n.member ? eased(key) : undefined;
      return easier ? { kind: 'scope', why: easier.text } : { kind: n.member ? 'mended' : 'new' };
    }, (_, n, j) => !n?.counted || (j.kind === 'scope' && n.member));
  }

  function missing(): Figure {
    const value = (c: Covered) => ({ counted: true, member: c.signal.endToEndMs === undefined, value: c.signal.endToEndMs === undefined ? 'No limit' : `Limit ${c.signal.endToEndMs} ms` });
    const [x, y] = [deliveriesBy(was, true, value), deliveriesBy(now, false, value)];
    return figure(SPECS.missing, hadOf(x), hadOf(y), (key, m, n) => {
      if (!m || !n) return went(x.get(key), m, n);
      if (m.member === n.member) return {};
      if (!n.member) return { kind: 'mended', why: 'An end-to-end limit was set.' };
      const old = x.get(key)!;
      return { kind: 'new', why: delayLoss(old.signal, old.receiver, 'coverage-limit-removed')?.text ?? 'The end-to-end limit was removed.' };
    });
  }

  /** Each path of each value at each LRU, open as Signal bindings counts it for Flight software. */
  function bindings(): Figure {
    const of = (s: Side, older: boolean): Records => inSide(s, () => {
      const out: Records = new Map();
      const column = columnOfTarget(s.project, BUILT_IN_TARGETS[0].id)!;
      const buses = new Map(s.project.buses.map((x) => [x.name, x.id || x.name]));
      for (const d of s.project.devices) {
        const rows = rowsOfLru(s.project, d.id).filter((r) => !isNoPath(r));
        const cells = cellsOf(s.project, d.id, rows, [column]);
        const lru = idOfDevice(d);
        const seat = older ? match.seat(lru) : lru;
        for (const row of rows) {
          const [cell] = cells.get(row.key)!;
          if (cell.state === 'unneeded') continue;
          const subject = subjectOf(row);
          const id = older ? later(subject.id) : subject.id;
          const path = row.path;
          const key = JSON.stringify([seat, id, row.role, ...(path ? [path.subscriptionId ?? '', path.frameId, path.port ?? buses.get(path.bus) ?? ''] : [])]);
          out.set(key, {
            counted: true, member: cell.state === 'needed', value: cell.state === 'needed' ? 'No variable' : cell.path || 'No variable',
            name: subject.name, detail: `${row.role === 'Sends' ? 'sent by' : 'received by'} ${d.id}${row.where ? `, ${row.where}` : ''}`,
            ...linkTo(seat, { screen: 'software', param: p.devices.find((x) => idOfDevice(x) === seat)?.id }),
          });
        }
      }
      return out;
    });
    return figure(SPECS.unresolved, of(a, true), of(b, false), (_, m, n) => {
      if (!m || !n) return { kind: 'scope', why: n ? `New since ${a.label}.` : 'The path is not there any more.' };
      return m.member === n.member ? {} : { kind: n.member ? 'new' : 'mended' };
    });
  }

  /** Errors, or warnings with those accepted. */
  function checked(spec: Spec, level: Finding['level'][], member: (s: Side, f: Finding) => boolean): Figure {
    const [x, y] = [inSide(a, () => findingsOf(a.project)), inSide(b, () => findingsOf(b.project))];
    const current = inSide({ label: WORKING, project: p }, () => findingsOf(p));
    const had = (s: Side, all: typeof x): Records => new Map([...all.byKey].filter(([, f]) => level.includes(f.level)).map(([key, f]) => {
      const t: FindingTarget | undefined = current.byKey.get(key)?.targets[0];
      return [key, { counted: true, member: member(s, f), value: `${f.level}: ${f.text}`, name: f.item, detail: f.devices.join(', ') || undefined, ...(t ? { link: { screen: t.screen, param: t.param, target: t.target } } : {}) }];
    }));
    const accepts = new Set((a.decisions ?? []).map((d) => x.keyOf(d.finding)));
    const [old, fresh] = [recordIds(a.project), recordIds(b.project)];
    const aboutOf = (key: string, f: Finding) => [...key.slice(key.indexOf(':') + 1).split('/'), ...f.targets.flatMap((t) => (t.target?.signal ? [t.target.signal] : f.rule === 'sources' && t.screen === 'signals' && t.param ? [t.param] : []))];
    const eased = (key: string, f: Finding) => {
      const about = aboutOf(key, f);
      return lost.find((l) => {
        if (l.rule !== 'coverage-limit-removed' && l.rule !== 'coverage-limit-relaxed') return false;
        const [id, ...rest] = l.id.slice(l.rule.length + 1).split('/');
        return !!RESTS_ON[rest[rest.length - 1]]?.includes(f.rule) && [id, ...l.signals.map((s) => s.id)].some((i) => about.includes(i));
      });
    };
    return figure(spec, had(a, x), had(b, y), (key, m, n) => {
      const [f, g] = [x.byKey.get(key), y.byKey.get(key)];
      if (n && !m) {
        if (accepts.has(key) && !n.member) return { kind: 'reopened', why: `It was accepted in ${a.label}.` };
        if (aboutOf(key, g!).some((i) => fresh.has(i) && !old.has(i))) return { kind: 'scope', why: 'Its record is new.' };
        return { kind: n.member && spec.id === 'accepted' ? 'accepted' : 'new' };
      }
      if (m && !n) {
        const gone = aboutOf(key, f!).some((i) => old.has(i) && !fresh.has(later(i)));
        const easier = eased(key, f!);
        if (gone) return { kind: 'scope', why: 'Its record was removed.' };
        return easier ? { kind: 'scope', why: easier.text } : { kind: 'mended' };
      }
      if (spec.id !== 'accepted' || m!.member === n!.member) return {};
      return n!.member ? { kind: 'accepted' } : { kind: 'reopened', why: `It was accepted in ${a.label}.` };
    }, (_, n, j) => !n && j.kind === 'scope');
  }

  function errors(): Figure {
    return checked(SPECS.errors, ['Error'], () => true);
  }

  function accepted(): Figure {
    const why = a.noDecisions ?? b.noDecisions;
    const spec = SPECS.accepted;
    if (why) return { id: spec.id, label: spec.label, unit: spec.unit, why, records: [] };
    const holds = new Map([a, b].map((s) => [s, inSide(s, () => new Set(sortFindings(checksOf(s.project), (s.decisions ?? []).filter((d) => !isAboutCoverage(d.finding))).accepted.map((x) => x.finding.id)))]));
    return checked(spec, ['Warning'], (s, f) => holds.get(s)!.has(f.id));
  }
}

const arrives = (c: Covered) => c.ways.some((w) => w.arrives);
const onBuses = (c: Covered) => [...new Set(c.ways.filter((w) => w.arrives).map((w) => w.busName))].join(', ');
const CHANGE_ORDER = (r: ComparedRecord) => (r.kind ? CHANGE_KINDS.indexOf(r.kind) : CHANGE_KINDS.length);
const percent = (n: number) => `${Math.round(n * 10) / 10}%`;
export { percent as percentText };
/** "+2 signals", "no change" */
export const changeText = (f: Figure): string => {
  if (!f.change) return '';
  const { count, points } = f.change;
  const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
  if (points !== undefined) return count === 0 && points === 0 ? 'No change' : `${signed(points)} ${Math.abs(points) === 1 ? 'point' : 'points'} (${signed(count)})`;
  return count === 0 ? 'No change' : signed(count);
};
export const changedText = (f: Figure): string => plural(f.records.filter((r) => r.kind).length, 'changed record');
