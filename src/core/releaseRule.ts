import { keptDesign, sumsBefore } from './stored/records';
import type { Governed } from './model/governed';
import type { ApprovalRecord, Baseline, Project } from './model/types';
import { policyIn, rulingSum } from './releasePolicy';

/**
 * Whether a missing approval stops a release. The rule and the list of
 * approvals belong to the project, so that they are the same for everyone. The
 * stored ones count as well as those on screen: easing them and releasing in
 * one save would be a way round. Used by the screen and by the extension host.
 */

type Rule = Pick<Project, 'approvals' | 'missingApprovals'>;

export const blocksRelease = (...of: Rule[]): boolean => of.some((p) => p.missingApprovals === 'block');
export const rolesAsked = (...of: Rule[]): string[] => [...new Set(of.flatMap((p) => p.approvals))];
export const rolesWithout = (roles: string[], given: ApprovalRecord[], ...checksums: (string | undefined)[]): string[] =>
  roles.filter((role) => !given.some((a) => a.role === role && checksums.includes(a.checksum) && a.name.trim()));

/**
 * The approvals that still stand for the rules of the project: with a release policy those given under exactly this one. What
 * content each is for is another question. Without a policy all of them, as before there were any.
 */
export function approvalsUnderPolicy(p: Rule & Pick<Project, 'approvalRecords' | 'releasePolicy'>): ApprovalRecord[] {
  const [records, sum] = [p.approvalRecords ?? [], rulingSum(p)];
  return sum === undefined ? records : records.filter((r) => r.policy === sum);
}

type Kept = Pick<Project, 'releasePolicy' | 'selfApproval'>;
/**
 * A project as it was read, with what the server of a governed one judges by beside its release policy. So the checksum of
 * the policy is the same here as there. The very same project where there is no policy.
 */
export const ruledBy = <P extends Kept>(p: P, governed: Governed | undefined): P => (governed && p.releasePolicy !== undefined ? { ...p, selfApproval: governed.rules.selfApproval } : p);
/** The same without that, as it is stored. */
export function withoutRules<P extends Kept>(p: P): P {
  if (!Object.hasOwn(p, 'selfApproval')) return p;
  const { selfApproval: _server, ...rest } = p;
  return rest as unknown as P;
}
/** A copy of a governed project is an ordinary one, which nobody checks a second time: asked for that, it could never be released. */
export function asOrdinary<P extends Kept>(p: P): P {
  const policy = p.selfApproval === undefined ? undefined : policyIn(p)?.policy;
  return policy?.recheck ? { ...withoutRules(p), releasePolicy: { ...policy, recheck: null } } : withoutRules(p);
}

/** Two copies of the same release. One from before releases had an ID goes by its label. */
export const sameRelease = (a: Baseline, b: Baseline) => a.label === b.label && a.id === b.id;

/** Why the releases that a save adds cannot be stored, whatever made them. */
type Rules = Rule & Pick<Project, 'baselines'>;
/** Takes the projects as they are kept or as they are read. */
export function releaseRefusal(stored: Rules, next: Rules): string | undefined {
  if (!blocksRelease(stored, next)) return undefined;
  for (const b of next.baselines) {
    if (stored.baselines.some((x) => sameRelease(x, b))) continue;
    const missing = rolesWithout(rolesAsked(stored, next), b.approvals?.given ?? [], b.checksum, ...(b.format && b.snapshot ? sumsBefore(keptDesign(b.snapshot)) : []));
    if (missing.length) return `Release ${b.label} cannot be stored: this project blocks a release while an approval is missing, and it lacks ${missing.join(', ')}. Release again once they are given.`;
  }
  return undefined;
}
