import type { Frame, Project, Realization } from '../model/types';
import { frameName } from '../frames';
import { devicesWith } from '../lookup';
import { busByName, list, signalById } from '../routing';
import { realizationText } from '../sources';
import type { Analysis } from './analysis';
import type { Finding, FindingTarget, Unassessed } from './types';

/** What a rule says of a project. */
export interface Result {
  findings?: Finding[];
  /** What it cannot judge, and what is missing for that. */
  unassessed?: Unassessed[];
  /**
   * Whether what `says` claims is known to hold. Without it, it holds when nothing is found. False where a figure is missing or there
   * was nothing to judge: that is no pass.
   */
  holds?: boolean;
  /** In place of `says`, for a rule that is several in one, as for analog links. */
  passing?: string[];
}

/** One rule of the checks. docs/design/checks.md says how to add one. `K` is what it reads of the analysis, beside the project. */
export interface Rule<K extends keyof Analysis = keyof Analysis> {
  /** Its name for good. */
  id: string;
  /** The kinds of its findings, Finding.rule, where these are not just its `id`. Accepted warnings are kept by them, so they never change either. */
  gives?: readonly string[];
  /** What is said when it holds: "No pin is used twice". A rule that can pass without a word has none. */
  says?: string;
  /** The parts of the analysis that it reads. It is given no others. */
  needs?: readonly K[];
  /** Whether the project has anything that it is about. Where not, it says nothing at all, and does not pass either. */
  applies?(a: Pick<Analysis, 'p'>): boolean;
  check(a: Pick<Analysis, 'p' | K>): Result;
}

/** Lets the compiler hold a rule to what it says that it needs. */
export const rule = <K extends keyof Analysis = never>(r: Rule<K>): Rule<K> => r;

type Loose = Omit<Finding, 'id' | 'rule' | 'evidence' | 'targets'> & { evidence?: string; targets?: FindingTarget[] };
/** Completes a finding. `about` is the ID of the record, or several joined, and must be unique within the kind. */
export function finding(kind: string, about: string, f: Loose): Finding {
  return { ...f, id: `${kind}:${about}`, rule: kind, evidence: f.evidence ?? [f.text, f.actual, f.expected].filter(Boolean).join(' | '), targets: f.targets ?? [{ label: f.item, action: 'Open', screen: f.where }] };
}

/** The place of a frame, or of a field in it. */
export const toFrame = (p: Project, r: Realization, f: Frame, field?: string, signal?: string): FindingTarget => ({
  label: [signal && signalById(p, signal)?.name, frameName(busByName(p, r.bus), f) || realizationText(p, r)].filter(Boolean).join(' in '),
  action: field ? 'Locate field' : 'Open frame', screen: 'messages', param: r.messageId,
  target: { realization: r.id, frame: f.id, ...(field ? { field } : {}), ...(signal ? { signal } : {}) },
});

/** Who gets it by this path, as a sentence, where the text does not name them already. The evidence of a finding does not hold it, so that a decision to accept stays. */
export const readBy = (p: Project, r: Realization): string => {
  const readers = devicesWith(p, r.messageId, 'S').filter((d) => d.ports.some((x) => x.bus === r.bus)).map((d) => d.id);
  return readers.length ? ` ${list(readers)} ${readers.length === 1 ? 'receives' : 'receive'} it.` : '';
};
