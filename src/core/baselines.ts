import { version } from '../../package.json';
import { FORM, namedDesign, stored as inStoredForm } from './stored/names';
import { idSnapshot } from './stored/oldNames';
import { keptToShow, namedSnapshot, readDesign, sumsBefore, type AnyDesign } from './stored/records';
import { emptyProject, isEmptyDesign } from './model/empty';
import type { Baseline, Design, Disposition, Project } from './model/types';
import type { InstanceDesign } from './instances/types';
import { approvalsAt, approvalsLacking } from './approvals';
import { designAt } from './changes';
import { runChecks } from './checks';
import { latestLabel } from './commits';
import { same } from './diff';
import { checksOf, pendingCount } from './shared';
import { toCsv, type Cell } from './csv';
import { isAboutCoverage, sortFindings, tally } from './dispositions';
import { lostCoverage, sortCoverage } from './lostCoverage';
import { nameProblem } from './people';
import { blocksRelease } from './releaseRule';
import { list, plural } from './routing';
import { checksum } from './sha256';

/** Releases: frozen copies of the committed design, and what is exported from them. */

export const GENERATOR = `ICD Workbench ${version}`;

/** The exact content someone looked at before pressing Release. */
export interface Candidate {
  revision: string;
  checksum: string;
}

const summed = new WeakMap<InstanceDesign, string>();
export const sumOf = (d: InstanceDesign): string => { const had = summed.get(d) ?? checksum(d); summed.set(d, had); return had; };

export const candidateOf = (p: Project): Candidate => ({ revision: latestLabel(p.history) ?? 'r0', checksum: sumOf(keptToShow(p).committed) });

/**
 * The checksums that stand for the committed design as it is now. The same content had others in the forms of before, and
 * an approval given for one of those is still for this.
 */
export function sumsOf(p: Project): string[] {
  const { committed } = keptToShow(p);
  const had = sums.get(committed);
  if (had) return had;
  const now = [sumOf(committed), ...sumsBefore(committed)];
  sums.set(committed, now);
  return now;
}
const sums = new WeakMap<InstanceDesign, string[]>();

/**
 * What stands in the way of releasing the project as it is now. `stored` is the
 * project as last saved, whose rule on missing approvals holds until another is saved.
 */
export const releaseBlockers = (p: Project, stored: Project = p): string[] => blockersOf(p, stored).map((x) => x.text);

export interface Blocker { kind: 'errors' | 'pending' | 'empty' | 'approvals' | 'same'; text: string }

/** In a sentence, or undefined when nothing blocks. */
export const blockedText = (all: Blocker[]): string | undefined => (!all.length ? undefined : all[0].kind === 'same' ? `N${all[0].text.slice(1)}` : `Blocked by ${list(all.map((x) => x.text))}`);

/** Decisions that hold about what was lost since the last release. Another release has none of them, as it is what the next one is compared with. */
export function acceptedLosses(p: Project): Disposition[] {
  const last = p.dispositions?.some((d) => isAboutCoverage(d.finding)) ? p.baselines[0] : undefined;
  const before = last && baselineDesign(p, last.label);
  return before ? sortCoverage(lostCoverage(before, keptToShow(p).committed), p.dispositions).accepted.map((a) => a.decision) : [];
}

/** Whether another release would hold just what the last one does: the content, who approved it and the warnings accepted. */
export function sameAsLast(p: Project): boolean {
  const last = p.baselines[0];
  if (!last?.checksum || !sumsOf(p).includes(last.checksum)) return false;
  const decisions = sortFindings(checksOf(p), p.dispositions).accepted.map((a) => a.decision);
  // An old release may not say.
  const { approvals = approvalsAt(p), validation } = last;
  return same(approvals, approvalsAt(p)) && same(validation?.decisions?.filter((d) => !isAboutCoverage(d.finding)) ?? decisions, decisions);
}

/** The same, with what each is about. */
export function blockersOf(p: Project, stored: Project = p): Blocker[] {
  const pending = pendingCount(p);
  const { errors } = tally(sortFindings(checksOf(p), p.dispositions));
  const lacking = blocksRelease(p, stored) ? approvalsLacking(p, stored) : [];
  const all: Blocker[] = [
    ...(errors ? [{ kind: 'errors' as const, text: plural(errors, 'error') }] : []),
    ...(pending ? [{ kind: 'pending' as const, text: plural(pending, 'uncommitted change') }] : isEmptyDesign(p.committed) ? [{ kind: 'empty' as const, text: 'an empty design' }] : []),
    ...(lacking.length ? [{ kind: 'approvals' as const, text: `${plural(lacking.length, 'missing approval')} (${list(lacking)})` }] : []),
  ];
  return all.length || !sameAsLast(p) ? all : [{ kind: 'same', text: `nothing has changed since ${p.baselines[0].label}` }];
}

export function labelProblem(p: Project, label: string): string | undefined {
  const text = label.trim();
  if (!text) return 'Give the release a label.';
  if (p.baselines.some((b) => b.label.trim().toLowerCase() === text.toLowerCase())) return `There is already a baseline ${text}. A released label is never reused.`;
  return undefined;
}

/** "2.3" gives "2.4"; "Rev B" is left for the user to choose. */
const following = (label: string) => label.replace(/(\d+)(?!.*\d)/, (n) => String(Number(n) + 1));

/**
 * Freezes the committed design under a label. Everything is checked again
 * here, against the project as it is at this moment; on any failure the
 * project comes back untouched.
 */
export function release(p: Project, candidate: Candidate, label: string, actor: string, now: string, stored: Project = p): { project: Project; error?: string } {
  const fail = (error: string) => ({ project: p, error });
  const bad = labelProblem(p, label);
  if (bad) return fail(bad);
  if (!actor.trim()) return fail('Say who is releasing it.');
  const badName = nameProblem(actor);
  if (badName) return fail(badName);
  const blockers = releaseBlockers(p, stored);
  if (blockers.length) return fail(`Not released: ${blockers.join(' and ')}.`);
  const current = candidateOf(p);
  if (current.revision !== candidate.revision || current.checksum !== candidate.checksum) return fail(`Not released: the committed design changed since you opened this release (${candidate.revision} to ${current.revision}). Review it and try again.`);
  const report = runChecks(p);
  const sorted = sortFindings(report, p.dispositions);
  const { errors, warnings, accepted, reopened } = tally(sorted);
  const name = label.trim();
  const baseline: Baseline = {
    label: name, format: FORM, state: 'Released', date: now, id: `${name}-${current.revision}-${current.checksum.slice(0, 12)}`, revision: current.revision, actor: actor.trim(),
    checksum: current.checksum, generator: GENERATOR,
    // The decisions are copied, so withdrawing one later does not rewrite what was released.
    validation: { errors, warnings, unassessed: report.unassessed.length, accepted, reopened, decisions: [...sorted.accepted.map((a) => a.decision), ...acceptedLosses(p)] },
    approvals: approvalsAt(p),
    snapshot: structuredClone(keptToShow(p).committed),
  };
  return {
    project: {
      ...p, baseline: name, baselineLabel: `Baseline ${name} + working copy`, nextRelease: following(name),
      baselines: [baseline, ...p.baselines.map((b) => ({ ...b, state: 'Superseded' as const }))],
    },
  };
}

/** Why nothing can be exported from a baseline, or undefined when it can. */
export function exportProblem(b: Baseline | undefined): string | undefined {
  if (!b) return 'There is no baseline yet.';
  if (!b.snapshot) return `${b.label} was recorded before baselines kept their content, so nothing can be exported from it.`;
  if (checksum(b.snapshot) !== b.checksum) return `The stored content of ${b.label} no longer matches its checksum. It has been altered since release.`;
  return undefined;
}

/** The first rows of a table made from a baseline: which release it is of. */
export const identityRows = (b: Baseline): Cell[][] => [['# Baseline', b.id ?? b.label], ['# Revision', b.revision ?? ''], ['# Checksum', b.checksum ?? ''], ['# Released', b.date ?? ''], ['# Generated by', b.generator ?? '']];
/** A label as part of a file name. */
export const inFileName = (label: string) => label.replace(/[^A-Za-z0-9._-]+/g, '-');
export const pinFileName = (label: string) => `icd-pins-${inFileName(label)}.csv`;

/** The project as it was released. Parts of a design that may be left out do not leak in from the working copy. */
export function baselineProject(p: Project, b: Baseline): Project | undefined {
  const { records: _records, samplingMethods: _methods, deviceTypes: _types, busTypes: _busTypes, requirementIds: _ids, sourceNeeds: _needs, ...rest } = p;
  const design = namedSnapshot(b);
  return design && ({ ...rest, ...design } as Project);
}

/**
 * A design that was committed or released, as a project of its own, so that nothing of the working copy gets into a result: no
 * signal bindings, no history, no edits. `rest` is what else is known of it.
 */
export function candidateProject(design: AnyDesign, rest: Partial<Pick<Project, 'baseline' | 'baselineLabel' | 'oldNames' | 'removedIds' | 'dispositions'>> = {}): Project {
  // Its own rule on requirement IDs or none, never that of a new project.
  const { requirementIds: _ids, ...none } = emptyProject();
  const committed = readDesign(design);
  return { ...none, ...namedDesign(committed), committed, ...rest } as Project;
}

/** Every connector pin in a baseline. The same baseline always gives the same bytes. */
export function pinCsv(b: Baseline): string {
  const rows = [
    ...identityRows(b),
    ['device', 'connector', 'type', 'gender', 'pin', 'signal', 'interface', 'direction', 'wire', 'goes_to'],
    ...(namedSnapshot(b)?.connectors ?? []).flatMap((c) => Object.entries(c.pins).map(([pin, x]) => [c.dev, c.ref, c.type, c.gender, pin, ...x])),
  ];
  return toCsv(rows);
}

/** The design a baseline stands for, in stored form: its own copy, or the revision it names. */
export function baselineDesign(p: Project, label: string): Design | undefined {
  const b = p.baselines.find((x) => x.label === label);
  if (!b?.snapshot) return b?.revision ? designAt(p, b.revision) : undefined;
  return b.format ? readDesign(b.snapshot) : idSnapshot(b.snapshot as Design, inStoredForm(p).oldNames);
}
