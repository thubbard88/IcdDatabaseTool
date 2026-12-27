import { approvalStates } from '../../core/approvals';
import type { Project } from '../../core/model/types';
import { withoutOrder } from '../../core/provable';
import { FILE_KINDS, PRESETS, RULES, type FileKind, type Level, type PolicyValues, type PresetName, type ReleasePolicy, type Rule } from '../../core/releasePolicy';

import { list } from '../../core/routing';

/** A release policy in plain words, and what another one would change. What a policy does is in core: nothing is judged here. */

const either = (names: string[]) => list(names).replace(' and ', ' or ');

export const PRESET_WORDS: Record<PresetName | 'own', [name: string, what: string]> = {
  development: ['Development', 'For early work. Everything is listed, and the policy blocks nothing more.'],
  integration: ['Integration', 'For work that others build from. Approvals, critical paths without a result, and needs for sources that are unknown block.'],
  controlled: ['Controlled', 'For releases under configuration control. Estimated critical paths and open warnings block too, an estimate also when it is accepted. ' + `On ${either(withoutOrder())} nothing can be entered that ends the estimate, unless the frame is alone on its bus. Such a path needs another connection, or Own rules.`],
  own: ['Own rules', 'Choose each rule.'],
};

export const RULE_WORDS: Record<Rule, string> = {
  approvals: 'An approval that is asked for and not given',
  receivers: 'A sender or receiver that is missing or not reached, and a signal that no frame carries',
  bindings: 'A flight software variable that is missing',
  unassessed: 'A critical path (a signal with an end-to-end limit) without a result, or that does not arrive. Also a need for sources of which it is not known whether it is met',
  estimated: 'A critical path that is within its limit by estimate only',
  open: 'Anything else that is not assessed or is an estimate',
  coverage: 'Something that the last release covered and this one does not',
  retired: 'A whole signal, LRU or bus with a limit, taken out since the last release',
  warnings: 'Every other open warning',
};

export const LEVEL_WORDS: Record<Level, string> = {
  report: 'Listed, does not block',
  settle: 'Blocks until accepted with a reason',
  block: 'Blocks, also when accepted',
};
/** A missing approval cannot be accepted, so it is said without that. */
export const levelWords = (rule: Rule, level: Level): string => (rule === 'approvals' && level === 'block' ? 'Blocks the release' : LEVEL_WORDS[level]);

export const FILE_WORDS: Record<FileKind, string> = {
  pins: 'Pin lists', requirements: 'Generated requirements', latency: 'Latency report', 'c-headers': 'C headers', 'cpp-headers': 'C++ headers', 'c-codecs': 'Wire codecs in C',
  'python-codecs': 'Wire codecs in Python', wireshark: 'Wireshark dissectors', simulink: 'Files for Simulink', simulation: 'Files for simulation',
};
export const fileList = (files: readonly FileKind[]): string => (files.length ? FILE_KINDS.filter((k) => files.includes(k)).map((k) => FILE_WORDS[k]).join(', ') : 'No file is required');

export const RULE_NAMES = Object.keys(RULES) as Rule[];

/** What a project without a policy does, as rules: only the rule on missing approvals can block. */
export const valuesWithout = (p: Pick<Project, 'missingApprovals'>): PolicyValues => ({
  rules: { ...PRESETS.development.rules, approvals: p.missingApprovals === 'block' ? 'block' : 'report' }, files: [],
});

export const sameFiles = (a: readonly FileKind[], b: readonly FileKind[]): boolean => fileList(a) === fileList(b);

/** The rules and the file list that differ, by the words on screen. */
export const changed = (from: PolicyValues, to: PolicyValues): (Rule | 'files')[] => [
  ...RULE_NAMES.filter((r) => from.rules[r] !== to.rules[r]), ...(sameFiles(from.files, to.files) ? [] : ['files' as const]),
];

/** "Integration, version 2". Each change of the policy makes the next version. */
export const policyName = (p: Pick<ReleasePolicy, 'preset'> & { number: number }): string => `${PRESET_WORDS[p.preset][0]}, version ${p.number}`;

/** How many approvals count now, and end with another policy. */
export const approvalsThatEnd = (p: Project): number => approvalStates(p).filter((s) => s.current).length;
