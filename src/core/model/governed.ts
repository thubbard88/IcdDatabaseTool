import type { Recheck, ReleasePolicy } from '../releasePolicy';
import type { Evaluation } from './evaluation';
import type { ApprovalRecord, Baseline } from './types';

/**
 * A governed project as the workbench works with it: how it stands for the
 * account that is signed in, what can be asked about it, and what somebody can
 * do in it that the server has to carry out. See docs/design/governed-projects.md.
 */

/** `check` is for an account that does nothing else, and that the administrator of the database named as a checker. */
export type RightName = 'read' | 'edit' | 'review' | 'release' | 'manage' | 'check';
/** `role` is the approval that a right to review is for, and empty for the others. */
export interface Right { right: RightName; role: string }

/** Which approvals a release needs, and whether people may approve their own work. `number` goes up with each change, also of the release policy, which is in the project as in any other. */
export interface Rules { number: number; required: string[]; selfApproval: boolean }

/** `verified`: the server checked the account that gave it, and `event` is its number. Otherwise it is from before the project was governed, holds a recorded name and never counts. */
export interface GivenApproval extends ApprovalRecord { event?: number; verified: boolean; counts: boolean }

/** An account that has the right to check here, and when it last asked the server what there is to do, in UTC. */
export interface CheckerSeen { account: string; seen: string | null }
/** The newest report that was recorded, whatever it is about. */
export interface LastCheck { event: number; name: string; date: string; revision: string; passed: boolean; checker: Recheck }
/** How the second check stands that the release policy asks for: section 4 of docs/design/release-policy.md. */
export interface SecondCheck {
  /** Why it does not let the project be released, in the words of the server. Null once a check that counts has passed. */
  says: string | null;
  /** The event of the check that counts for the project as it is now, passed or not. */
  evidence: number | null;
  checkers: CheckerSeen[];
  last: LastCheck | null;
}

/** How a governed project stands for the account that is signed in. */
export interface Governed {
  account: string;
  rights: Right[];
  rules: Rules;
  /** How many of the newest commits and releases were made since it is governed, and so hold an account and a time of the server. Those before hold recorded names. */
  commits: number;
  releases: number;
  /** What the server recorded of each release since it is governed, by its label: the event of its second check, or null where it had none. */
  released?: Record<string, number | null>;
  /** Newest first. Without those that were taken back, which the events have. */
  approvals: GivenApproval[];
  /** The protection in the database is of form 1, which takes no list of names and no flight software variable of a discrete. */
  oldRules?: true;
  /** The protection in the database is older than form 4, and so takes no release policy and no second check. */
  noPolicy?: true;
  /** Only where the release policy asks for a second check. */
  check?: SecondCheck;
  /** There is a newer form of the protection than the one in the database. */
  updateDue?: true;
}

/** What the server carries out at once. No save and no Undo has to do with it. */
export type GovernedAct =
  | { kind: 'approve'; role: string }
  | { kind: 'revoke'; event: number; reason: string }
  | { kind: 'release'; release: Pick<Baseline, 'label' | 'validation' | 'generator' | 'evaluation'>; next?: string }
  /** Takes back that a warning is accepted. */
  | { kind: 'withdraw'; finding: string; reason: string }
  | { kind: 'right'; account: string; right: RightName; role?: string; give: boolean; reason: string }
  /**
   * `seen` is the number of the rules that were changed, so that nobody writes over a change they did not see. `policy` is the
   * new release policy, and null takes it away. Without it the one that is there stays.
   */
  | { kind: 'rules'; seen: number; required: string[]; selfApproval: boolean; policy?: ReleasePolicy | null; reason: string };

/** The release that the last event is asked for, so that a project that does not hold it gives none. */
export type MarkedRelease = Pick<Baseline, 'label' | 'checksum'>;
/** The last event of the audit history and its sum, as the server held them at the time `read`. */
export interface AuditMark { project: string; number: number; sum: string; read: string; /** What it recorded of the release that was asked for. Not in the manifest as such, and so not known of one that is read back. */ release?: { check: number | null } | null }
/** `missing`: why there is none, in words that can go to others with the files. `detail` can name servers and accounts, and is only shown. */
export type AuditSaid = AuditMark | { missing: string; detail?: string };

/** `before`: only what came before this number, for the next page of a list. */
/** `report`: that of a second check, by the number of its event. */
export type Question = { about: 'protection' } | { about: 'report'; event: number } | { about: 'mark'; release: MarkedRelease } | { about: 'history' } | { about: 'rights' } | { about: 'events'; before?: number } | { about: 'refusals'; before?: number };

/** `holds` is false when the account is not there any more, or is another one of the same name. */
export interface HeldRight extends Right { account: string; holds: boolean }

/** One thing that was recorded. Which of the fields after `action` are there goes by the action. */
export interface GovernedEvent {
  number: number;
  /** In UTC, of the server. */
  at: string;
  account: string;
  action: 'governed' | 'protected' | 'settled' | 'confirmed' | 'commit' | 'approve' | 'revoke' | 'release' | 'decide' | 'policy' | 'right' | 'check' | 'checker';
  reason?: string;
  revision?: string;
  checksum?: string;
  /** The approval that was given. For one that was taken back, `approval` is the number of its event. */
  role?: string;
  approval?: number;
  label?: string;
  /** The warning, and whether it was accepted or that was taken back. */
  about?: string;
  accepted?: boolean;
  to?: string;
  right?: RightName;
  given?: boolean;
  required?: string[];
  selfApproval?: boolean;
  /** The release policy that holds since, and the one before, where there is one. */
  policy?: ReleasePolicy;
  policyBefore?: ReleasePolicy;
  /** Of a second check. `given` of `checker` says whether the account was named as one, or is one no more. */
  passed?: boolean;
  checker?: Recheck;
  manager?: string;
  /** Those whom an administrator named for edits that nobody was noted for, or whose account an author is. */
  accounts?: string[];
}
export interface Refusal { number: number; at: string; account: string; tried: string; why: string }

/** What a checker found, with the counts that a release takes from it. */
export type CheckReport = Evaluation & Pick<Baseline, 'validation'>;

/** What there is to answer each question. */
export interface Answers {
  /** `problems`: why the server refuses approvals and releases at the moment. `altered`: what is not as it was recorded. Both empty when all is well. */
  protection: { problems: string[]; altered: string[] };
  rights: HeldRight[];
  report: CheckReport;
  mark: AuditSaid;
  /** All of it, as the file that the command line tool writes too. */
  history: string;
  /** Newest first. `more`: there are older ones. */
  events: { list: GovernedEvent[]; more: boolean };
  refusals: { list: Refusal[]; more: boolean };
}
export type Answer = { [K in keyof Answers]: { about: K; answer: Answers[K] } }[keyof Answers];
