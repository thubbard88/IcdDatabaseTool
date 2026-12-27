import { recordsOf } from '../extension/explorerFindings';
import { assumptions, type Finding } from '../core/checks';
import type { DeliveryRoute, DeliveryState } from '../core/deliveries';
import { sortFindings, tally } from '../core/dispositions';
import { healthOf } from '../core/health';
import { COVERAGE_RULES, lostCoverage, sortCoverage, type CoverageFinding } from '../core/lostCoverage';
import { withBusTypes } from '../core/protocols';
import { checksum } from '../core/sha256';
import { checksOf, deliveriesOf } from '../core/shared';
import { delayText, marginText } from '../core/timing';
import { VERDICTS, type Verdict } from '../core/verdict';
import { busRef, designOfBaseline, deviceRef, findBaseline, sourceText, type Opened, type Version } from './project';
import { byKey, compare, counted, EXIT, Refusal, section, type Classes, type Result } from './result';

/** `validate` and `timing`: what Checks and Health say about a version of the project, with keys to go by. */

export const VALIDATE_CLASSES: Classes = { error: 'failing', warning: 'failing', unassessed: 'unassessed', estimated: 'unassessed', open: 'unassessed', coverage: 'failing' };
/** What --fail-on can only look for in a comparison, so only with --since. */
export const needsSince = (name: string) => name === 'coverage' || (COVERAGE_RULES as readonly string[]).some((r) => name === `rule:${r}`);
export const TIMING_CLASSES: Classes = { error: 'failing', unassessed: 'unassessed', estimated: 'unassessed' };

const LEVELS = { Error: 0, Warning: 1, Info: 2 } as const;

/** The deliveries of the project, each a signal of a message to one LRU, with the verdict that Health gives it. */
export function pathsOf({ p, mark }: Version) {
  return withBusTypes(p.busTypes, () => {
    const deliveries = deliveriesOf(p);
    const judged = new Map(healthOf(p, checksOf(p), deliveries).rows.find((r) => r.id === 'latency')!.items.map((x) => [x.key, x]));
    const route = (r: DeliveryRoute) => ({
      bus: busRef(p, r.bus.name), realization: r.realization.id, ...(r.frame ? { frame: r.frame.id } : { channel: r.channel!.id }), state: r.state,
      ...(r.result ? { delayMs: r.result.knownDelayMs ?? null, complete: r.result.status !== 'incomplete' && r.result.status !== 'overloaded', marginMs: r.result.marginMs ?? null, delay: delayText(r.result), margin: marginText(r.result) } : {}),
    });
    const paths = deliveries.signals.map((d) => {
      const at = judged.get(`${d.message.id}/${d.signal.id}/${d.receiver}`)!;
      return {
        key: mark(`path:${d.message.id}/${d.signal.id}/${d.receiver}`), message: { id: d.message.id, name: d.message.name }, signal: { id: d.signal.id, name: d.signal.name },
        receiver: deviceRef(p, d.receiver) as { id: string; name: string } | null, critical: d.signal.endToEndMs !== undefined, limitMs: d.signal.endToEndMs ?? null, state: d.state as DeliveryState | 'no receiver', verdict: at.verdict,
        reasons: at.reasons.map((r) => r.text), routes: d.routes.map(route),
      };
    });
    // A limit on a signal that goes to nobody is held against nothing, and must not look as if it were met.
    const asked = new Set(deliveries.signals.map((d) => d.signal.id));
    const nowhere = p.messages.flatMap((m) => [...new Set(m.signalIds)].flatMap((id): typeof paths => {
      const s = p.signals.find((x) => x.id === id);
      return !s || s.endToEndMs === undefined || asked.has(id) ? [] : [{
        key: `path:${m.id}/${id}/`, message: { id: m.id, name: m.name }, signal: { id, name: s.name }, receiver: null, critical: true, limitMs: s.endToEndMs, state: 'no receiver', verdict: 'Unassessed',
        reasons: ['It has no receiver, so there is no delay to hold against its end-to-end limit.'], routes: [],
      }];
    }));
    return [...paths, ...nowhere].sort(byKey);
  });
}
type Path = ReturnType<typeof pathsOf>[number];

const tallied = (paths: Path[]) => Object.fromEntries(VERDICTS.map((v) => [v, paths.filter((x) => x.verdict === v).length])) as Record<Verdict, number>;
const classesOf = (critical: Path[]) => { const n = tallied(critical); return { error: n.Failed, unassessed: n.Unassessed, estimated: n.Estimated }; };
const pathLines = (paths: Path[]) => paths.flatMap((x) => [`${x.key}`, `  ${x.signal.name} in ${x.message.name}${x.receiver ? ` to ${x.receiver.name}` : ''}. ${x.reasons.join(' ')}`]);
const sayPaths = (paths: Path[]) => [
  ...section('Critical paths that fail', pathLines(paths.filter((x) => x.verdict === 'Failed'))),
  ...section('Critical paths that are not assessed', pathLines(paths.filter((x) => x.verdict === 'Unassessed'))),
  ...section('Critical paths within their limit by estimate only', pathLines(paths.filter((x) => x.verdict === 'Estimated'))),
];
const pathCount = (paths: Path[]) => { const n = tallied(paths); return `Critical paths, those with an end-to-end limit: ${paths.length}. ${n.Verified} verified, ${n.Failed} failed, ${n.Estimated} estimated, ${n.Unassessed} not assessed.`; };

export function validate(v: Version): Result {
  const { p, mark } = v;
  const report = checksOf(p);
  const sorted = sortFindings(report, p.dispositions);
  const reopened = new Set(sorted.stale.map((x) => x.finding));
  const accepted = new Map(sorted.accepted.map((x) => [x.finding, x.decision]));
  const say = (f: Finding) => {
    const parts = new Set(f.targets.flatMap((t) => [t.target?.realization, t.target?.frame, t.target?.channel].filter((x) => x !== undefined)));
    return {
      key: mark(f.id), rule: f.rule, level: f.level, status: accepted.has(f) ? 'accepted' : reopened.has(f) ? 'reopened' : 'open', item: f.item, realizations: f.record === undefined ? [] : [f.record], text: f.text, actual: f.actual ?? null, expected: f.expected ?? null,
      records: [...recordsOf(p, f), ...[...parts].map((id) => ({ kind: 'part', id }))].sort((a, b) => compare(`${a.kind}:${a.id}`, `${b.kind}:${b.id}`)),
      reason: accepted.get(f)?.reason ?? null,
    };
  };
  const findings = report.findings.map(say).sort((a, b) => LEVELS[a.level] - LEVELS[b.level] || byKey(a, b));
  const unassessed = report.unassessed.map((u) => ({
    key: `${mark(`unassessed:${u.where}/${u.param ?? u.about ?? u.item}`)}/${checksum(mark(u.gap ?? u.text)).slice(0, 8)}`, item: u.item, realizations: u.record?.split(', ') ?? [], text: u.text, screen: u.where,
  })).sort(byKey);
  const paths = pathsOf(v).filter((x) => x.critical);
  const critical = classesOf(paths);
  const n = tally(sorted);
  const lines = (level: Finding['level'], status: (s: string) => boolean = (s) => s !== 'accepted') => findings.filter((f) => f.level === level && status(f.status))
    .flatMap((f) => [`${f.key}${f.status === 'reopened' ? '  (was accepted on other evidence)' : ''}`, `  ${f.item}: ${f.text}${f.reason ? ` Accepted: ${f.reason}` : ''}`]);
  return {
    data: { findings, unassessed, paths, passing: [...report.passing].sort(compare), assumptions: withBusTypes(p.busTypes, () => assumptions(p)).sort(compare), summary: { ...n, unassessed: unassessed.length, paths: tallied(paths) } },
    text: [
      ...section('Errors', lines('Error')), ...section('Warnings', lines('Warning')), ...section('Accepted warnings', lines('Warning', (s) => s === 'accepted')), ...section('For information', lines('Info')),
      ...sayPaths(paths), ...section('Not assessed or estimated', unassessed.map((u) => `${u.item}: ${u.text}`)),
      '', `${counted([[n.errors, 'error'], [n.warnings, 'open warning'], [n.accepted, 'accepted warning']])}, ${unassessed.length} not assessed or estimated. ${pathCount(paths)}`,
    ],
    // A critical path known to fail counts as an error, also where its finding is a warning.
    counts: {
      ...critical, error: n.errors + critical.error, warning: n.warnings, open: unassessed.length,
      ...Object.fromEntries([...new Set(sorted.open.map((f) => f.rule))].map((rule) => [`rule:${rule}`, sorted.open.filter((f) => f.rule === rule).length])),
    },
  };
}

/** The same, and what is no longer covered since a baseline: the findings that the review of changes shows, with the same IDs. */
export function validateSince(v: Version, o: Opened, label: string): Result {
  if (v.source.kind === 'baseline' && v.source.label === label) throw new Refusal(EXIT.usage, `--since and --baseline both name ${label}, so there is nothing to compare.`);
  const b = findBaseline(o, label);
  const all = lostCoverage(designOfBaseline(o, label), v.p, o.project.history);
  // Decisions are those of the project: a release has none about what it is compared with later.
  const { open, accepted, stale, retired, mended } = sortCoverage(all, o.project.dispositions);
  const reasons = new Map(accepted.map((x) => [x.finding, x.decision.reason]));
  const reopened = new Set<Finding>(stale.map((x) => x.finding));
  const status = (f: CoverageFinding) => (f.kind === 'mended' ? 'mended' : reasons.has(f) ? 'accepted' : reopened.has(f) ? 'reopened' : f.kind === 'retired' ? 'retired' : 'open');
  const lines = (fs: CoverageFinding[]) => fs.flatMap((f) => [`${f.id}${reopened.has(f) ? '  (was accepted on other evidence)' : ''}`, `  ${f.item}: ${f.text}${reasons.has(f) ? ` Accepted: ${reasons.get(f)}` : ''}`]);
  const r = validate(v);
  return {
    ...r,
    data: {
      ...r.data,
      coverage: {
        since: { label, id: b.id ?? null, revision: b.revision ?? null, checksum: b.checksum ?? null },
        findings: all.map((f) => ({
          key: f.id, rule: f.rule, kind: f.kind, status: status(f), item: f.item, before: f.before, after: f.after, text: f.text, signals: f.signals, lrus: f.lrus,
          open: { screen: f.targets[0].screen, param: f.targets[0].param ?? null, ...(f.targets[0].target ? { target: f.targets[0].target } : {}) }, evidence: f.evidence, reason: reasons.get(f) ?? null,
        })),
        summary: { open: open.length, accepted: accepted.length, retired: retired.length, mended: mended.length },
      },
    },
    text: [
      ...r.text, ...section(`Coverage lost since baseline ${label}`, lines(open)), ...section('Accepted losses', lines(accepted.map((x) => x.finding))), ...section('Taken out since then', lines(retired)), ...section('Mended since then', lines(mended)),
      '', `Since baseline ${label}: ${counted([[open.length, 'open loss', 'open losses'], [accepted.length, 'accepted', 'accepted']])}, ${retired.length} taken out, ${mended.length} mended.`,
    ],
    counts: { ...r.counts, coverage: open.length, ...Object.fromEntries(COVERAGE_RULES.map((rule) => [`rule:${rule}`, [...open, ...retired].filter((f) => f.rule === rule).length])) },
  };
}

export function timing(v: Version): Result {
  const paths = pathsOf(v);
  const critical = paths.filter((x) => x.critical);
  return {
    data: { paths, summary: { paths: tallied(critical), withoutLimit: paths.length - critical.length } },
    text: [
      ...sayPaths(critical), ...section('Critical paths proven within their limit', pathLines(critical.filter((x) => x.verdict === 'Verified'))),
      '', `${pathCount(critical)} ${paths.length - critical.length} more have no limit.`,
    ],
    counts: classesOf(critical),
  };
}

export const about = (v: Version) => sourceText(v.source);
