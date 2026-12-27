import type { ApprovalRecord, Project } from './model/types';
import { candidateOf, sumsOf, type Candidate } from './released';
import { heads, labelOf } from './commits';
import { nameProblem } from './people';
import { rulingSum } from './releasePolicy';
import { approvalsUnderPolicy, rolesAsked, rolesWithout } from './releaseRule';
import { plural } from './routing';
import { pendingCount } from './shared';

/**
 * Who approved what. A record names the exact content it was given for by its
 * checksum, and counts only while that is still the content of the design. In a
 * project with a release policy it names that one as well, and ends with any
 * change of it. It is a note in a file that others can edit, not a signature.
 */

/** Beside the name on an approval, wherever one is shown. */
export const NOT_VERIFIED = '(recorded name, not verified)';

export interface ApprovalState {
  role: string;
  /** False for a role that is no longer asked for but still has records. */
  asked: boolean;
  /** The record that counts for the design as it is now. */
  current?: ApprovalRecord;
  /** Records given for other content, or under another release policy, newest first. See `underOtherPolicy`. */
  earlier: ApprovalRecord[];
}

/**
 * What to call the content a record was given for. A commit can get another
 * label, and different content, when it is put on top of someone else's, so the
 * label written at the time may by now belong to something nobody approved.
 */
export function approvedRevision(p: Project, a: ApprovalRecord): string {
  const left = p.history.find((h) => h.design === a.checksum);
  if (left) return labelOf(p.history, left);
  // Several commits together, after Git branches were merged. None of them left this by itself.
  const now = candidateOf(p);
  if (heads(p.history).length > 1 && now.revision === a.revision && now.checksum === a.checksum) return a.revision;
  const named = p.history.filter((h) => h.rev === a.revision);
  // A commit from before its design was recorded cannot contradict the record.
  return named.length === 1 && !named[0].design ? a.revision : `content that no commit in the history has now, called ${a.revision} then`;
}

const newestFirst = (a: ApprovalRecord, b: ApprovalRecord) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);

export function approvalStates(p: Project): ApprovalState[] {
  const records = p.approvalRecords ?? [];
  const content = pendingCount(p) ? [] : sumsOf(p);
  const standing = new Set(approvalsUnderPolicy(p));
  return [...new Set([...p.approvals, ...records.map((r) => r.role)])].map((role) => {
    const mine = records.filter((r) => r.role === role).sort(newestFirst);
    const current = mine.find((r) => standing.has(r) && content.includes(r.checksum) && r.name.trim());
    return { role, asked: p.approvals.includes(role), ...(current ? { current } : {}), earlier: mine.filter((r) => r !== current) };
  });
}

/** Whether an approval was given for the committed design as it is now, and ended only as the release policy is another one since. */
export const underOtherPolicy = (p: Project, a: ApprovalRecord): boolean => sumsOf(p).includes(a.checksum) && !approvalsUnderPolicy(p).includes(a);

/** What a release says about its approvals: those that counted, and the roles that had none. */
export function approvalsAt(p: Project): { given: ApprovalRecord[]; missing: string[] } {
  const states = approvalStates(p);
  return { given: states.flatMap((s) => (s.current ? [s.current] : [])), missing: states.filter((s) => s.asked && !s.current).map((s) => s.role) };
}

/** Approvals that a release needs and does not have, where `stored` counts as well. See releaseRule.ts. */
export function approvalsLacking(p: Project, stored: Project): string[] {
  const roles = rolesAsked(p, stored);
  return roles.length && !pendingCount(p) ? rolesWithout(roles, approvalsUnderPolicy(p), ...sumsOf(p)) : roles;
}

/** Why no approval can be recorded now. What is on screen has to be what is approved. */
export function approvalBlocker(p: Project): string | undefined {
  const pending = pendingCount(p);
  if (pending) return `An approval is for one committed revision, and there ${pending === 1 ? 'is' : 'are'} ${plural(pending, 'uncommitted change')}. Commit first.`;
  return p.history.length ? undefined : 'An approval is for one committed revision, and nothing has been committed yet.';
}

/** Records an approval of the content someone was looking at. Refused when the design has moved on since. */
export function approve(p: Project, seen: Candidate, role: string, name: string, now: string): { project: Project; error?: string } {
  const fail = (error: string) => ({ project: p, error });
  if (!p.approvals.includes(role)) return fail(`${role} is not asked for in this project.`);
  if (!name.trim()) return fail('Say who approved it.');
  const badName = nameProblem(name);
  if (badName) return fail(badName);
  const blocker = approvalBlocker(p);
  if (blocker) return fail(blocker);
  const current = candidateOf(p);
  if (current.revision !== seen.revision || current.checksum !== seen.checksum) return fail(`Not recorded: the committed design changed since you opened this (${seen.revision} to ${current.revision}). Review it and try again.`);
  if (approvalStates(p).some((s) => s.role === role && s.current)) return fail(`${role} is already recorded for this content.`);
  // One record for a role and content, so that is what tells two of them apart when files are merged.
  const others = (p.approvalRecords ?? []).filter((r) => r.role !== role || r.checksum !== current.checksum);
  const policy = rulingSum(p);
  return { project: { ...p, approvalRecords: [{ role, name: name.trim(), date: now, revision: current.revision, checksum: current.checksum, ...(policy === undefined ? {} : { policy }) }, ...others] } };
}

export function removeApproval(p: Project, record: ApprovalRecord): Project {
  const left = (p.approvalRecords ?? []).filter((r) => r.role !== record.role || r.checksum !== record.checksum);
  return left.length === p.approvalRecords?.length ? p : { ...p, approvalRecords: left };
}

export function roleProblem(p: Project, role: string): string | undefined {
  const text = role.trim();
  if (!text) return 'Say which approval is needed.';
  return p.approvals.some((a) => a.trim().toLowerCase() === text.toLowerCase()) ? `${text} is already on the list.` : undefined;
}
export const askFor = (p: Project, role: string): Project => (roleProblem(p, role) ? p : { ...p, approvals: [...p.approvals, role.trim()] });
/** Stops asking for an approval. Records already given under it stay. */
export const stopAsking = (p: Project, role: string): Project => ({ ...p, approvals: p.approvals.filter((a) => a !== role) });
