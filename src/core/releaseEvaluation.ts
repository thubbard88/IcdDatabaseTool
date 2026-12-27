import { brief, LONGEST } from './brief';
import { plainBlockers, sameAsLast, type Blocker } from './blockers';
import type { Finding, Unassessed } from './checks';
import { DEFAULT_CODEC } from './codec/cCodec';
import type { Deliveries, SignalDelivery } from './deliveries';
import { same } from './diff';
import { sortFindings } from './dispositions';
import type { InstanceDesign } from './instances/types';
import { deviceById } from './lookup';
import { lossesBetween, type CoverageFinding } from './lostCoverage';
import { isEmptyDesign } from './model/empty';
import type { Evaluation, Reason } from './model/evaluation';
import type { Baseline, Disposition, Project } from './model/types';
import type { Place } from './places';
import { mendOf, noDelayOn, wayToLimit, type Way } from './provable';
import { baselineDesign, candidateOf, candidateProject, exportProblem, labelProblem, sumOf, sumsOf } from './released';
import { releaseFiles, type AlsoMake, type ReleaseFile } from './releaseFiles';
import { hasPolicy, policyChecksum, rulingOf, rulingSum, type EffectivePolicy, type FileKind, type Level, type Numbered, type Ruling } from './releasePolicy';
import { approvalsUnderPolicy, rolesWithout, sameRelease } from './releaseRule';
import { list, plural } from './routing';
import { checksum } from './sha256';
import { checksOf, deliveriesOf, healthNow, pendingCount } from './shared';
import { FORM, markText, namesOf, refTo, stored, unmarkText } from './stored/names';
import { keptDesign, keptToShow, sumsBefore } from './stored/records';

/**
 * Judges a candidate for release by the effective policy. The one place that does: the screens, the command line tool and the
 * checker all take their reasons from here. See docs/design/release-policy.md.
 */

/** All that the content of a release is judged by. What is not in here changes no result: no signal bindings, no history, no edits. */
export interface Subject {
  /** As committed. */
  design: InstanceDesign;
  /** The accepted warnings in stored form, with IDs in the place of names. */
  dispositions: Disposition[];
  /** The last release. Without `design` where it did not keep one. */
  base?: { label: string; checksum: string; design?: InstanceDesign };
  policy: EffectivePolicy;
}

export type { Evaluation, Reason };
export type { Numbered };

/** The rule of a warning, by Finding.rule. All others are `warnings`. */
const RULE_OF = new Map<string, 'receivers' | 'bindings'>([
  ...(['routing-no-subscriber', 'routing-no-sender', 'routing-no-reach', 'not-carried', 'subscription-unavailable'] as const).map((r) => [r, 'receivers'] as const),
  ...(['unmapped', 'names-not-assigned'] as const).map((r) => [r, 'bindings'] as const),
]);

const FILE_NAMES: Record<FileKind, string> = {
  pins: 'Pin lists', requirements: 'Generated requirements', latency: 'Latency report', 'c-headers': 'C headers', 'cpp-headers': 'C++ headers', 'c-codecs': 'Wire codecs in C',
  'python-codecs': 'Wire codecs in Python', wireshark: 'Wireshark dissectors', simulink: 'Files for Simulink', simulation: 'Files for simulation',
};

const effectAt = (level: Level, accepted = false): Reason['effect'] => (level === 'block' ? 'blocks' : accepted ? 'accepted' : level === 'settle' ? 'blocks' : 'reported');
const placeOf = ({ screen, param, target }: Place): Place => ({ screen, ...(param === undefined ? {} : { param }), ...(target ? { target } : {}) });
const placeOfFinding = (f: Finding): Place => placeOf(f.targets[0] ?? { screen: f.where });
const mark = (id: string) => `{${refTo(id)}}`;

const EFFECTS: readonly Reason['effect'][] = ['blocks', 'reported', 'optional', 'accepted'];
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** What it says, without repeating a name that is too long to read. The key is whole, as it says which reason it is. */
const readable = (r: Reason): Reason => (Math.max(r.item.length, r.text.length, r.mend.length) > LONGEST ? { ...r, item: brief(r.item), text: brief(r.text), mend: brief(r.mend) } : r);
/** In one order everywhere, what blocks first. One for each key: damaged data can hold an ID twice, and then the worst counts. */
function inOrder(reasons: Reason[]): Reason[] {
  const seen = new Set<string>();
  return [...reasons].sort((a, b) => EFFECTS.indexOf(a.effect) - EFFECTS.indexOf(b.effect) || compare(a.key, b.key)).filter((r) => !seen.has(r.key) && seen.add(r.key)).map(readable);
}

/** What stands for or against the content itself. The same on every computer, as it goes by the subject alone. */
export function judgeContent(s: Subject): Reason[] {
  const bare = candidateProject(s.design);
  const names = namesOf(bare, stored(bare));
  const say = (text: string) => unmarkText(names, text);
  const p: Project = { ...bare, dispositions: s.dispositions.map((d) => ({ ...d, finding: say(d.finding), item: say(d.item), text: say(d.text), evidence: say(d.evidence) })) };
  return inOrder([
    ...(isEmptyDesign(p.committed) ? [standing('empty', 'The committed design is empty, so there is nothing to release.', 'Commit a design first.')] : []),
    ...ofFindings(p, checksOf(p).findings, s.policy, (id) => markText(names, id)),
    ...ofPaths(p, s.policy), ...ofUnassessed(p, s.policy), ...ofFiles(s), ...ofLosses(p, s, (id) => markText(names, id)),
  ]);
}

function ofFindings(p: Project, findings: Finding[], { rules }: EffectivePolicy, keyOf: (id: string) => string, of?: 'losses'): Reason[] {
  const sorted = sortFindings({ findings }, p.dispositions);
  const reopened = new Set(sorted.stale.map((x) => x.finding));
  const reasonOf = (f: Finding, accepted?: Disposition): Reason => {
    const rule = f.level === 'Error' ? 'errors' : of ? (f.rule === 'coverage-retired' ? 'retired' : 'coverage') : RULE_OF.get(f.rule) ?? 'warnings';
    // What was taken out as a whole, without any limit, is there to be read. Accepting it is possible, and nothing waits for it.
    const level = rule === 'errors' ? 'block' : rule === 'retired' && !(f as CoverageFinding).limited ? 'report' : rules[rule];
    return {
      key: `${rule}:${keyOf(f.id)}`, rule, effect: effectAt(level, !!accepted), nature: 'failing', item: f.item,
      text: `${f.text}${accepted ? ` Accepted by ${accepted.reviewer}: ${accepted.reason}` : reopened.has(f) ? ' It was accepted on other evidence, which does not count any more.' : ''}`,
      mend: rule === 'errors' ? 'Mend it. Nobody can accept an error.' : level === 'block' ? 'Mend it. This policy lets nobody accept it.' : accepted ? 'Nothing has to be done.' : rule === 'retired' ? (level === 'settle' ? 'Say with a reason why it was taken out, or put it back.' : 'Look whether it was meant to be taken out.') : 'Mend it, or accept it with a reason.',
      place: placeOfFinding(f),
    };
  };
  return [...sorted.open.filter((f) => f.level !== 'Info').map((f) => reasonOf(f)), ...sorted.accepted.map((x) => reasonOf(x.finding, x.decision))];
}

/** Signals with a limit in a message that nobody receives. The limit is held against nothing, which must not look as if it were met. */
export function limitsWithoutReceiver(p: Project, deliveries: Pick<Deliveries, 'signals'>) {
  const heard = new Set(deliveries.signals.map((d) => d.signal.id));
  const signals = new Map([...p.signals].reverse().map((s) => [s.id, s]));
  return p.messages.flatMap((message) => [...new Set(message.signalIds)].flatMap((id) => {
    const signal = signals.get(id);
    return !signal || signal.endToEndMs === undefined || heard.has(id) ? [] : [{ message, signal, limitMs: signal.endToEndMs }];
  }));
}
export const NO_RECEIVER = 'It has no receiver, so there is no delay to hold against its end-to-end limit.';

/**
 * Critical paths: those with an end-to-end limit. One that does not arrive has no delay to judge, so it is here as well, whatever
 * became of the finding about it: a warning can be accepted, a missing result not. One that is late has an error of its own.
 */
function ofPaths(p: Project, { rules }: EffectivePolicy): Reason[] {
  const deliveries = deliveriesOf(p);
  const judged = new Map(healthNow(p).rows.find((r) => r.id === 'latency')!.items.map((x) => [x.key, x]));
  const reasonOf = (rule: 'unassessed' | 'estimated', path: string, item: string, text: string, place: Place, lost = false, ways: Way[] = []): Reason => ({
    key: `${rule}:path:${path}`, rule, effect: effectAt(rules[rule]), nature: lost ? 'failing' : 'unassessed', item, text, place: ways.find((w) => w.place)?.place ?? place,
    mend: lost ? 'See to it that it arrives. To accept a warning about it is not enough.' : [...new Set(ways.map((w) => mendOf(w, rule)))].join(' ') || 'Fill in what is missing.',
  });
  // Where an estimate blocks too and nothing can end it, to fill in the rest is not enough. That is said at once.
  const still = (d: SignalDelivery) => (d.state !== 'incomplete' || rules.estimated !== 'block' ? undefined
    : d.routes.map((r) => (r.state === 'incomplete' && r.result ? wayToLimit(p, r.result) : undefined)).find((w) => w && !w.place));
  // Each route of the state that decides has to be settled.
  const waysOf = (d: SignalDelivery) => (d.state === 'estimated' ? d.routes.flatMap((r) => (r.state === 'estimated' && r.result && wayToLimit(p, r.result)) || [])
    : d.state === 'incomplete' ? d.routes.flatMap((r) => (r.state === 'incomplete' && !r.result && noDelayOn(p, r.bus)) || []) : []);
  return [
    ...deliveries.signals.filter((d) => d.signal.endToEndMs !== undefined).flatMap((d) => {
      const x = judged.get(`${d.message.id}/${d.signal.id}/${d.receiver}`)!;
      const lost = d.state === 'not carried' || d.state === 'disconnected';
      if (!lost && x.verdict !== 'Unassessed' && x.verdict !== 'Estimated') return [];
      const path = `${d.message.id}/${d.signal.id}/${mark(deviceById(p, d.receiver)?.uid ?? d.receiver)}`;
      const why = x.reasons.filter((r) => r.verdict === x.verdict).map((r) => r.text).join(' ');
      const after = still(d);
      const reason = reasonOf(x.verdict === 'Estimated' ? 'estimated' : 'unassessed', path, `${x.name} ${x.detail}`, x.verdict === 'Estimated' ? `Within its limit by estimate only. ${why}` : why, placeOf(x.link), lost, waysOf(d));
      return [after ? { ...reason, mend: `${reason.mend} ${mendOf(after, 'estimated')}` } : reason];
    }),
    ...limitsWithoutReceiver(p, deliveries).map(({ message, signal }) => reasonOf('unassessed', `${message.id}/${signal.id}/`, `${signal.name} in ${message.name}`, NO_RECEIVER, { screen: 'messages', param: message.id })),
  ];
}

const WORDS = /[\p{L}\p{N}_-]+/gu;
const FIRST_WORD = /[\p{L}\p{N}_-]+/u;
const ENDS_IN_WORD = /[\p{L}\p{N}_-]$/u;
const STARTS_WITH_WORD = /^[\p{L}\p{N}_-]/u;
/**
 * Text with the permanent ID in the place of each name. What is not assessed often has no ID of its own, and a key must not hold a
 * name. Where two records have one name, the text does not say which is meant, and the first counts.
 */
function withIds(p: Project): (text: string) => string {
  const ids = new Map<string, string>();
  /** By the first word of a name: where in the name it starts, as at 1 in "[Mach]", and how long such names are. */
  const shapes = new Map<string, Map<string, { from: number; length: number }>>();
  const add = (name: string, id: string) => {
    const first = name.match(FIRST_WORD);
    if (!first || ids.has(name)) return;
    ids.set(name, id);
    const [word, from, length] = [first[0], first.index!, name.length];
    const same = shapes.get(word) ?? shapes.set(word, new Map()).get(word)!;
    same.set(`${from}/${length}`, { from, length });
  };
  for (const d of p.devices) add(d.id, d.uid ?? d.id);
  for (const b of p.buses) add(b.name, b.id);
  // A field has a name of its own, which stays when its signal is renamed.
  for (const r of p.realizations) for (const f of r.frames) for (const x of f.layout?.fields ?? []) if (x.signalId) add(x.name, x.signalId);
  for (const x of [...p.signals, ...p.messages]) add(x.name, x.id);
  // The longest name that fits is the one that is meant.
  const tried = new Map([...shapes].map(([word, all]) => [word, [...all.values()].sort((a, b) => b.length - a.length)]));
  return (text) => {
    let out = '';
    let at = 0;
    for (const m of text.matchAll(WORDS)) {
      for (const { from, length } of tried.get(m[0]) ?? []) {
        const [start, end] = [m.index - from, m.index - from + length];
        const name = text.slice(start, end);
        const id = start < at ? undefined : ids.get(name);
        if (id === undefined || (ENDS_IN_WORD.test(name) && STARTS_WITH_WORD.test(text.slice(end, end + 2)))) continue;
        out += `${text.slice(at, start)}{${id}}`;
        at = end;
        break;
      }
    }
    return out + text.slice(at);
  };
}

function ofUnassessed(p: Project, { rules }: EffectivePolicy): Reason[] {
  const ids = withIds(p);
  const keyOf = (u: Unassessed) => `open:${ids(`${u.where}/${u.param ?? u.about ?? u.item}`)}/${checksum(ids(u.gap ?? u.text)).slice(0, 8)}`;
  return checksOf(p).unassessed.map((u): Reason => {
    // A need for sources. Its ID is made of permanent IDs. A person can settle it, so it can block without locking the project for good.
    const [rule, key, mend] = u.settle === undefined ? ['open' as const, keyOf(u), 'Fill in what is missing.'] : ['unassessed' as const, `unassessed:sources:${u.about}`, u.settle];
    return { key, rule, effect: effectAt(rules[rule]), nature: 'unassessed', item: u.item, text: u.text, mend, place: placeOf({ screen: u.where, param: u.param }) };
  });
}

/** What has to be asked for so that all required files are made. */
function alsoMake(files: readonly FileKind[]): AlsoMake {
  const [c, python, wireshark] = (['c-codecs', 'python-codecs', 'wireshark'] as const).map((k) => files.includes(k));
  return {
    ...(c || python || wireshark ? { codecs: { ...DEFAULT_CODEC, ...(python ? { python } : {}), ...(wireshark ? { wireshark } : {}) } } : {}),
    ...(files.includes('simulink') ? { simulink: true } : {}), ...(files.includes('simulation') ? { simulation: true } : {}),
  };
}

function ofFiles({ design, policy }: Subject): Reason[] {
  const files = releaseFiles({ label: 'candidate', format: FORM, state: 'Released', checksum: sumOf(design), snapshot: design }, 'values', alsoMake(policy.files));
  return files.flatMap((f: ReleaseFile): Reason[] => {
    if (!f.skip) return [];
    const required = policy.files.includes(f.kind);
    // Several files of one kind can be of one bus. They are skipped together, for the same reason.
    return [{
      key: `files:${f.kind}${f.about === undefined ? '' : `:${mark(f.about)}`}`, rule: 'files', effect: required ? 'blocks' : 'optional', nature: 'failing', item: f.title, text: f.skip,
      mend: required ? `Mend what is named. This policy asks for: ${FILE_NAMES[f.kind]}.` : 'Nothing has to be done. This policy does not ask for it.', place: { screen: 'code' },
    }];
  });
}

/** What the design no longer covers of what the last release did. Accepted like any warning, by an entry in the dispositions. */
function ofLosses(p: Project, { base, policy }: Subject, keyOf: (id: string) => string): Reason[] {
  if (!base) return [];
  // Nobody can mend that afterwards, so it cannot block for good.
  if (!base.design) return [{ key: 'coverage:not-compared', rule: 'coverage', effect: 'reported', nature: 'unassessed', item: `Baseline ${base.label}`, text: `${base.label} did not keep its content, so what was lost since cannot be said.`, mend: 'Compare the two by hand.', place: { screen: 'baselines' } }];
  // The candidate as it is judged by the other rules, so that its deliveries are not worked out twice.
  return ofFindings(p, lossesBetween(base.design, p), policy, keyOf, 'losses');
}

/** What is known beside the content when somebody wants to release it. */
export interface Standing {
  /** The approvals that are asked for and not given for this content. */
  lacking: string[];
  /** How many changes are not committed. */
  pending: number;
  /** The last release, where another one would hold just the same. */
  same?: string;
  /** Why the label cannot be used. */
  label?: string;
  /** What no longer matches its checksum. */
  altered?: string;
  /** Whether evidence of the second check fits. Else why it does not. */
  recheck?: { fits: true } | { fits: false; text: string };
}

const standing = (key: string, text: string, mend: string, place?: Place): Reason => ({ key: `standing:${key}`, rule: 'standing', effect: 'blocks', nature: 'failing', item: 'Release', text, mend, ...(place ? { place } : {}) });

const badLabel = (why: string | undefined): Reason[] => (why === undefined ? [] : [standing('label', why, 'Choose another label.')]);

/** What stands in the way beside the content. */
export function judgeStanding(s: Standing, policy: EffectivePolicy): Reason[] {
  return inOrder([
    ...s.lacking.map((role): Reason => ({
      key: `approvals:${role}`, rule: 'approvals', effect: effectAt(policy.rules.approvals), nature: 'failing', item: role, text: `${role} is asked for and not given for this content.`, mend: 'Ask for the approval.', place: { screen: 'baselines' },
    })),
    ...(s.pending ? [standing('pending', `There ${s.pending === 1 ? 'is' : 'are'} ${plural(s.pending, 'uncommitted change')}.`, 'Commit or discard first.', { screen: 'changes' })] : []),
    ...(s.same === undefined ? [] : [standing('same', `Nothing has changed since ${s.same}.`, 'There is nothing to release.', { screen: 'baselines' })]),
    ...badLabel(s.label),
    ...(s.altered === undefined ? [] : [standing('altered', s.altered, 'Bring back what was stored.')]),
    // Without a word on it there is no evidence.
    ...(policy.recheck && !s.recheck?.fits ? [{
      key: 'recheck:evidence', rule: 'recheck', effect: 'blocks', nature: 'unassessed', item: 'Second check', text: s.recheck?.text ?? 'This content has not been checked independently.', mend: 'Run the checker again.',
    } satisfies Reason] : []),
  ]);
}

/** A policy that cannot be read lets nothing be released. `error` is that of `readReleasePolicy`. */
export const unreadablePolicy = (error: string): Reason => ({ key: 'policy:unreadable', rule: 'policy', effect: 'blocks', nature: 'failing', item: 'Release policy', text: error, mend: 'Mend the policy, or use the version that wrote it.' });

/** The whole answer. Only `blocks` decides the result. */
export function evaluation({ design, base }: { design: InstanceDesign; base?: { label: string; checksum: string } }, reasons: Reason[], revision: string, policy: Numbered | undefined): Evaluation {
  return {
    policy: policy ? { number: policy.number, preset: policy.effective.preset, checksum: policyChecksum(policy.effective) } : null,
    candidate: { revision, checksum: sumOf(design) }, base: base ? { label: base.label, checksum: base.checksum } : null,
    result: reasons.some((r) => r.effect === 'blocks') ? 'blocked' : 'passes', reasons: inOrder(reasons),
  };
}

/** The part of a project that its content is judged by. */
export function subjectOf(p: Project): Omit<Subject, 'policy'> {
  const { committed, dispositions = [] } = keptToShow(p);
  const last = p.baselines[0];
  // Only what the release itself holds. The history can say what was in an older one, but it is in no checksum.
  const design = last?.snapshot && baselineDesign(p, last.label);
  return { design: committed, dispositions, ...(last ? { base: { label: last.label, checksum: last.checksum ?? '', ...(design ? { design: keptDesign(design) } : {}) } } : {}) };
}

/** How a project stands beside its content. In a governed project the server knows which approvals count. */
export function standingOf(p: Project, { approvals }: Pick<EffectivePolicy, 'approvals'>, label?: string): Standing {
  const pending = pendingCount(p);
  const last = p.baselines[0];
  const [altered, wrong] = [last?.snapshot && exportProblem(last), label === undefined ? undefined : labelProblem(p, label)];
  return {
    lacking: pending ? approvals : rolesWithout(approvals, approvalsUnderPolicy(p), ...sumsOf(p)), pending,
    ...(!pending && sameAsLast(p) ? { same: last.label } : {}), ...(wrong ? { label: wrong } : {}), ...(altered ? { altered } : {}),
  };
}

const RULE_OF_BLOCKER: Record<Blocker['kind'], Reason['rule']> = { errors: 'errors', approvals: 'approvals', policy: 'policy', recheck: 'recheck', pending: 'standing', empty: 'standing', same: 'standing' };

/** What is released goes by rules that are stored: with others in the same save, anybody could go round them. */
const UNSAVED: Reason = {
  key: 'policy:unsaved', rule: 'policy', effect: 'blocks', nature: 'failing', item: 'Release policy', text: 'The release policy, or the list of approvals that it asks for, was changed and is not saved yet.', mend: 'Save first, then release.', place: { screen: 'baselines' },
};

interface Judged { dispositions: Disposition[]; last: Baseline | undefined; sum: string; reasons: Reason[] }
const judgedBefore = new WeakMap<InstanceDesign, Judged[]>();
/** The reasons of the content, worked out once for each committed design with its decisions, last release and policy. An edit changes none of these. */
function contentReasons(p: Project, policy: EffectivePolicy): Reason[] {
  const { committed, dispositions = [] } = keptToShow(p);
  const [last, sum] = [p.baselines[0], policyChecksum(policy)];
  const all = judgedBefore.get(committed) ?? [];
  const had = all.find((x) => x.sum === sum && x.last?.snapshot === last?.snapshot && x.last?.label === last?.label && x.last?.checksum === last?.checksum && same(x.dispositions, dispositions));
  if (had) return had.reasons;
  const reasons = judgeContent({ ...subjectOf(p), policy });
  judgedBefore.set(committed, [{ dispositions, last, sum, reasons }, ...all].slice(0, 4));
  return reasons;
}

/**
 * The one entry for all that ask whether a project in memory can be released. `saved` is the project as last stored. It goes by
 * the policy of the project, or by `policy`, which is `rulingOf` with one from outside. Without any the reasons are the
 * blockers that a release has always had, word for word. A `label` is looked at only when it is given. `recheck` is what the
 * server of a governed project says of the second check, see `checkStanding`.
 */
export function evaluateRelease(p: Project, saved: Project = p, policy: Ruling | undefined = rulingOf(p) ?? rulingOf(saved), { label, recheck }: { label?: string } & Pick<Standing, 'recheck'> = {}): Evaluation {
  const last = p.baselines[0];
  const about = { design: keptToShow(p).committed, ...(last ? { base: { label: last.label, checksum: last.checksum ?? '' } } : {}) };
  const { revision } = candidateOf(p);
  const wrong = badLabel(label === undefined ? undefined : labelProblem(p, label));
  if (!policy) {
    return evaluation(about, [
      ...plainBlockers(p, saved).map((b): Reason => ({
        key: `${RULE_OF_BLOCKER[b.kind]}:${b.kind}`, rule: RULE_OF_BLOCKER[b.kind], effect: 'blocks', nature: 'failing', item: 'Release', text: b.text, mend: 'Settle it before the release.', place: { screen: 'baselines' },
      })), ...wrong,
    ], revision, undefined);
  }
  const unsaved = (hasPolicy(p) || hasPolicy(saved)) && rulingSum(p) !== rulingSum(saved) ? [UNSAVED] : [];
  if ('error' in policy) return evaluation(about, [unreadablePolicy(policy.error), ...unsaved, ...wrong], revision, undefined);
  return evaluation(about, [...contentReasons(p, policy.effective), ...judgeStanding({ ...standingOf(p, policy.effective, label), recheck }, policy.effective), ...unsaved], revision, policy);
}

const COUNTED: Record<string, (n: number) => string> = {
  errors: (n) => plural(n, 'error'), 'policy:unsaved': () => 'a release policy that is not saved', 'policy:unreadable': () => 'a release policy that cannot be read', 'standing:altered': () => 'a last release that was altered',
};
/** What blocks by an evaluation with a policy, put together by kind. The reasons themselves say what each is. */
export function blockersIn(e: Evaluation): Blocker[] {
  const blocking = e.reasons.filter((r) => r.effect === 'blocks');
  const of = (test: (r: Reason) => boolean) => blocking.filter(test);
  const keyed = (key: string) => blocking.find((r) => r.key === key);
  const [errors, lacking] = [of((r) => r.rule === 'errors'), of((r) => r.rule === 'approvals')];
  const [pending, empty, same_] = ['pending', 'empty', 'same'].map((k) => keyed(`standing:${k}`));
  const said = ['policy:unreadable', 'policy:unsaved', 'standing:altered'].filter(keyed).map((k) => COUNTED[k](1));
  const others = of((r) => !['errors', 'approvals', 'standing', 'policy', 'recheck'].includes(r.rule));
  const recheck: Blocker[] = of((r) => r.rule === 'recheck').length ? [{ kind: 'recheck', text: 'a second check that has not passed' }] : [];
  const policy = [...said, ...(others.length ? [`${plural(others.length, 'point')} of the release policy`] : [])];
  const all: Blocker[] = [
    ...(errors.length ? [{ kind: 'errors' as const, text: COUNTED.errors(errors.length) }] : []),
    ...(pending ? [{ kind: 'pending' as const, text: pending.text.replace(/^There (is|are) |\.$/g, '') }] : empty ? [{ kind: 'empty' as const, text: 'an empty design' }] : []),
    ...(lacking.length ? [{ kind: 'approvals' as const, text: `${plural(lacking.length, 'missing approval')} (${list(lacking.map((r) => r.item))})` }] : []),
    ...(policy.length ? [{ kind: 'policy' as const, text: list(policy) }] : []),
  ];
  return [...(all.length || !same_ ? all : [{ kind: 'same' as const, text: `n${same_.text.slice(1, -1)}` }]), ...recheck];
}

/**
 * Why a save cannot store the releases that it adds, in a project that has a release policy or gets one: each is judged again,
 * by the policy that is stored. For the extension host, whatever the page sent. `undefined` as well where neither has a policy.
 * In a governed project the server decides, and this only says the same beforehand: `recheck` is what it says of the second check.
 */
export function refusedByPolicy(stored: Project, next: Project, recheck?: Standing['recheck']): string | undefined {
  if (!hasPolicy(stored) && !hasPolicy(next)) return undefined;
  const added = next.baselines.filter((b) => !stored.baselines.some((x) => sameRelease(x, b)));
  if (!added.length) return undefined;
  const refuse = (b: Baseline, why: string) => `Release ${b.label} cannot be stored: ${why}`;
  const ruling = rulingOf(stored);
  if (ruling && 'error' in ruling) return refuse(added[0], `the release policy cannot be read. ${ruling.error}`);
  if (!ruling || rulingSum(stored) !== rulingSum(next)) return refuse(added[0], 'the same save changes the release policy, or the approvals that it asks for. Save that first, then release.');
  for (const b of added) {
    const why = notByPolicy(next, b, ruling, recheck);
    if (why) return refuse(b, why);
  }
  return undefined;
}

/** What the release policy has against a release that is in the project already, judged as if it were not. */
function notByPolicy(p: Project, b: Baseline, policy: Numbered, recheck: Standing['recheck']): string | undefined {
  const altered = exportProblem(b);
  if (altered || !b.snapshot) return altered;
  if (b.policy?.checksum !== policyChecksum(policy.effective) || policyChecksum(b.policy.effective) !== b.policy.checksum) return 'it does not hold the release policy of this project as it is stored.';
  // As the project was before it: only what was released earlier, and nothing edited or committed later.
  const design = keptDesign(b.snapshot);
  const before: Project = { ...p, baselines: p.baselines.slice(p.baselines.indexOf(b) + 1) };
  const last = before.baselines[0];
  const wrong = last?.snapshot && exportProblem(last);
  const label = labelProblem(before, b.label);
  const reasons = [
    ...judgeContent({ ...subjectOf(before), design, policy: policy.effective }),
    ...judgeStanding({ lacking: rolesWithout(policy.effective.approvals, approvalsUnderPolicy(p), sumOf(design), ...sumsBefore(design)), pending: 0, ...(label ? { label } : {}), ...(wrong ? { altered: wrong } : {}), recheck }, policy.effective),
  ];
  const blocking = inOrder(reasons).filter((r) => r.effect === 'blocks');
  if (blocking.length) return `its release policy blocks it for ${plural(blocking.length, 'reason')}. ${blocking.slice(0, 3).map((r) => `${r.item}: ${r.text}`).join(' ')}${blocking.length > 3 ? ` And ${blocking.length - 3} more.` : ''}`;
  const said = (all: readonly Reason[]) => inOrder([...all]).map((r) => `${r.effect} ${r.key}`).join('\n');
  return b.evaluation?.result === 'passes' && said(b.evaluation.reasons) === said(reasons) ? undefined : 'what it says of its evaluation is not what is found now. Release it again.';
}
