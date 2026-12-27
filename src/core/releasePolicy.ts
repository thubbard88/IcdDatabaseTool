import { checksum } from './sha256';
import { LIMITS, visible } from './stored/limits';

/**
 * What blocks a release: the record of a project, how it is read, and what is
 * judged by. See docs/design/release-policy.md. A project without a policy does
 * what it did before there were policies.
 */

export const LEVELS = ['report', 'settle', 'block'] as const;
export type Level = (typeof LEVELS)[number];

/** The rules, each with the levels it can have. */
export const RULES = {
  approvals: ['report', 'block'],
  receivers: ['report', 'settle', 'block'],
  bindings: ['report', 'settle', 'block'],
  unassessed: ['report', 'block'],
  estimated: ['report', 'block'],
  open: ['report', 'block'],
  coverage: ['report', 'settle'],
  retired: ['report', 'settle'],
  warnings: ['report', 'settle'],
} as const satisfies Record<string, readonly Level[]>;
export type Rule = keyof typeof RULES;
export type Rules = { [R in Rule]: (typeof RULES)[R][number] };

/** The kinds of file that a release can be asked to give, in the order they are stored in. */
export const FILE_KINDS = ['pins', 'requirements', 'latency', 'c-headers', 'cpp-headers', 'c-codecs', 'python-codecs', 'wireshark', 'simulink', 'simulation'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export interface PolicyValues { rules: Rules; files: FileKind[] }

/**
 * The table of presets, here and nowhere else. Once a version with it is published, other values
 * need a new form, and this table stays for reading records of this one.
 */
export const PRESETS = {
  development: {
    rules: { approvals: 'report', receivers: 'report', bindings: 'report', unassessed: 'report', estimated: 'report', open: 'report', coverage: 'report', retired: 'report', warnings: 'report' },
    files: [],
  },
  integration: {
    rules: { approvals: 'block', receivers: 'settle', bindings: 'report', unassessed: 'block', estimated: 'report', open: 'report', coverage: 'settle', retired: 'report', warnings: 'report' },
    files: ['c-headers', 'cpp-headers'],
  },
  controlled: {
    rules: { approvals: 'block', receivers: 'settle', bindings: 'settle', unassessed: 'block', estimated: 'block', open: 'report', coverage: 'settle', retired: 'settle', warnings: 'settle' },
    files: ['pins', 'requirements', 'latency', 'c-headers', 'cpp-headers'],
  },
} satisfies Record<string, PolicyValues>;
export type PresetName = keyof typeof PRESETS;

/** The checker whose word a governed release asks for. */
export interface Recheck { version: string; sha256: string }

export const POLICY_FORM = 1;

/** The record of a project. Every field is always written. */
export interface ReleasePolicy extends PolicyValues {
  form: typeof POLICY_FORM;
  /** Goes up with each change. */
  number: number;
  /** Only a name: `own` once a value differs. */
  preset: PresetName | 'own';
  recheck: Recheck | null;
}

/** What is judged by, and what the checksum is of. Without the number, so that the same rules have the same checksum. */
export interface EffectivePolicy extends Omit<ReleasePolicy, 'number'> {
  /** The names of the approvals that are asked for. */
  approvals: string[];
  /** `null` in an ordinary project. */
  selfApproval: boolean | null;
}

const RULE_NAMES = Object.keys(RULES) as Rule[];
const PRESET_NAMES = Object.keys(PRESETS) as PresetName[];
const inOrder = (files: readonly FileKind[]): FileKind[] => FILE_KINDS.filter((k) => files.includes(k));

/** What differs between two sets of values: names of rules, and `files`. */
const differences = (a: PolicyValues, b: PolicyValues): string[] => [
  ...RULE_NAMES.filter((r) => a.rules[r] !== b.rules[r]),
  ...(inOrder(a.files).join() === inOrder(b.files).join() ? [] : ['files']),
];

/** The preset that has exactly these values, or `own`. */
export const presetOf = (values: PolicyValues): ReleasePolicy['preset'] =>
  PRESET_NAMES.find((n) => !differences(values, PRESETS[n]).length) ?? 'own';

/** A new record with the values of a preset. A copy: a later table changes no project. */
export const presetPolicy = (preset: PresetName, number: number): ReleasePolicy => ({
  form: POLICY_FORM, number, preset, rules: { ...PRESETS[preset].rules }, files: [...PRESETS[preset].files], recheck: null,
});

/** Why a policy cannot be read. Thrown and caught inside `readReleasePolicy`. */
class Refusal extends Error {}
const refuse = (text: string): never => { throw new Refusal(text); };
const quoted = (v: unknown) => JSON.stringify(v);
const unknown = (what: string) => refuse(`The release policy has ${what}, which this version does not know.`);
const mustBe = (field: string, what: string) => refuse(`"${field}" in the release policy must be ${what}.`);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The record has these keys, no other, and all of them. */
function fields(v: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  for (const k of Object.keys(v)) if (!keys.includes(k)) unknown(quoted(k));
  for (const k of keys) if (!Object.hasOwn(v, k)) refuse(`The release policy lacks "${k}".`);
  return v;
}

function readRules(v: unknown): Rules {
  if (!isRecord(v)) return mustBe('rules', 'a record');
  const rules = fields(v, RULE_NAMES);
  return Object.fromEntries(RULE_NAMES.map((r) => {
    const level = rules[r];
    const can: readonly unknown[] = RULES[r];
    if (!(LEVELS as readonly unknown[]).includes(level)) unknown(`${quoted(level)} for "${r}"`);
    if (!can.includes(level)) refuse(`The release policy has ${quoted(level)} for "${r}". It can only be ${can.map(quoted).join(' or ')}.`);
    return [r, level];
  })) as Rules;
}

function readFiles(v: unknown): FileKind[] {
  if (!Array.isArray(v)) return mustBe('files', 'a list');
  for (const k of v) if (!(FILE_KINDS as readonly unknown[]).includes(k)) unknown(`${quoted(k)} for "files"`);
  return inOrder(v as FileKind[]);
}

function readRecheck(v: unknown): Recheck | null {
  if (v === null) return null;
  if (!isRecord(v)) return mustBe('recheck', 'null or a record');
  const { version, sha256 } = fields(v, ['version', 'sha256']);
  if (typeof version !== 'string' || version.length > LIMITS.name || !visible(version)) return mustBe('version', 'the version of the checker');
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) return mustBe('sha256', 'a SHA-256 in lower-case hex');
  return { version, sha256 };
}

function read(value: unknown): ReleasePolicy {
  if (!isRecord(value)) return refuse('The release policy is not a record.');
  // The form first: a newer one may well have keys of its own.
  if (Object.hasOwn(value, 'form') && value.form !== POLICY_FORM) unknown(`form ${quoted(value.form)}`);
  const v = fields(value, ['form', 'number', 'preset', 'rules', 'files', 'recheck']);
  const { number, preset } = v;
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) return mustBe('number', 'a whole number of 1 or more');
  if (preset !== 'own' && !(PRESET_NAMES as unknown[]).includes(preset)) unknown(`${quoted(preset)} for "preset"`);
  const policy: ReleasePolicy = {
    form: POLICY_FORM, number, preset: preset as ReleasePolicy['preset'], rules: readRules(v.rules), files: readFiles(v.files), recheck: readRecheck(v.recheck),
  };
  if (policy.preset !== 'own') {
    const other = differences(policy, PRESETS[policy.preset]);
    if (other.length) refuse(`The release policy names the preset "${policy.preset}" but has other values in ${other.map(quoted).join(', ')}.`);
  }
  return policy;
}

/** A parsed record, or why it cannot be read. Anything unknown is refused by name, at every level. */
export function readReleasePolicy(value: unknown): { policy: ReleasePolicy; error?: never } | { policy?: never; error: string } {
  try {
    return { policy: read(value) };
  } catch (e) {
    if (e instanceof Refusal) return { error: e.message };
    throw e;
  }
}

/** The policy of a project, or why it cannot be read. `undefined` in a project without one. */
export const policyIn = (project: { releasePolicy?: unknown }): ReturnType<typeof readReleasePolicy> | undefined =>
  (project.releasePolicy === undefined ? undefined : readReleasePolicy(project.releasePolicy));

/**
 * The project with the rule on missing approvals as its policy has it, for all that goes by that rule alone. The very same
 * project where that is so already, where there is no policy, and where it cannot be read.
 */
export function alongPolicy<P extends { releasePolicy?: unknown; missingApprovals?: 'warn' | 'block' }>(project: P): P {
  const policy = policyIn(project)?.policy;
  const missingApprovals = policy?.rules.approvals === 'block' ? 'block' : 'warn';
  return !policy || project.missingApprovals === missingApprovals ? project : { ...project, missingApprovals };
}

/**
 * Rule by rule the stricter level, and the files of both. The rest stays as in
 * the first, so a second policy from outside can only add to it.
 */
export function stricter<T extends PolicyValues & Pick<ReleasePolicy, 'preset'>>(first: T, second: PolicyValues): T {
  const rules = Object.fromEntries(RULE_NAMES.map((r) =>
    [r, LEVELS.indexOf(second.rules[r]) > LEVELS.indexOf(first.rules[r]) ? second.rules[r] : first.rules[r]])) as Rules;
  const both = { rules, files: inOrder([...first.files, ...second.files]) };
  return { ...first, ...both, preset: differences(both, first).length ? presetOf(both) : first.preset };
}

/** What a project says beside its policy. */
export interface Asked {
  approvals: string[];
  missingApprovals?: 'warn' | 'block';
  /** Only of a governed project. */
  selfApproval?: boolean;
}

/**
 * What a candidate is judged by. `given` is a policy from outside, as `--policy`.
 * `undefined` when there is neither: then all is as without policies.
 */
export function effectivePolicy(policy: ReleasePolicy | undefined, asked: Asked, given?: ReleasePolicy): EffectivePolicy | undefined {
  const base = policy ?? given;
  if (!base) return undefined;
  const { form, preset, rules, files, recheck } = base;
  let effective: EffectivePolicy = {
    form, preset, rules: { ...rules }, files: inOrder(files), recheck: policy ? recheck : null,
    approvals: [...asked.approvals], selfApproval: asked.selfApproval ?? null,
  };
  if (policy && given) effective = stricter(effective, given);
  // Without a policy of its own, the project may block on a missing approval already. A given one does not undo that.
  if (!policy && asked.missingApprovals === 'block') effective = stricter(effective, { rules: { ...PRESETS.development.rules, approvals: 'block' }, files: [] });
  return effective;
}

/** The same on the server, as `icd_governed.checksum`. */
export const policyChecksum = (policy: EffectivePolicy): string => checksum(policy);

/** The policy with its number, which is not in the effective one: the checksum is of the rules alone. */
export interface Numbered { number: number; effective: EffectivePolicy }
/** What the releases of a project are judged by. With `error` its policy cannot be read, and nothing can be released. */
export type Ruling = Numbered | { error: string };

type Ruled = Asked & { releasePolicy?: unknown };

export const hasPolicy = (p: Ruled): boolean => p.releasePolicy !== undefined;

/** `given` is a policy from outside, as `--policy`. `undefined` when there is neither. */
export function rulingOf(p: Ruled, given?: ReleasePolicy): Ruling | undefined {
  const own = policyIn(p);
  if (own?.error !== undefined) return { error: own.error };
  const effective = effectivePolicy(own?.policy, p, given);
  return effective && { number: (own?.policy ?? given)!.number, effective };
}

/**
 * The checksum of the effective policy of a project, which an approval is bound to and a release names. `undefined` without a
 * policy. One that cannot be read has a checksum of its own, so that whoever mends it ends the approvals, as with any change.
 */
export function rulingSum(p: Ruled): string | undefined {
  const ruling = rulingOf(p);
  if (!ruling) return undefined;
  return 'error' in ruling ? checksum({ unreadable: p.releasePolicy, approvals: p.approvals }) : policyChecksum(ruling.effective);
}

/**
 * Gives a project a policy: a preset, or values of one's own, which get the name of a preset where they are those of one. The
 * number goes up by one, and the very same project comes back where nothing would change. One that cannot be read is
 * replaced, as nobody could mend it in a database otherwise. Every approval given before ends with it.
 */
export function setReleasePolicy<P extends Ruled>(p: P, choice: PresetName | PolicyValues): P {
  const values = typeof choice === 'string' ? PRESETS[choice] : choice;
  const had = policyIn(p)?.policy;
  const preset = presetOf(values);
  if (had && had.preset === preset && !differences(had, values).length) return p;
  const was = had?.number ?? (isRecord(p.releasePolicy) ? p.releasePolicy.number : 0);
  const number = (typeof was === 'number' && Number.isSafeInteger(was) && was > 0 ? was : 0) + 1;
  const releasePolicy: ReleasePolicy = { form: POLICY_FORM, number, preset, rules: { ...values.rules }, files: inOrder(values.files), recheck: had?.recheck ?? null };
  return alongPolicy({ ...p, releasePolicy });
}
