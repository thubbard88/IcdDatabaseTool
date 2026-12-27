import type { Disposition, Project } from './model/types';
import type { CheckReport, Finding } from './checks/types';
import { toCsv } from './csv';
import { screenLabel } from './places';
import { localDay } from './day';

/** Decisions to live with a warning: what they apply to, and what became of them. */

/** Whether a decision is about something lost since an earlier version: see lostCoverage.ts. The checks alone cannot say whether that is still so. */
export const isAboutCoverage = (finding: string): boolean => finding.startsWith('coverage-');

/** A finding together with the decision someone once made about it. */
export interface Decided {
  finding: Finding;
  decision: Disposition;
}

export interface Sorted {
  /** Everything that still needs attention, reopened warnings included, in report order. */
  open: Finding[];
  /** Warnings whose decision holds. */
  accepted: Decided[];
  /** The part of `open` that was accepted once, on evidence that is no longer what the check finds. */
  stale: Decided[];
  /** Decisions about warnings that the checks no longer find. */
  resolved: Disposition[];
}

/**
 * The one place that decides whether a warning counts as accepted. An error is
 * never accepted, whatever the file says: the record is treated as stale.
 */
export function sortFindings(report: Pick<CheckReport, 'findings'>, dispositions: Disposition[] = []): Sorted {
  const decisions = new Map(dispositions.map((d) => [d.finding, d]));
  const out: Sorted = { open: [], accepted: [], stale: [], resolved: [] };
  for (const finding of report.findings) {
    const decision = decisions.get(finding.id);
    if (decision && finding.level === 'Warning' && decision.evidence === finding.evidence && decision.reason.trim()) {
      out.accepted.push({ finding, decision });
      continue;
    }
    out.open.push(finding);
    if (decision) out.stale.push({ finding, decision });
  }
  const found = new Set(report.findings.map((f) => f.id));
  out.resolved = [...decisions.values()].filter((d) => !found.has(d.finding) && !isAboutCoverage(d.finding));
  return out;
}

export interface Tally { errors: number; warnings: number; accepted: number; reopened: number }
export const tally = (s: Sorted): Tally => ({
  errors: s.open.filter((f) => f.level === 'Error').length,
  warnings: s.open.filter((f) => f.level === 'Warning').length,
  accepted: s.accepted.length,
  reopened: s.stale.length,
});

/** Records a decision, replacing any earlier one. Without a reason and a name, or for anything but a warning, nothing changes. */
export function acceptWarning(p: Project, f: Finding, reason: string, reviewer: string, now: string): Project {
  if (f.level !== 'Warning' || !reason.trim() || !reviewer.trim()) return p;
  const decision: Disposition = { finding: f.id, item: f.item, text: f.text, evidence: f.evidence, reason: reason.trim(), reviewer: reviewer.trim(), date: now };
  return { ...p, dispositions: [...(p.dispositions ?? []).filter((d) => d.finding !== f.id), decision] };
}

export function withdrawDecision(p: Project, finding: string): Project {
  if (!p.dispositions?.some((d) => d.finding === finding)) return p;
  return { ...p, dispositions: p.dispositions.filter((d) => d.finding !== finding) };
}

/** "Taylor, 2026-05-06" */
export const signedBy = (d: Disposition) => [d.reviewer || 'Not recorded', localDay(d.date)].filter(Boolean).join(', ');


/** The whole project's report, whatever the screen is filtered to. */
export function reportCsv(report: CheckReport, sorted: Sorted): string {
  const earlier = new Map(sorted.stale.map((s) => [s.finding.id, s.decision]));
  const rows: string[][] = [['Status', 'Item', 'Level', 'Problem', 'Fix in', 'Reason', 'Accepted on', 'Accepted by', 'Finding']];
  const signed = (d: Disposition | undefined) => [d?.reason ?? '', d ? localDay(d.date) : '', d?.reviewer ?? ''];
  for (const f of sorted.open) rows.push([earlier.has(f.id) ? 'Reopened' : 'Open', f.item, f.level, f.text, screenLabel(f.where), ...signed(earlier.get(f.id)), f.id]);
  for (const { finding: f, decision } of sorted.accepted) rows.push(['Accepted', f.item, f.level, f.text, screenLabel(f.where), ...signed(decision), f.id]);
  for (const d of sorted.resolved) rows.push(['Resolved', d.item, '', d.text, '', ...signed(d), d.finding]);
  for (const u of report.unassessed) rows.push(['Unassessed or estimated', u.about && u.about !== u.item ? `${u.item} (${u.record ?? u.about})` : u.item, '', u.text, screenLabel(u.where), '', '', '', '']);
  for (const p of report.passing) rows.push(['Passing', p, '', '', '', '', '', '', '']);
  return toCsv(rows, { quoteAll: true });
}
