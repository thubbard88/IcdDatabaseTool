import { variablesAt } from './bindings/pathVariables';
import { pathsByMessage } from './bindings/paths';
import { busLoad } from './busLoad';
import { finding } from './checks/rule';
import type { Finding, FindingTarget } from './checks/types';
import { labelOf } from './commits';
import { arrivesOn, coverageOf, coveredKey, projectOf, shortOf, stepOf, toldOf, uidOf, type Coverage, type Covered, type Way } from './covered';
import { neededStep as statedStep, plainNumber } from './delivered';
import { isAboutCoverage, sortFindings, type Decided } from './dispositions';
import { inputAt, neededRate, neededStep } from './expected/limits';
import { isPositive } from './inputFaults';
import { messagesAt, messageById } from './lookup';
import type { Design, Discrete, Disposition, Project, Revision, Signal, SoftwareMapping, SourceNeed } from './model/types';
import { once } from './once';
import { screenLabel } from './places';
import { withBusTypes } from './protocols';
import { replacedBetween } from './replacedSignals';
import { list, plural } from './routing';
import { LOSS_KINDS, sourceLoss, type NeedResult } from './sourceLoss';
import { unknownText } from './sourceWords';
import { messageText } from './sources';
import type { AnyDesign } from './stored/records';
import { deliveriesOf } from './shared';
import { conversion, sameUnit } from './units';

/**
 * What the design no longer covers since an earlier version of it (issue #402): a limit that is gone or easier, a receiver, a
 * path or a variable that is gone, a coarser step, and a delay that was judged and is not any more. A failure goes away in
 * each of these ways too, and nothing in the later version alone says so.
 *
 * The findings are made like those of the checks and accepted like them, but they are no rule of the checks: they need a
 * version to compare with. docs/design/lost-coverage.md says what counts as what.
 */

/** The kinds of loss. They never change. */
const LOSSES = ['coverage-limit-removed', 'coverage-limit-relaxed', 'coverage-receiver-lost', 'coverage-path-lost', 'coverage-not-verified', 'coverage-coarser', 'coverage-binding-lost'] as const;
/** Finding.rule of all that can be accepted with a reason: the names that `--fail-on rule:<name>` of the command line tool takes with `--since`. */
export const COVERAGE_RULES = [...LOSSES, 'coverage-retired'] as const;
type CoverageRule = (typeof COVERAGE_RULES)[number] | 'coverage-mended';
const ORDER: readonly string[] = [...COVERAGE_RULES, 'coverage-mended'];

export interface Named { id: string; name: string }
export interface CoverageFinding extends Finding {
  /** `loss`: nothing explains it. `retired`: the signal, the LRU or the bus itself was taken out. `mended`: it failed, and is within the same limit now. */
  kind: 'loss' | 'retired' | 'mended';
  /** What it was and what it is, in few words. */
  before: string;
  after: string;
  signals: Named[];
  /** The LRUs concerned. */
  lrus: Named[];
  /** Of what was taken out: a limit went with it, its own or that of a signal which the LRU sent or received. */
  limited?: boolean;
}

interface Made { limited?: boolean; signals: Named[]; lrus: Named[]; before: string; after: string; item: string; text: string; evidence: string; target: FindingTarget }

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const distinct = (all: Named[]) => [...new Map(all.map((x) => [x.id, x])).values()].sort((a, b) => compare(a.id, b.id));
const FEW = 3;
/** "A, B, C and 4 more" */
const some = (all: string[]) => (all.length > FEW + 1 ? `${all.slice(0, FEW).join(', ')} and ${all.length - FEW} more` : list(all));
const push = <V,>(m: Map<string, V[]>, k: string, v: V) => { const had = m.get(k); if (had) had.push(v); else m.set(k, [v]); };
/** A difference that rounding makes is none. */
const above = (a: number, b: number) => a > b * (1 + 1e-9);

/** The latest commit that took out each signal and LRU. */
const takenOut = once((history: Revision[]) => {
  const out = new Map<string, Revision>();
  for (const h of history) for (const c of h.changes ?? []) {
    if (c.path.length === 2 && c.after === undefined && (c.path[0] === 'signals' || c.path[0] === 'devices') && !out.has(c.path[1])) out.set(c.path[1], h);
  }
  return out;
});

interface Limit { id: string; of: (s: Signal) => number | undefined; /** Whether `now` asks less than `was`. */ easier: (was: number, now: number) => boolean; gone: (v: string) => string; moved: (was: string, now: string) => string; value: (n: number, s: Signal) => string; /** In the unit of the signal. */ inUnit?: true }
const unit = (s: Signal) => (s.unit ? ` ${s.unit}` : '');
const ms = (n: number) => `${n} ms`;
/** What a difference in the unit of `now` is to be multiplied by, to be one in the unit of `was`. Undefined where nobody can tell. A unit that is not stated is no other one. */
function inOldUnit(was: Signal, now: Signal): number | undefined {
  const [a, b] = [was.unit?.trim() ?? '', now.unit?.trim() ?? ''];
  if (!a || !b || sameUnit(a, b)) return 1;
  const c = conversion(b, a);
  return 'problem' in c ? undefined : c.scale;
}
/** The one that took the place of each record that is gone: it is new, and has the same name. Only where one name is one record on both sides. */
function sameName<T>(was: Map<string, T>, now: Map<string, T>, nameOf: (x: T) => string): Map<string, string> {
  const named = (all: Map<string, T>, but: Map<string, T>) => {
    const ids = new Map<string, string[]>();
    for (const [id, x] of all) if (!but.has(id)) push(ids, nameOf(x).trim().toLowerCase(), id);
    return ids;
  };
  const fresh = named(now, was);
  return new Map([...named(was, now)].flatMap(([name, ids]) => { const to = fresh.get(name); return name && ids.length === 1 && to?.length === 1 ? [[ids[0], to[0]] as const] : []; }));
}
const LIMITS: Limit[] = [
  { id: 'delay', of: (s) => s.endToEndMs, easier: (was, now) => above(now, was), value: ms, gone: (v) => `The ${v} limit was removed.`, moved: (was, now) => `The limit was raised from ${was} to ${now}.` },
  { id: 'rate', of: (s) => (s.onChange ? undefined : s.rateHz), easier: (was, now) => above(was, now), value: (n) => `${n} Hz`, gone: (v) => `The required rate of ${v} was removed.`, moved: (was, now) => `The required rate was lowered from ${was} to ${now}.` },
  { id: 'resolution', inUnit: true, of: statedStep, easier: (was, now) => above(now, was), value: (n, s) => `${plainNumber(n)}${unit(s)}`, gone: (v) => `The required resolution of ${v} was removed.`, moved: (was, now) => `The required resolution was relaxed from ${was} to ${now}.` },
  { id: 'accuracy', inUnit: true, of: (s) => s.accuracy, easier: (was, now) => above(now, was), value: (n, s) => `±${plainNumber(n)}${unit(s)}`, gone: (v) => `The required accuracy of ${v} was removed.`, moved: (was, now) => `The required accuracy was relaxed from ${was} to ${now}.` },
];

/** Where a need for sources cannot be read, Checks names it, and nothing was covered by it. */
const isJudged = (n: SourceNeed) => [n.nominal, n.minimum].every((x) => Number.isInteger(x) && x >= 1) && n.minimum <= n.nominal;
const needText = (n: SourceNeed) => {
  const kinds = LOSS_KINDS.filter((k) => (n.losses ?? LOSS_KINDS).includes(k)).map((k) => (k === 'lru' ? 'LRU' : k));
  return `${plural(n.nominal, 'source')}${n.separateBuses ? `, each by a bus of its own` : ''}, and ${kinds.length ? `${n.minimum} left after the loss of one ${kinds.length > 1 ? `${kinds.slice(0, -1).join(', ')} or ${kinds.at(-1)}` : kinds[0]}` : 'no loss looked at'}`;
};
/** Judged only in a project with needs. */
const sourceResults = once((p: Project) => new Map(sourceLoss(p, p.sourceNeeds ?? []).map((r, i): [SourceNeed, NeedResult] => [p.sourceNeeds![i], r])));

const hasLimit = (s: Signal | undefined) => !!s && LIMITS.some((l) => isPositive(l.of(s)));

type Wire = { from: string; to: string; x: Discrete };
const wiresOf = (q: Project) => new Map(q.discreteLinks.flatMap((l) => l.discretes.map((x): [string, Wire] => [x.id, { from: l.from, to: l.to, x }])).reverse());

/** Which record of `now` each record of `was` is. By this every comparison of two versions says that one is the same. */
export function matchOf(was: Coverage, now: Coverage) {
  const [old, p] = [was.project, now.project];
  // The one that took the place of a signal is that signal here.
  const replaced = replacedBetween({ signals: old.signals } as Design, { signals: p.signals } as Design);
  // So is a new one of the same name, where the old one is gone: taken out and made anew, or an LRU that was exchanged. What it has not got is lost.
  const signalAnew = sameName(was.signals, now.signals, (s) => s.name);
  const lruAnew = sameName(was.devices, now.devices, (d) => d.id);
  const busAnew = sameName(was.buses, now.buses, (b) => b.name);
  const wiresNow = wiresOf(p);
  const wireAnew = sameName(wiresOf(old), wiresNow, (w) => w.x.name);
  return {
    nowOf: (id: string): Signal | undefined => replaced.get(id)?.now ?? now.signals.get(signalAnew.get(id) ?? id),
    /** By permanent ID. */
    seat: (uid: string) => lruAnew.get(uid) ?? uid,
    busNow: (id: string) => now.buses.get(busAnew.get(id) ?? id),
    wireNow: (id: string) => wiresNow.get(wireAnew.get(id) ?? id),
  };
}

/**
 * What `now` no longer covers of what `was` did, by rule and ID. `history` only adds to the words which commit took out a
 * signal or an LRU: no ID, evidence or kind depends on it, so two people with the same two designs find the same.
 */
export function coverageBetween(was: Coverage, now: Coverage, history: Revision[] = []): CoverageFinding[] {
  const found: CoverageFinding[] = [];
  const say = (rule: CoverageRule, about: string, { signals, lrus, target, before, after, limited, ...rest }: Made) => {
    const kind = rule === 'coverage-retired' ? 'retired' : rule === 'coverage-mended' ? 'mended' : 'loss';
    found.push({
      ...finding(rule, about, { ...rest, level: kind === 'mended' ? 'Info' : 'Warning', where: target.screen, devices: distinct(lrus).map((x) => x.name), targets: [target], actual: after, expected: before }),
      kind, before, after, signals: distinct(signals), lrus: distinct(lrus), ...(limited ? { limited } : {}),
    });
  };
  const [old, p] = [was.project, now.project];

  const { nowOf, seat, busNow, wireNow } = matchOf(was, now);
  const lruNow = (uid: string) => now.devices.get(seat(uid));
  const signalNamed = (id: string): Named => ({ id, name: nowOf(id)?.name ?? was.signals.get(id)?.name ?? id });
  const lruNamed = (uid: string): Named => ({ id: uid, name: (lruNow(uid) ?? was.devices.get(uid))?.id ?? uid });
  const removed = (id: string) => { const h = takenOut(history).get(id); return h ? `was removed in ${labelOf(history, h)}: ${h.message.split('\n')[0].replace(/\.$/, '')}.` : 'was removed.'; };
  /** Why nothing is asked of the signal any more. Undefined while it is in use. */
  const signalGone = (id: string) => { const s = nowOf(id); return s?.retiredBy ? `was retired in favour of ${signalNamed(s.retiredBy).name} (${s.retiredBy}).` : s ? undefined : removed(id); };
  const messageNamed = (id: string) => { const q = messageById(p, id) ? p : old; const m = messageById(q, id); return m ? messageText(q, m) : id; };

  const openSignal = (id: string): FindingTarget => ({ label: signalNamed(id).name, action: 'Open', screen: 'signals', param: nowOf(id)?.id });
  const openRoute = (messageId: string, uid: string, signalId: string): FindingTarget => (messageById(p, messageId)
    ? { label: messageNamed(messageId), action: 'Inspect route', screen: 'routing', param: messageId, target: { receiver: lruNamed(uid).name } } : openSignal(signalId));
  const openTiming = (c: Covered): FindingTarget => {
    const { route: r, signal: s } = c;
    if (r?.frame && r.result) return { label: s.name, action: 'Open', screen: 'timing', param: s.id, target: { realization: r.realization.id, frame: r.frame.id, signal: s.id, receiver: c.name } };
    if (r?.channel) return { label: s.name, action: 'Open', screen: 'analog', param: r.bus.name, target: { realization: r.realization.id, channel: r.channel.id, receiver: c.name } };
    return { label: messageNamed(c.messages[0]), action: 'Open', screen: 'messages', param: c.messages[0] };
  };

  const bySignal = new Map<string, Covered[]>();
  for (const c of was.deliveries.values()) push(bySignal, c.signal.id, c);
  const nowAt = (c: Covered) => now.deliveries.get(coveredKey(nowOf(c.signal.id)?.id ?? c.signal.id, seat(c.receiver)));

  signalLimits();
  unitLimits();
  loadLimits();
  sourceLimits();
  deliveries();
  wires();
  bindings();
  return found.sort((a, b) => ORDER.indexOf(a.rule) - ORDER.indexOf(b.rule) || compare(a.id, b.id));

  function signalLimits() {
    for (const s of was.signals.values()) {
      const after = nowOf(s.id);
      // What becomes of its deliveries is said there.
      if (s.retiredBy || !after || after.retiredBy) continue;
      const to = bySignal.get(s.id) ?? [];
      for (const l of LIMITS) {
        const [a, b] = [l.of(s), l.of(after)];
        // One that cannot be used is no limit that was removed: Checks names it, and nothing is verified by it.
        if (!isPositive(a) || (b !== undefined && !isPositive(b))) continue;
        const by = l.inUnit ? inOldUnit(s, after) : 1;
        if (b !== undefined && by !== undefined && !l.easier(a, b * by)) continue;
        const [from, into] = [l.value(a, s), b === undefined ? 'no limit' : l.value(b, after)];
        // Only the delay is judged for each receiver by itself.
        const cases = l.id === 'delay' ? to.map((c) => ({ c, d: nowAt(c) })).sort((x, y) => (y.c.delayMs ?? Infinity) - (x.c.delayMs ?? Infinity) || compare(x.c.receiver, y.c.receiver)) : [];
        const told = !cases.length ? '' : cases.length === 1 ? ` Before, the delivery to ${lruNamed(cases[0].c.receiver).name} ${toldOf(cases[0].c)}.`
          : ` Before, ${cases.slice(0, FEW).map(({ c }) => `the delivery to ${lruNamed(c.receiver).name} ${toldOf(c)}`).join('; ')}${cases.length > FEW ? `; and ${cases.length - FEW} more` : ''}.`;
        say(b === undefined ? 'coverage-limit-removed' : 'coverage-limit-relaxed', `${s.id}/${l.id}`, {
          signals: [signalNamed(s.id)], lrus: to.map((c) => lruNamed(c.receiver)), item: signalNamed(s.id).name, before: from, after: into, text: `${b === undefined ? l.gone(from) : by === undefined ? `The required ${l.id} was ${from} and is ${into} now. These units cannot be compared, so look whether it is easier.` : l.moved(from, into)}${told}`,
          evidence: [`${from} -> ${into}`, ...cases.map(({ c, d }) => `${c.receiver}: ${shortOf(c)} -> ${d ? shortOf(d) : 'not asked for'}`).sort()].join(' | '), target: openSignal(s.id),
        });
      }
    }
  }

  /** What a unit needs by its own description, which takes the place of what the aircraft requires at that receiver. */
  function unitLimits() {
    if (!old.records?.interfaces.length) return;
    const read = new Map<string, Covered[]>();
    for (const c of was.deliveries.values()) for (const m of c.messages) push(read, `${m}/${c.receiver}`, c);
    for (const [key, covered] of read) {
      const messageId = key.slice(0, key.indexOf('/'));
      const [{ name, receiver }] = covered;
      const here = lruNow(receiver)?.id;
      if (here === undefined) continue;
      const a = inputAt(old, messageId, name)?.input;
      // By the same message, or by the one that brings the signal in its place.
      const pairs = covered.flatMap((c) => {
        const d = nowAt(c);
        const m = d?.messages.includes(messageId) ? messageId : d?.messages.find((x) => !c.messages.includes(x));
        const b = m === undefined ? undefined : inputAt(p, m, here)?.input;
        return d && m !== undefined && (a || b) ? [{ c, d, m, b }] : [];
      });
      if (!pairs.length) continue;
      const tell = (id: string, what: string, all: { c: Covered; from: string; into?: string }[]) => {
        if (!all.length) return;
        const signals = distinct(all.map((x) => signalNamed(x.c.signal.id)));
        const values = (side: 'from' | 'into') => [...new Set(all.map((x) => x[side] ?? 'none'))].join(', ');
        say(all.every((x) => x.into === undefined) ? 'coverage-limit-removed' : 'coverage-limit-relaxed', `${messageId}/${receiver}/${id}`, {
          signals, lrus: [lruNamed(receiver)], item: `${messageNamed(pairs[0].m)} to ${here}`, before: values('from'), after: values('into'),
          text: `${here} asks less of ${id === 'timeout' ? 'this message' : some(signals.map((x) => x.name))} by its own description: the ${what} was ${values('from')} and is ${values('into')}.`,
          evidence: [...new Set(all.map((x) => `${id === 'timeout' ? messageId : x.c.signal.id}: ${x.from} -> ${x.into ?? 'none'}`))].sort().join(' | '), target: { label: here, action: 'Open', screen: 'devices', param: here },
        });
      };
      const wait = a?.timeoutMs;
      if (isPositive(wait)) tell('timeout', 'time after which it takes the value as lost', pairs.flatMap(({ c, b }) => {
        const into = b?.timeoutMs;
        return into === undefined ? [{ c, from: ms(wait) }] : isPositive(into) && above(into, wait) ? [{ c, from: ms(wait), into: ms(into) }] : [];
      }));
      tell('rate', 'required rate', pairs.flatMap(({ c, d, m }) => {
        const [x, y] = [neededRate(old, messageId, name, c.signal), neededRate(p, m, here, d.signal)];
        const into = y.own || !d.signal.onChange ? y.hz : undefined;
        if ((!x.own && (!y.own || c.signal.onChange)) || !isPositive(x.hz) || (into !== undefined && !(isPositive(into) && above(x.hz, into)))) return [];
        return [{ c, from: `${x.hz} Hz`, ...(into === undefined ? {} : { into: `${into} Hz` }) }];
      }));
      tell('resolution', 'required resolution', pairs.flatMap(({ c, d, m }) => {
        const [x, y] = [neededStep(old, messageId, name, c.signal), neededStep(p, m, here, d.signal)];
        const by = inOldUnit(c.signal, d.signal);
        if ((!x.own && !y.own) || x.step === undefined || (y.step !== undefined && by !== undefined && !above(y.step * by, x.step))) return [];
        return [{ c, from: `${plainNumber(x.step)}${unit(c.signal)}`, ...(y.step === undefined ? {} : { into: `${plainNumber(y.step)}${unit(d.signal)}` }) }];
      }));
    }
  }

  function loadLimits() {
    for (const [id, b] of was.buses) {
      const after = busNow(id);
      const [a, c] = [b.loadLimitPct, after?.loadLimitPct];
      if (!after && isPositive(a)) {
        say('coverage-retired', id, {
          limited: true,
          signals: [], lrus: [...was.devices].filter(([, d]) => d.ports.some((port) => port.bus === b.name)).map(([uid]) => lruNamed(uid)), item: b.name, before: `load limit ${a}%`, after: 'retired',
          text: `The bus ${b.name} was removed, and its load limit of ${a}% with it.`, evidence: `${a}%`, target: { label: screenLabel('buses'), action: 'Open', screen: 'buses' },
        });
      }
      if (!after || !isPositive(a) || (c !== undefined && !(isPositive(c) && above(c, a)))) continue;
      const load = (q: Project, x: typeof b) => withBusTypes(q.busTypes, () => busLoad(q, x));
      const [x, y] = [load(old, b), load(p, after)];
      const into = c === undefined ? 'no limit' : `${c}%`;
      say(c === undefined ? 'coverage-limit-removed' : 'coverage-limit-relaxed', `${id}/load`, {
        signals: [], lrus: [...now.devices].filter(([, d]) => d.ports.some((port) => port.bus === after.name)).map(([uid]) => lruNamed(uid)), item: after.name, before: `${a}%`, after: into,
        text: `${c === undefined ? `The load limit of ${a}% was removed.` : `The load limit was raised from ${a}% to ${into}.`} Before, the load was ${x.text}${x.over ? ' and over the limit' : ''}. It is ${y.text} now.`,
        evidence: `${a}% -> ${into} | ${x.text} -> ${y.text}`, target: { label: after.name, action: 'Open', screen: 'buses', param: after.name },
      });
    }
  }

  /** How many independent sources an LRU needs. What went with its signal or its LRU is told with that. */
  function sourceLimits() {
    if (!old.sourceNeeds) return;
    const has = new Map((p.sourceNeeds ?? []).map((n) => [`${n.signalId}/${n.receiver}`, n]).reverse() as [string, SourceNeed][]);
    for (const n of new Map(old.sourceNeeds.map((x) => [`${x.signalId}/${x.receiver}`, x])).values()) {
      const s = nowOf(n.signalId);
      if (!isJudged(n) || !s || signalGone(n.signalId) || !lruNow(n.receiver)) continue;
      const after = has.get(`${s.id}/${seat(n.receiver)}`);
      if (after && !isJudged(after)) continue;
      const kinds = (x: SourceNeed) => LOSS_KINDS.filter((k) => (x.losses ?? LOSS_KINDS).includes(k));
      const values = (x: SourceNeed) => [`${x.nominal}/${x.minimum}`, ...(x.separateBuses ? ['separate'] : []), kinds(x).join('+') || 'none'].join(' ');
      const own = (x: SourceNeed) => (x.own ?? []).map((o) => o.device);
      // What a person says of an LRU makes the need easier to meet, whatever the reason is.
      const stated = after ? own(after).filter((d) => !own(n).map(seat).includes(d)) : [];
      const looked = after ? kinds(after) : [];
      const easier = after && (after.nominal < n.nominal || (!!looked.length && !!kinds(n).length && after.minimum < n.minimum) || (!!n.separateBuses && !after.separateBuses) || kinds(n).some((k) => !looked.includes(k)) || !!stated.length);
      const [name, lru] = [signalNamed(n.signalId), lruNamed(n.receiver)];
      const state = sourceResults(old).get(n)?.state ?? 'unknown';
      if (after && !easier) {
        if (state === 'unknown' || sourceResults(p).get(after)?.state !== 'unknown') continue;
        // Where more is asked now, it counts whether that is known of what was asked before.
        const { own: _was, ...asked } = n;
        const now = values(n) === values(after) ? sourceResults(p).get(after)! : sourceLoss(p, [{ ...asked, signalId: s.id, receiver: after.receiver, ...(after.own ? { own: after.own } : {}) }])[0];
        if (now.state !== 'unknown' || now.problems.length) continue;
        say('coverage-not-verified', `${n.signalId}/${n.receiver}/sources`, {
          signals: [name], lrus: [lru], item: `${name.name} at ${lru.name}`, before: state, after: 'unknown',
          text: `It is not known any more whether ${lru.name} has the independent sources of ${name.name} that it needs. ${[...new Set(now.unknown.map((u) => unknownText(p, s.name, u)))].join(' ')} Before, it was ${state}, as modelled.`,
          evidence: `${values(n)}, ${state} -> unknown, ${now.unknown.map((u) => `${u.kind} ${uidOf(p, u.source)}`).sort().join('+')}`, target: openSignal(n.signalId),
        });
        continue;
      }
      const [from, into] = [needText(n), after ? needText(after) : 'no need'];
      say(after ? 'coverage-limit-relaxed' : 'coverage-limit-removed', `${n.signalId}/${n.receiver}/sources`, {
        signals: [name], lrus: [lru], item: `${name.name} at ${lru.name}`, before: from, after: into,
        text: [
          after ? `${lru.name} needs less of independent sources of ${name.name}.${from === into ? '' : ` It was ${from}. It is ${into} now.`}` : `${lru.name} has no need for independent sources of ${name.name} any more. It was ${from}.`,
          ...(stated.length ? [`It is stated now that ${list(stated.map((d) => lruNamed(d).name))} ${stated.length === 1 ? 'makes' : 'make'} the value ${stated.length === 1 ? 'itself' : 'themselves'}.`] : []),
          state === 'unknown' ? 'Before, it was not known whether it was met.' : `Before, it was ${state}, as modelled.`,
        ].join(' '),
        evidence: `${values(n)}, ${state} -> ${after ? values(after) : 'none'}${stated.length ? `, own ${[...stated].sort().join('+')}` : ''}`, target: openSignal(n.signalId),
      });
    }
  }

  function deliveries() {
    const worstOf = (all: Covered[]) => all.find((c) => c.verdict === 'Failed') ?? all[0];
    const retired = new Map<string, Covered[]>();
    const noReceiver = new Map<string, { c: Covered; asked: boolean }[]>();
    const noPath = new Map<string, { c: Covered; d: Covered; w: Way }[]>();
    const coarser = new Map<string, { c: Covered; d: Covered; v: Way; from: number; into?: number }[]>();

    for (const c of was.deliveries.values()) {
      const s = c.signal;
      const d = nowAt(c);
      if (!d) {
        // What was taken out as a whole is told below.
        if (signalGone(s.id)) push(retired, s.id, c);
        else if (lruNow(c.receiver)) push(noReceiver, `${[...new Set(c.messages)].sort().join('+')}/${c.receiver}`, { c, asked: false });
        continue;
      }
      const arrives = (x: Covered) => x.ways.some((w) => w.arrives);
      if (arrives(c) && !arrives(d)) { push(noReceiver, `${[...new Set(c.messages)].sort().join('+')}/${c.receiver}`, { c, asked: true }); continue; }

      const pairs = waysNow(c, d);
      const lost = pairs.filter((x) => !x.v);
      for (const { w } of lost) push(noPath, `${c.receiver}/${w.key}`, { c, d, w });
      for (const { w, v } of pairs) {
        const by = inOldUnit(s, d.signal);
        if (!v || by === undefined) continue;
        const from = stepOf(c, w, s);
        if (from === undefined) continue;
        const step = stepOf(d, v, by === 1 ? s : d.signal);
        const into = step === undefined ? undefined : step * by;
        if (into === undefined || above(into, from)) push(coarser, `${s.id}/${w.key}`, { c, d, v, from, ...(into === undefined ? {} : { into }) });
      }

      const [a, b] = [s.endToEndMs, d.signal.endToEndMs];
      if (a === undefined || b === undefined) continue;
      const [name, lru] = [signalNamed(s.id), lruNamed(c.receiver)];
      const common = { signals: [name], lrus: [lru], item: `${name.name} to ${lru.name}`, before: shortOf(c), after: shortOf(d), evidence: `${ms(a)}: ${shortOf(c)} -> ${ms(b)}: ${shortOf(d)}`, target: openTiming(d) };
      const told = `Before, this delivery ${toldOf(c)}. Now it ${toldOf(d, true)}`;
      const judged = d.verdict === 'Verified' || d.verdict === 'Estimated';
      // A failure that was proven and is within the limit by estimate only is no proof that it was mended.
      const proven = c.verdict === 'Verified' || (c.verdict === 'Failed' && c.route?.result?.status === 'bounded');
      if ((d.verdict === 'Unassessed' && c.verdict !== 'Unassessed') || (d.verdict === 'Estimated' && proven)) say('coverage-not-verified', coveredKey(s.id, c.receiver), { ...common, text: `${told}.` });
      // One that failed by a path that is gone, or by a limit that is easier now, was not mended.
      else if (c.verdict === 'Failed' && judged && !lost.length && (!above(b, a) || (d.delayMs !== undefined && d.delayMs <= a))) say('coverage-mended', coveredKey(s.id, c.receiver), { ...common, text: `${told}. The limit of ${ms(a)} is ${above(b, a) ? 'met too' : a === b ? 'the same' : `${ms(b)} now`}.` });
    }

    const stood = (all: Covered[]) => {
      if (!all.length) return '';
      const worst = worstOf(all);
      return ` Before, ${all.length === 1 ? 'this delivery' : `the delivery of ${signalNamed(worst.signal.id).name} to ${lruNamed(worst.receiver).name}`} ${toldOf(worst)}.`;
    };
    const told = (all: Covered[]) => all.map((c) => `${coveredKey(c.signal.id, c.receiver)}: ${shortOf(c)}`).sort();
    for (const s of was.signals.values()) {
      const why = s.retiredBy ? undefined : signalGone(s.id);
      const all = retired.get(s.id) ?? [];
      const limits = LIMITS.flatMap((l) => { const n = l.of(s); return isPositive(n) ? [`${l.id} ${l.value(n, s)}`] : []; });
      const needs = (old.sourceNeeds ?? []).filter((n) => n.signalId === s.id && isJudged(n));
      if (!why || (!all.length && !limits.length && !needs.length)) continue;
      const lrus = distinct(all.map((c) => lruNamed(c.receiver)));
      say('coverage-retired', s.id, {
        limited: limits.length > 0 || needs.length > 0,
        signals: [signalNamed(s.id)], lrus, item: signalNamed(s.id).name, before: all.length ? shortOf(worstOf(all)) : limits.length ? list(limits) : 'independent sources needed', after: 'retired',
        text: `${signalNamed(s.id).name} ${why} ${lrus.length ? `It went to ${some(lrus.map((x) => x.name))}.` : 'It had no receiver.'}${limits.length ? ` Its limits went with it: ${list(limits)}.` : ''}${needs.length ? ` What ${some(needs.map((n) => lruNamed(n.receiver).name))} needed of independent sources went with it.` : ''}${stood(all)}`,
        evidence: [...limits, ...told(all), ...needs.map((n) => `sources for ${n.receiver}: ${n.nominal}/${n.minimum}`).sort()].join(' | '), target: nowOf(s.id) ? openSignal(s.id) : { label: screenLabel('signals'), action: 'Open', screen: 'signals' },
      });
    }
    for (const [uid, device] of was.devices) {
      if (lruNow(uid)) continue;
      const all = [...was.deliveries.values()].filter((c) => c.receiver === uid);
      const wires = old.discreteLinks.flatMap((l) => l.discretes.map((x) => ({ ...l, x })));
      const got = [...new Set([...all.map((c) => signalNamed(c.signal.id).name), ...wires.filter((l) => l.to === device.id).map((l) => l.x.name)])];
      const sent = [...old.messages.filter((m) => old.roles[m.id]?.[device.id] === 'P').map((m) => ({ id: m.id, name: messageNamed(m.id) })), ...wires.filter((l) => l.from === device.id).map((l) => l.x)];
      const needs = (old.sourceNeeds ?? []).filter((n) => n.receiver === uid && isJudged(n));
      if (!got.length && !sent.length && !needs.length && !old.mappings.some((m) => m.device === device.id)) continue;
      const passed = old.messages.filter((m) => old.roles[m.id]?.[device.id] === 'P').flatMap((m) => m.signalIds);
      say('coverage-retired', uid, {
        limited: all.some((c) => hasLimit(c.signal)) || passed.some((id) => hasLimit(was.signals.get(id))) || needs.length > 0,
        signals: distinct(all.map((c) => signalNamed(c.signal.id))), lrus: [lruNamed(uid)], item: device.id, before: all.length ? shortOf(worstOf(all)) : sent.length ? `sent ${some(sent.map((x) => x.name))}` : 'in the design', after: 'retired',
        text: `${device.id} ${removed(uid)}${got.length ? ` It received ${some(got)}.` : ''}${sent.length ? ` It sent ${some(sent.map((x) => x.name))}.` : ''}${needs.length ? ` What it needed of independent sources went with it: ${some(needs.map((n) => signalNamed(n.signalId).name))}.` : ''}${stood(all)}`,
        evidence: [...told(all), ...needs.map((n) => `sources of ${n.signalId}: ${n.nominal}/${n.minimum}`).sort(), ...sent.map((x) => `sent ${x.id}`).sort()].join(' | '), target: { label: screenLabel('devices'), action: 'Open', screen: 'devices' },
      });
    }
    for (const [about, all] of noReceiver) {
      const [{ c }] = all;
      const lru = lruNamed(c.receiver);
      const signals = distinct(all.map((x) => signalNamed(x.c.signal.id)));
      const worst = worstOf(all.map((x) => x.c));
      const asked = all.filter((x) => x.asked);
      const names = (xs: typeof all) => some(distinct(xs.map((x) => signalNamed(x.c.signal.id))).map((x) => x.name));
      const not = all.filter((x) => !x.asked);
      say('coverage-receiver-lost', about, {
        signals, lrus: [lru], item: `${some(signals.map((x) => x.name))} to ${lru.name}`, before: shortOf(worst), after: not.length ? 'not a receiver' : 'does not arrive',
        text: [...(not.length ? [`${lru.name} is no longer a receiver of ${names(not)}.`] : []), ...(asked.length ? [`${lru.name} still asks for ${names(asked)}, and nothing brings it any more.`] : []), `Before, ${all.length === 1 ? 'this delivery' : `the delivery of ${signalNamed(worst.signal.id).name}`} ${toldOf(worst)}.`].join(' '),
        evidence: all.map((x) => `${x.c.signal.id}: ${shortOf(x.c)} -> ${x.asked ? 'does not arrive' : 'not asked for'}`).sort().join(' | '), target: openRoute(c.messages[0], c.receiver, c.signal.id),
      });
    }
    for (const [about, all] of noPath) {
      const [{ c, d, w }] = all;
      const lru = lruNamed(c.receiver);
      const signals = distinct(all.map((x) => signalNamed(x.c.signal.id)));
      const names = some(signals.map((x) => x.name));
      const one = signals.length === 1;
      const count = (x: Covered) => x.ways.filter((y) => y.arrives).length;
      const by = `${messageNamed(w.messageId)}${w.arrives ? ` on ${busNow(w.bus)?.name ?? w.busName}` : ''}`;
      // As many as before, but what set two of them apart is gone.
      const [m, n] = [count(c), count(d)];
      const shared = w.arrives && n >= m;
      const apart = arrivesOn(c) !== arrivesOn(d) ? (x: Covered) => ` on ${arrivesOn(x)}` : (x: Covered) => ` from ${list([...new Set(x.ways.filter((y) => y.arrives).flatMap((y) => y.senders.split('+')))].map((uid) => lruNamed(uid).name))}`;
      const paths = (x: Covered) => `${plural(count(x), 'path')}${shared ? apart(x) : ''}`;
      say('coverage-path-lost', about, {
        signals, lrus: [lru], item: `${messageNamed(w.messageId)} to ${lru.name}`, before: paths(c), after: paths(d),
        text: shared ? `The path by ${by} is not a path of its own any more. ${names} came to ${lru.name} by ${paths(c)}, and ${one ? 'comes' : 'come'} by ${paths(d)} now. What stops one of these stops the other too.`
          : w.arrives ? `The path by ${by} is gone. ${names} came to ${lru.name} by ${plural(m, 'path')}, and ${one ? 'comes' : 'come'} by ${n} now, on ${arrivesOn(d)}.`
          : `${lru.name} no longer asks for ${by}, which did not arrive before. ${names} still ${one ? 'comes' : 'come'} on ${arrivesOn(d)}.`,
        evidence: all.map((x) => `${x.c.signal.id}: ${plural(count(x.c), 'path')}, ${shortOf(x.c)} -> ${plural(count(x.d), 'path')}, ${shortOf(x.d)}`).sort().join(' | '), target: openRoute(w.messageId, c.receiver, c.signal.id),
      });
    }
    for (const [about, all] of coarser) {
      const [{ c, d, v }] = all;
      const name = signalNamed(c.signal.id);
      const step = (n: number | undefined) => (n === undefined ? 'not known' : `${plainNumber(n)}${unit(c.signal)}`);
      const values = (side: 'from' | 'into') => [...new Set(all.map((x) => step(x[side])))].join(', ');
      const [r] = v.routes;
      say('coverage-coarser', about, {
        signals: [name], lrus: all.map((x) => lruNamed(x.c.receiver)), item: `${name.name} on ${v.busName}`, before: values('from'), after: values('into'),
        text: all.every((x) => x.into === undefined) ? `The resolution on ${v.busName} is not known any more. It was ${values('from')}.` : `The resolution on ${v.busName} is coarser: it was ${values('from')} and is ${values('into')}.`,
        evidence: all.map((x) => `${x.c.receiver}: ${step(x.from)} -> ${step(x.into)}`).sort().join(' | '),
        target: r.channel ? { label: v.busName, action: 'Open', screen: 'analog', param: v.busName, target: { realization: r.realization.id, channel: r.channel.id } }
          : { label: messageNamed(v.messageId), action: 'Open frame', screen: 'messages', param: v.messageId, target: { realization: r.realization.id, frame: r.frame!.id, signal: d.signal.id } },
      });
    }
  }

  /** Discretes: a wire from one LRU to another, without a message or a limit. */
  function wires() {
    const cutNow = new Set(deliveriesOf(p).discretes.flatMap((y) => (y.state === 'disconnected' ? [y.discrete] : [])));
    for (const { discrete: x, receiver, state } of deliveriesOf(old).discretes) {
      const [uid, after] = [uidOf(old, receiver), wireNow(x.id)];
      const here = lruNow(uid)?.id;
      if (here === undefined) continue;
      const asked = after?.to === here;
      if (asked && (!cutNow.has(after.x) || state === 'disconnected')) continue;
      const name = after?.x.name ?? x.name;
      say('coverage-receiver-lost', `${x.id}/${uid}`, {
        signals: [{ id: x.id, name }], lrus: [lruNamed(uid)], item: `${name} to ${here}`, before: state === 'disconnected' ? 'not connected' : 'connected', after: asked ? 'not connected' : 'not a receiver',
        text: asked ? `${here} still asks for the discrete ${name}, and no wire brings it any more.` : `${here} no longer gets the discrete ${name}.`,
        evidence: `${state === 'disconnected' ? 'not connected' : 'connected'} -> ${asked ? 'not connected' : 'not asked for'}`, target: { label: here, action: 'Open', screen: 'devices', param: here },
      });
    }
  }

  /** The variables that software has for a value, which are part of the ICD. Names beside the ICD are in no baseline. */
  function bindings() {
    const [had, has] = [named(old), named(p)];
    for (const { uid, device, id, field, names, apart } of had.values()) {
      const here = lruNow(uid)?.id;
      const s = was.signals.get(id);
      const after = s && nowOf(id);
      if (here === undefined || (s && (!after || after.retiredBy))) continue;
      const wire = s ? undefined : wireNow(id);
      const discrete = wire && [wire.from, wire.to].includes(here) ? wire.x : undefined;
      // With no message, or no wire, there is nothing left to name. That is a loss of its own.
      if (after ? !messagesAt(p, here).some((m) => m.signalIds.includes(after.id)) : !discrete) continue;
      const got = has.get(`${seat(uid)}/${after?.id ?? discrete!.id}/${field}`);
      const open = after && got && (apart || got.apart) ? unnamed(namedPaths(old, device, id, field), namedPaths(p, here, after.id, field)) : [];
      if (got && !open.length) continue;
      const name = after ? signalNamed(id) : { id, name: discrete!.name };
      // A path went, and the name was set aside until somebody says which path it is for. No file has it meanwhile.
      const aside = p.mappings.some((m) => m.unassigned && m.device === here && (m.discreteId ?? m.signalId) === (after ?? discrete)!.id && names.includes(m[field]?.trim() ?? ''));
      const what = field === 'variable' ? 'flight software variable' : 'simulation name';
      const buses = list([...new Set(open.map((x) => x.bus))]);
      say('coverage-binding-lost', `${id}/${uid}/${field === 'variable' ? 'software' : 'simulation'}`, {
        signals: [name], lrus: [lruNamed(uid)], item: `${name.name} at ${here}`, before: list(names), after: got ? `none on ${buses}` : 'none',
        text: got ? `${here} has no ${what} any more for ${name.name} on ${buses}. It has one for another path.` : `${here} has no ${what} any more for ${name.name}. ${aside ? `${list(names)} is still there, but no path is given for it.` : `It was ${list(names)}.`}`,
        evidence: `${names.join(', ')} -> ${got ? `none on ${open.map((x) => x.transmission).sort().join(', ')}` : 'none'}`, target: { label: here, action: 'Open', screen: 'software', param: here },
      });
    }
  }
}

type Field = 'variable' | 'simulation';
interface Name { uid: string; device: string; id: string; field: Field; names: string[]; /** A name is for one source or path only. */ apart: boolean }
/** What each LRU has a name for, by permanent ID of the LRU, record and field. */
function named(p: Project): Map<string, Name> {
  const out = new Map<string, Name>();
  for (const m of p.mappings) for (const field of ['variable', 'simulation'] as const) {
    const name = m[field]?.trim();
    if (!name || m.unassigned) continue;
    const [uid, id] = [uidOf(p, m.device), m.discreteId ?? m.signalId];
    const key = `${uid}/${id}/${field}`;
    const apart = m.subscriptionId !== undefined || m.frameId !== undefined;
    const had = out.get(key);
    if (!had) out.set(key, { uid, device: m.device, id, field, names: [name], apart });
    else { had.apart ||= apart; if (!had.names.includes(name)) had.names = [...had.names, name].sort(); }
  }
  return out;
}
interface NamedPath { transmission: string; bus: string; name?: string }
const namedPaths = (p: Project, device: string, signalId: string, field: Field): NamedPath[] => withBusTypes(p.busTypes, () => messagesAt(p, device).filter((m) => m.signalIds.includes(signalId)).flatMap((m) => {
  const { one, each } = variablesAt(p, device, signalId, [m.id]);
  const nameIn = (x: SoftwareMapping | undefined) => x?.[field]?.trim() || undefined;
  if (each) return each.map(({ path, mapping }) => ({ transmission: path.transmission, bus: path.bus, name: nameIn(mapping) }));
  return pathsByMessage(p, device, signalId, m.id).filter((x) => x.messageId === m.id).map((x) => ({ transmission: x.transmission, bus: x.bus, name: nameIn(one) }));
}));
/** The paths that are there in both versions, had a name and have none. */
const unnamed = (a: NamedPath[], b: NamedPath[]) => b.filter((x) => !x.name && a.some((y) => y.transmission === x.transmission && y.name));

/**
 * Each way of before with the one that it is now. The same transmission on the same bus from the same sender is the same way.
 * Another one, or the same where one of these is another, takes its place where two ways that had a bus or a sender each do not share one now.
 */
function waysNow(c: Covered, d: Covered): { w: Way; v?: Way }[] {
  const fixed = new Map(c.ways.flatMap((w) => { const v = d.ways.find((x) => x.key === w.key && x.bus === w.bus && x.senders === w.senders); return v ? [[w, v] as const] : []; }));
  const pairs = [...fixed];
  const fresh = d.ways.filter((x) => x.arrives && ![...fixed.values()].includes(x));
  const fits = (w: Way, v: Way) => pairs.every(([a, b]) => (v.bus !== b.bus || w.bus === a.bus) && (v.senders !== b.senders || w.senders === a.senders));
  return c.ways.flatMap((w): { w: Way; v?: Way }[] => {
    const same = fixed.get(w);
    if (same) return [{ w, v: same }];
    // It did not arrive and is still asked for: nothing is lost, whatever became of it.
    if (!w.arrives && d.messages.includes(w.messageId)) return [];
    const v = fresh.find((f) => f.key === w.key && fits(w, f)) ?? fresh.find((f) => fits(w, f));
    if (!v) return [{ w }];
    fresh.splice(fresh.indexOf(v), 1);
    pairs.push([w, v]);
    return [{ w, v }];
  });
}

const kept = new WeakMap<Project, WeakMap<Project, { history: Revision[]; found: CoverageFinding[] }>>();
/** What was lost, retired and mended between two versions, kept for those that a screen shows. For the words `history` says which commit took something out. */
export function lostCoverage(before: AnyDesign, after: AnyDesign, history: Revision[] = []): CoverageFinding[] {
  const [was, now] = [projectOf(before), projectOf(after)];
  let own = kept.get(now);
  if (!own) kept.set(now, (own = new WeakMap()));
  const had = own.get(was);
  if (had?.history === history) return had.found;
  const found = coverageBetween(coverageOf(was), coverageOf(now), history);
  own.set(was, { history, found });
  return found;
}
/** Of two designs alone, what a release policy asks about: every loss and every retirement, which `kind` tells apart. */
export const lossesBetween = (before: AnyDesign, after: AnyDesign): CoverageFinding[] => lostCoverage(before, after).filter((f) => f.kind !== 'mended');

export interface SortedCoverage {
  open: CoverageFinding[];
  accepted: (Decided & { finding: CoverageFinding })[];
  /** What was accepted once, on other values. Of a loss it is a part of `open`. */
  stale: Decided[];
  /** Without those that have a reason, which are in `accepted`. */
  retired: CoverageFinding[];
  mended: CoverageFinding[];
}
/** The same with what was decided about them, by the rule that holds for every accepted warning. */
export function sortCoverage(findings: CoverageFinding[], dispositions: Disposition[] = []): SortedCoverage {
  const { open, accepted, stale } = sortFindings({ findings: findings.filter((f) => f.kind !== 'mended') }, dispositions.filter((d) => isAboutCoverage(d.finding)));
  const all = open as CoverageFinding[];
  return { open: all.filter((f) => f.kind === 'loss'), accepted: accepted as SortedCoverage['accepted'], stale, retired: all.filter((f) => f.kind === 'retired'), mended: findings.filter((f) => f.kind === 'mended') };
}
