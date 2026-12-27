import { approvalsAt, approvalsLacking } from './approvals';
import { same } from './diff';
import { isAboutCoverage, sortFindings, tally } from './dispositions';
import { isEmptyDesign } from './model/empty';
import type { Project } from './model/types';
import { sumsOf } from './released';
import { blocksRelease } from './releaseRule';
import { list, plural } from './routing';
import { checksOf, pendingCount } from './shared';

/** What blocks a release, in few words, and the rules of a project that has no release policy. */

/** At most one of each kind. `policy` stands for all that only a release policy asks for, which the reasons of `evaluateRelease` name one by one, and `recheck` for the second check. */
export interface Blocker { kind: 'errors' | 'pending' | 'empty' | 'approvals' | 'policy' | 'recheck' | 'same'; text: string }

/** In a sentence, or undefined when nothing blocks. */
export const blockedText = (all: Blocker[]): string | undefined => (!all.length ? undefined : all[0].kind === 'same' ? `N${all[0].text.slice(1)}` : `Blocked by ${list(all.map((x) => x.text))}`);

/** Whether another release would hold just what the last one does: the content, who approved it and the warnings accepted. */
export function sameAsLast(p: Project): boolean {
  const last = p.baselines[0];
  if (!last?.checksum || !sumsOf(p).includes(last.checksum)) return false;
  const decisions = sortFindings(checksOf(p), p.dispositions).accepted.map((a) => a.decision);
  // An old release may not say.
  const { approvals = approvalsAt(p), validation } = last;
  return same(approvals, approvalsAt(p)) && same(validation?.decisions?.filter((d) => !isAboutCoverage(d.finding)) ?? decisions, decisions);
}

/** What stands in the way of a release in a project without a release policy. `stored` is the project as last saved. */
export function plainBlockers(p: Project, stored: Project): Blocker[] {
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
