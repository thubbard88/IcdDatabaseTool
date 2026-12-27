import type { Wire } from '../expected/shown';
import type { ScreenId, Target } from '../places';

/** What the checks say of a project: findings, what they could not judge, and what holds. */

/** One place to go to look at or fix a finding. */
export interface FindingTarget {
  /** Tells several targets of one finding apart: "[Mach] to FCC-A in label 205". */
  label: string;
  /** What the link does: "Locate field". */
  action: 'Locate field' | 'Open frame' | 'Compare rates' | 'Inspect route' | 'Open' | 'Open in Code';
  screen: ScreenId;
  param?: string;
  target?: Target;
  /** The way out, in words. Where there are several places, the list of findings shows this link too. */
  way?: string;
}

export interface Finding {
  /** The rule and the record it is about. Does not change with wording, order or values. */
  id: string;
  rule: string;
  /** What the finding rests on. When this changes, a decision to accept it no longer holds. */
  evidence: string;
  targets: FindingTarget[];
  /** What is sent beside what a receiver expects, field by field. */
  wire?: Wire;
  /** The failing value and what it should be, where the rule compares two values. */
  actual?: string;
  expected?: string;
  item: string;
  /** Info is worth knowing and needs no action. */
  level: 'Error' | 'Warning' | 'Info';
  text: string;
  /** ID of the realization that `item` names. */
  record?: string;
  /** Screen where it is fixed. */
  where: ScreenId;
  /** Devices it concerns. */
  devices: string[];
}

/** Something a rule could not judge, because data is missing or the case is not modelled. Neither a pass nor a failure. */
export interface Unassessed {
  item: string;
  /** ID of the realization that `item` names, or of all of them. */
  record?: string;
  /** The same by ID, where `item` is a name that can change or that two of them share. Keys are made from it. */
  about?: string;
  text: string;
  where: ScreenId;
  /** The record to open there, when it is a single one. */
  param?: string;
  /** What is not judged and why, when the text also holds figures or a list that change without that changing. */
  gap?: string;
  /** Names of the signals, or IDs of the frames, that the text lists or counts. */
  covers?: string[];
  /** How a person can settle it. A release policy counts such an entry with the critical paths without a result, as nothing is locked for good by it. */
  settle?: string;
}

export interface CheckReport {
  findings: Finding[];
  unassessed: Unassessed[];
  /** Names of the rules with nothing to report. */
  passing: string[];
}
