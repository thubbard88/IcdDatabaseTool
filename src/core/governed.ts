import type { CheckReport, GivenApproval, Governed, GovernedAct, GovernedEvent, HeldRight, Refusal, Right, RightName, Rules as Asked } from './model/governed';
import type { Evaluation, Reason } from './model/evaluation';
import type { Standing as BesideContent } from './releaseEvaluation';
import { LEVELS, POLICY_FORM, presetOf, PRESETS, readReleasePolicy, RULES, type PolicyValues, type PresetName, type Recheck, type ReleasePolicy, type Rule } from './releasePolicy';
import { blank, LIMITS, said, visible } from './stored/acts';
import type { Baseline, Project } from './model/types';
import { acceptedLosses, release, type Candidate } from './baselines';
import { standingText, type Standing } from './people';
import { list } from './routing';
import { sortFindings } from './dispositions';
import { checksOf } from './shared';
import { namesOf, unmarkText } from './stored/names';

/**
 * What the screens of a governed project say, and why something in them is off. The server decides: what is off here it
 * would refuse, and it can still refuse what is on. See "For the screens of step 5" in docs/design/governed-projects.md.
 */

/** Where the database has an older form of the protection. Everything goes on as before. */
export const UPDATE_DUE = 'An update of the protection is there. The administrator of the database runs it, with the script of "icd-workbench govern update". Until then everything works as before.';
/** Where the protection is older than form 4, and something asks for a release policy or a second check. */
export const POLICY_WAITS = 'The protection of governed projects in this database is of an older form, which takes no release policy and no second check. Ask the administrator of the database to bring it up to date, with the script of "icd-workbench govern update".';
export const PROTECTED = 'This project is protected against changes by users: since it is governed, only the server records commits, approvals, releases and accepted warnings, each with the account that did it. The database administrator can still change everything.';
/** Beside the last number of the audit history, which the files of a release hold. */
export const AUDIT_KEPT = 'Keep the files outside the database: held against them, a later change of its records shows.';
/** Beside a name that the server put there. */
export const ACCOUNT = '(account checked by the server)';
/** Beside any other name in a governed project: a typed name, also that of who last changed something. */
export const RECORDED = '(recorded name, not checked by the server)';
/** Beside an approval from before the project was governed. */
export const BEFORE = '(recorded name, from before the project was governed. It does not count.)';

/** Address of the page about the protection, below Baselines. */
export const PROTECTION = 'protection:records';

export const RIGHTS: Record<RightName, { label: string; may: string }> = {
  read: { label: 'Read', may: 'May see the project. Every other right includes this one.' },
  edit: { label: 'Edit', may: 'May change the working copy, commit, and accept warnings.' },
  review: { label: 'Approve', may: 'May give one of the approvals.' },
  release: { label: 'Release', may: 'May release a committed design that has all approvals.' },
  manage: { label: 'Project manager', may: 'May give and take rights, set the rules for approvals, and take back any approval.' },
  check: { label: 'Check', may: 'May record a second check, and do nothing else. Only for an account that the administrator of the database named as a checker.' },
};
export const rightText = ({ right, role }: Right): string => (right === 'review' ? `Approve: ${role}` : RIGHTS[right].label);

export const has = (g: Governed, right: RightName, role = ''): boolean => g.rights.some((r) => r.right === right && r.role === role);
/** The rights that can be given here. An older protection knows no second check. */
export const rightsToGive = (g: Governed): RightName[] => (Object.keys(RIGHTS) as RightName[]).filter((r) => r !== 'check' || !g.noPolicy);
const lacks = (g: Governed, to: string) => `The account "${g.account}" may not ${to}. Ask a project manager for the right.`;

/** Whether the server put the account and the time into a commit or a release, by its place in the list, newest first. */
export const madeByAccount = (g: Governed, kind: 'commits' | 'releases', index: number): boolean => index < g[kind];

/** What the server recorded of the second check of a release. A release that it did not make is from before the project was governed. */
export const serverSays = ({ released = {} }: Governed, { label }: Pick<Baseline, 'label'>): { check: number | null } | null => (Object.hasOwn(released, label) ? { check: released[label] } : null);

/** Beside the author of a commit or of a release, by its place in the list. */
export const markOf = (g: Governed, kind: 'commits' | 'releases', index: number): string => (madeByAccount(g, kind, index) ? ACCOUNT : RECORDED);
/** `standingText`, with what the name in it is worth where the project is governed. */
export const standingSaid = (g: Governed | undefined, s: Standing): string => standingText(s) + (g && (s.mark || s.outdated) ? ` ${RECORDED}` : '');

/** Approvals that are asked for and not given for the design as it is committed. */
export const missingRoles = (g: Governed): string[] => g.rules.required.filter((role) => !g.approvals.some((a) => a.counts && a.role === role));

/** Why the approval cannot be given. That somebody wrote the change themselves only the server knows. */
export function approveBlocker(g: Governed, p: Project, role: string): string | undefined {
  if (!has(g, 'review', role)) return lacks(g, `give the approval ${role}`);
  if (g.approvals.some((a) => a.counts && a.role === role)) return `${role} is given already for this content.`;
  return p.history.length ? undefined : 'An approval is for one committed revision, and nothing has been committed yet.';
}

export function revokeBlocker(g: Governed, a: GivenApproval): string | undefined {
  if (a.event === undefined) return 'It is from before the project was governed, and stays as it was.';
  return has(g, 'manage') || (a.name === g.account && has(g, 'review', a.role)) ? undefined : 'An approval is taken back by whoever gave it, or by a project manager.';
}

/**
 * For `blockersOf`, where `releaseBlocker` stands beside the list and says how the second check stands in the words of the
 * server: what blocks apart from that. Otherwise "1 point of the release policy" would take the place of those words.
 */
export const checkAside = (g: Governed | undefined): BesideContent['recheck'] => (g?.check ? { fits: true } : undefined);

/** Beside the blockers that every project has, see `blockersOf`. */
export function releaseBlocker(g: Governed): string | undefined {
  if (!has(g, 'release')) return lacks(g, 'release');
  const missing = missingRoles(g);
  return missing.length ? `These approvals are missing: ${list(missing)}.` : g.check?.says ?? undefined;
}

/** For `evaluateRelease`, `blockersOf` and `release`: what the server says of the second check. Undefined where none is asked for. */
export const checkStanding = (g: Governed | undefined): BesideContent['recheck'] => {
  if (!g?.check) return undefined;
  return g.check.says === null ? { fits: true } : { fits: false, text: g.check.says };
};

export const withdrawBlocker = (g: Governed): string | undefined => (has(g, 'edit') ? undefined : lacks(g, 'take back that a warning is accepted'));
export const manageBlocker = (g: Governed): string | undefined => (has(g, 'manage') ? undefined : 'Only a project manager can change this.');

/** What to ask the server for to release what was reviewed, with what the checks find. */
export function releaseAct(p: Project, seen: Candidate, label: string, g: Governed, now: string): { act: GovernedAct } | { error: string } {
  const { project, error } = release(p, seen, label, g.account, now, p, { recheck: checkStanding(g) });
  if (error) return { error };
  const [{ label: name, validation, generator, evaluation }] = project.baselines;
  return { act: { kind: 'release', release: { label: name, validation, generator, ...(evaluation ? { evaluation } : {}) }, next: project.nextRelease } };
}

/** Why the release policy cannot be changed here, whatever it is to be. */
export const policyBlocker = (g: Governed): string | undefined => manageBlocker(g) ?? (g.noPolicy ? POLICY_WAITS : undefined);

/** A release policy to ask the server for: a preset or values of one's own, and the second check. The server gives it its number. */
export function governedPolicy(choice: PresetName | PolicyValues, recheck: Recheck | null): ReleasePolicy {
  const { rules, files } = typeof choice === 'string' ? PRESETS[choice] : choice;
  return { form: POLICY_FORM, number: 1, preset: presetOf({ rules, files }), rules: { ...rules }, files: [...files], recheck };
}

/** Why the server would refuse a release policy. The approvals always block in a governed project, so the preset `development` is none for it. */
export function policyProblem(policy: ReleasePolicy): string | undefined {
  const { error } = readReleasePolicy(policy);
  return error ?? (policy.rules.approvals === 'block' ? undefined : 'A governed project is not released without its approvals. "approvals" in its release policy can only be "block".');
}

/**
 * What to ask the server for to change the rules. `seen` are those that the form was opened with. `policy` is left out where
 * the release policy stays as it is, and null takes it away. It takes effect at once, and is no edit.
 */
export function rulesAct(g: Governed, seen: Pick<Asked, 'number'>, to: Omit<Asked, 'number'> & { policy?: ReleasePolicy | null }, reason: string): { act: GovernedAct } | { error: string } {
  const required = to.required.map((r) => r.trim());
  const error = (to.policy === undefined ? manageBlocker(g) : policyBlocker(g)) ?? rolesProblem(required) ?? (to.policy ? policyProblem(to.policy) : undefined) ?? reasonProblem(reason);
  if (error) return { error };
  return { act: { kind: 'rules', seen: seen.number, required, selfApproval: to.selfApproval, ...(to.policy === undefined ? {} : { policy: to.policy }), reason } };
}

/** What a policy asks for less strictly than the one before: rules, files, and the second check. Without a policy nothing but the approvals is asked for. */
export function weakened(before: ReleasePolicy | undefined, after: ReleasePolicy | undefined): (Rule | 'files' | 'recheck')[] {
  if (!before) return [];
  const rules = after?.rules ?? { ...PRESETS.development.rules, approvals: 'block' as const };
  return [
    ...(Object.keys(RULES) as Rule[]).filter((r) => LEVELS.indexOf(rules[r]) < LEVELS.indexOf(before.rules[r])),
    ...(before.files.some((f) => !after?.files.includes(f)) ? ['files' as const] : []), ...(before.recheck && !after?.recheck ? ['recheck' as const] : []),
  ];
}

/** The states of the second check, as section 4 of docs/design/release-policy.md has them. */
export interface CheckState {
  state: 'passed' | 'failed' | 'old' | 'no right' | 'none' | 'never seen';
  /** In the words of the server. */
  text: string;
  /** Who can go on from here. */
  mend?: string;
  /** The event whose report can be read, see the question `report`. */
  report?: number;
}
const RUN_AGAIN = 'Run the checker again, or wait until it runs by itself. Then look again.';
/** How the second check stands, or undefined where the release policy asks for none. */
export function checkState(g: Governed): CheckState | undefined {
  const { check } = g;
  if (!check) return undefined;
  const { says, evidence, last } = check;
  const report = evidence ?? last?.event;
  const has = report === undefined ? {} : { report };
  if (says === null) return { state: 'passed', text: last?.event === evidence ? `Checked again by the account ${last.name} with checker ${last.checker.version}, ${last.date}.` : 'The second check has passed.', ...has };
  if (evidence !== null) return { state: 'failed', text: says, mend: 'Mend what the report names, and commit. Then run the checker again.', ...has };
  // The server says which of the two it is in words alone.
  if (last) return says.startsWith('The account that checked') ? { state: 'no right', text: says, mend: 'A project manager gives the right to check to an account that the administrator of the database named.', ...has } : { state: 'old', text: says, mend: RUN_AGAIN, ...has };
  return check.checkers.some((c) => c.seen !== null) ? { state: 'none', text: says, mend: RUN_AGAIN } : { state: 'never seen', text: says, mend: NAME_CHECKER };
}

/** Only the administrator of the database names a checker, and nothing in the workbench does it. */
export const NAME_CHECKER = 'The administrator of the database makes an account for the checker, gives it icd_readers and nothing else, and names it as a checker. Then a project manager gives it the right to check.';
const sql = (s: string) => `${s.includes('\\') ? 'E' : ''}'${s.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`;
/** What the administrator runs to name an account as a checker, or to end that, which also takes its right to check away in each project. */
export const nameCheckerSql = (account: string, named: boolean, reason: string): string => `select icd_governed.name_checker(${sql(account)}, ${named}, ${sql(reason)});`;

const ABOUT_CONTENT = (r: Reason) => !['approvals', 'standing', 'recheck', 'policy'].includes(r.rule);
/** Where the workbench finds something else than the report of the second check, by the keys of the reasons. The report counts. Undefined where both say the same. */
export function reportDiffers(own: Evaluation, report: CheckReport): { workbench: Reason[]; checker: Reason[] } | undefined {
  const [mine, theirs] = [own, report].map((e) => new Map(e.reasons.filter(ABOUT_CONTENT).map((r) => [`${r.effect} ${r.key}`, r])));
  const only = (a: Map<string, Reason>, b: Map<string, Reason>) => [...a].filter(([k]) => !b.has(k)).map(([, r]) => r);
  const found = { workbench: only(mine, theirs), checker: only(theirs, mine) };
  return found.workbench.length || found.checker.length ? found : undefined;
}

/** What is wrong with a reason, which stays for good. */
export function reasonProblem(text: string): string | undefined {
  if (blank(text)) return 'Give a reason. It is recorded with your account.';
  return text.length > LIMITS.reason ? `A reason can have ${said(LIMITS.reason)} characters.` : undefined;
}

export function rolesProblem(roles: string[]): string | undefined {
  if (!roles.length) return 'A governed project asks for at least one approval.';
  if (roles.length > LIMITS.roles) return `A project can ask for ${said(LIMITS.roles)} approvals.`;
  if (roles.some((r) => !r.trim())) return 'Give each approval a name.';
  if (roles.some((r) => !visible(r.trim()))) return 'The name of an approval holds a character that cannot be seen.';
  if (roles.some((r) => r.length > LIMITS.name)) return `The name of an approval can have ${said(LIMITS.name)} characters.`;
  return new Set(roles.map((r) => r.trim().toLowerCase())).size < roles.length ? 'Two approvals have the same name.' : undefined;
}

/** Said beside "People may approve their own work", which is off from the start. */
export const selfApprovalText = (on: boolean): string => (on ? 'People may approve changes they wrote themselves.' : 'Nobody can approve changes they wrote themselves.');
/** What a change of the rules does, to say before it is made. */
export const RULES_END = 'Changing the rules cancels every approval that was given for the design as it is now.';
export const WITHDRAW_ENDS = 'Accepting a warning, or taking that back, cancels every approval that was given for the design as it is now.';

/** Accepted warnings that are not saved, or not as they are now, and what the release makes of them. */
export function unsavedAccepted(p: Project, saved: Project): string | undefined {
  if (p.dispositions === saved.dispositions) return undefined;
  const kept = new Map((saved.dispositions ?? []).map((d) => [d.finding, d]));
  const n = [...sortFindings(checksOf(p), p.dispositions).accepted.map((a) => a.decision), ...acceptedLosses(p)].filter((d) => { const was = kept.get(d.finding); return !was || was.reason !== d.reason || was.evidence !== d.evidence; }).length;
  return n ? `${n} accepted ${n === 1 ? 'warning is' : 'warnings are'} not saved. A release records only what is saved. To have ${n === 1 ? 'it' : 'them'} in it, save first. That cancels the approvals, which then have to be given again.` : undefined;
}

/** Said before a right to approve is taken away: only commits, accepted warnings and rules cancel an approval. */
export const TAKE_AWAY_ENDS = 'Approvals this account gave do not count without the right. They count again if the right is given back before a new commit, a change to the accepted warnings or a change to the rules. To end one for good, take back the approval.';

/** An accepted warning, which the events know by the IDs of LRUs and buses, in the words of Checks. When nothing says those any more, by its name there. */
export function warningText(p: Project, about: string): string {
  const finding = unmarkText(namesOf(p, p), about);
  const known = p.dispositions?.find((d) => d.finding === finding) ?? checksOf(p).findings.find((f) => f.id === finding);
  // What is gone has no name, and stands there with its ID.
  return known ? `"${known.item}: ${known.text}"` : finding.replace(/\{(?:id:)?([^{}]+)\}/g, '$1');
}

/** What became of the release policy, where that is another one since. */
function policyText({ policy, policyBefore }: GovernedEvent): string {
  const plain = (p: ReleasePolicy | undefined) => p && JSON.stringify(canonicalPolicy(p));
  if (plain(policy) === plain(policyBefore)) return '';
  const less = weakened(policyBefore, policy);
  return `${policy ? ` The release policy is now "${policy.preset}".` : ' There is no release policy any more.'}${less.length ? ` Less strict than before: ${list(less)}.` : ''}`;
}
/** Without the number, which goes up also when only the approvals change. */
const canonicalPolicy = ({ preset, rules, files, recheck }: ReleasePolicy) => [preset, Object.entries(rules).sort(([a], [b]) => (a < b ? -1 : 1)), files, recheck && [recheck.version, recheck.sha256]];

/** What was done, as a sentence without who and when. */
export function eventText(e: GovernedEvent, p?: Project): string {
  const about = p && e.about !== undefined ? warningText(p, e.about) : e.about;
  switch (e.action) {
    case 'governed': return `Governed the project, with ${e.manager ?? 'nobody'} as project manager.`;
    case 'settled': return `Noted ${list(e.accounts ?? [])} for edits that nobody was noted for.`;
    case 'confirmed': return `Said whose account an author is: ${list(e.accounts ?? [])}.`;
    case 'protected': return 'Put the protection in place again.';
    case 'commit': return `Committed ${e.revision}.`;
    case 'approve': return `Gave the approval ${e.role} for ${e.revision}.`;
    case 'revoke': return `Took back the approval of event ${e.approval}.`;
    case 'release': return `Released ${e.label} from ${e.revision}.`;
    case 'decide': return e.accepted ? `Accepted the warning ${about}.` : `Took back that the warning ${about} is accepted.`;
    case 'policy': return `Set the rules: ${list(e.required ?? [])} to approve. ${selfApprovalText(!!e.selfApproval)}${policyText(e)}`;
    case 'check': return `Checked ${e.revision} with checker ${e.checker?.version}: ${e.passed ? 'passed' : 'something blocks a release'}.`;
    case 'checker': return e.given ? `Named ${e.to} as a checker.` : `Ended that ${e.to} is a checker.`;
    case 'right': return `${e.given ? 'Gave' : 'Took'} the right ${rightText({ right: e.right!, role: e.role ?? '' })} ${e.given ? 'to' : 'from'} ${e.to}.`;
  }
}

const TRIED: Record<string, string> = { commit: 'commit', approve: 'approve', revoke: 'take back an approval', release: 'release', decide: 'accept a warning, or take that back', policy: 'change the rules', right: 'change a right', check: 'record a second check' };
export const refusalText = (r: Refusal): string => `Tried to ${TRIED[r.tried] ?? r.tried}. ${r.why}`;

/** Said beside a right that no longer holds. */
export const heldText = (r: HeldRight): string | undefined => (r.holds ? undefined : 'This account is gone, or another one has its name now. The right does not count.');
