import { identityOf, statesOf } from '../commits';
import type { InstanceDesign } from '../instances/types';
import { same } from '../diff';
import type { ApprovalRecord, Baseline, Disposition, LastChange, Revision } from '../model/types';
import type { Content, StoredProject } from './storedProject';

/**
 * Tells what somebody did from what they edited, for a governed project
 * (docs/design/governed-projects.md). A save hands over a whole project. In a
 * governed one the edits go into the working copy, and each commit, approval,
 * release and decision has to be asked of the server. Pure: no database here.
 */

export type Act =
  | { kind: 'decide'; about: string; decision: Disposition }
  | { kind: 'commit'; record: Revision; design: InstanceDesign }
  | { kind: 'approve'; approval: ApprovalRecord }
  /** What a release holds is taken from what is stored, not from here. `next` is the label suggested for the one after it. */
  | { kind: 'release'; release: Baseline; next: unknown };

/** The parts that hold what was recorded, and the rules. An edit never reaches them. */
export const RECORD_PARTS = ['history', 'committed', 'baselines', 'baseline', 'baselineLabel', 'approvalRecords', 'dispositions', 'approvals', 'missingApprovals', 'oldNames', 'releasePolicy'] as const;
const RECORDS: ReadonlySet<string> = new Set(RECORD_PARTS);

/** Without the parts above: what a save may write by itself. */
export const workingCopy = (content: Content): Content => Object.fromEntries(Object.entries(content).filter(([k]) => !RECORDS.has(k)));

/** The newest release is the released one, whatever the older ones say: their records stay as they were written. */
export const withStates = (baselines: Baseline[]): Baseline[] =>
  baselines.map((b, i) => { const state = i ? 'Superseded' : 'Released'; return b.state === state ? b : { ...b, state }; });

/**
 * How long what is recorded can be, in characters. It stays for good, so a governed project does not take any amount. Far
 * more than people write. The server goes by the same (postgresProtection.ts), and there an old record can be longer.
 */
export const LIMITS = {
  /** The message of a commit. */
  message: 100_000,
  /** Why something was decided, taken back or set. */
  reason: 10_000,
  /** A label, an ID, the name of an approval. */
  name: 200,
  /** Which warning it is. It is in every list of events. */
  finding: 10_000,
  /** What is said about one warning, or about what the checks found, as JSON. */
  record: 1_000_000,
  /** How many approvals can be asked for. */
  roles: 50,
  /** A list of names of a software endpoint, as JSON: some 200,000 names. */
  list: 20_000_000,
  design: 200_000_000,
  /** A commit with its list of changes: this, and so many times the design before and after it. */
  changes: 5_000_000, changesTimes: 6,
  /**
   * How deep a record can be nested. The known fields of a design go 17 deep, and the examples 14. The page and the extension
   * cannot take a project apart any more from about 2,300 on (measured with Node, whose stack is as large as that of the
   * editor), so one deeper record would keep everybody from opening it.
   */
  depth: 64,
} as const;
/** "at most 10,000", for "can have … characters". */
export const said = (n: number) => `at most ${n.toLocaleString('en-US')}`;

/** Characters that people do not see, or cannot tell from a plain space. */
const UNSEEN: [from: number, to: number][] = [[0x1, 0x1f], [0x7f, 0xa0], [0xad, 0xad], [0x34f, 0x34f], [0x61c, 0x61c], [0x115f, 0x1160], [0x1680, 0x1680], [0x17b4, 0x17b5], [0x180b, 0x180f], [0x2000, 0x200f], [0x2028, 0x202f],
  [0x205f, 0x206f], [0x2800, 0x2800], [0x3000, 0x3000], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff0, 0xfffc], [0x1d173, 0x1d17a], [0xe0000, 0xe0fff]];
const ranges = (of: (code: number) => string) => UNSEEN.map(([a, b]) => (a === b ? of(a) : `${of(a)}-${of(b)}`)).join('');
/** The same characters in a regular expression of PostgreSQL, within E''. */
export const UNSEEN_SQL = ranges((c) => (c > 0xffff ? `\\\\U${c.toString(16).padStart(8, '0')}` : `\\\\u${c.toString(16).padStart(4, '0')}`));
const HIDDEN = new RegExp(`[${ranges((c) => `\\u{${c.toString(16)}}`)}]`, 'u');
/** Text that people tell apart by looking at it, as the server asks for in a label and in the name of an approval. */
export const visible = (text: string): boolean => text !== '' && text === text.trim() && !HIDDEN.test(text);
/** Text without a single character that people see. */
export const blank = (text: string): boolean => [...text].every((c) => c === ' ' || HIDDEN.test(c));

/** Whether anything lies deeper in a value than a governed project takes. Looks no further than that. */
export function tooDeep(value: unknown, left: number = LIMITS.depth): boolean {
  if (left <= 0) return true;
  return typeof value === 'object' && value !== null && Object.values(value).some((x) => tooDeep(x, left - 1));
}
/** As the server says it too. */
export const deepText = (what: string) => `${what} is nested deeper than the ${LIMITS.depth} levels that a governed project takes.`;

/** What of an act is longer or deeper than a governed project takes, or cannot be seen, as the server would say it, and how long it is. */
export function tooLong(act: Act, committed: unknown): string | undefined {
  const over = (what: string, text: unknown, most: number) => (typeof text === 'string' && text.length > most ? `${what} can have ${said(most)} characters, and this one has ${text.length.toLocaleString('en-US')}. Shorten it.` : undefined);
  const size = (x: unknown) => JSON.stringify(x)?.length ?? 0;
  switch (act.kind) {
    case 'commit': {
      const { message, id, rev } = act.record;
      const [design, record] = [size(act.design), size(act.record)];
      return over('The message of a commit', message, LIMITS.message) ?? over('The ID of a commit', id, LIMITS.name) ?? over('The label of a commit', rev, LIMITS.name)
        ?? (typeof rev === 'string' && !visible(rev) ? 'The label of a commit cannot hold characters that cannot be seen.' : undefined)
        ?? (tooDeep(act.design) || tooDeep(act.record) ? deepText('Something in the commit') : undefined)
        ?? (design > LIMITS.design ? 'The design is larger than a governed project takes.' : undefined)
        ?? (record > LIMITS.changes + LIMITS.changesTimes * (design + size(committed)) ? 'The commit says far more about its changes than the design holds.' : undefined);
    }
    case 'decide': return over('A reason', act.decision.reason, LIMITS.reason) ?? over('The name of a warning', act.about, LIMITS.finding) ?? (tooDeep(act.decision) ? deepText('What is said about the warning') : undefined) ?? (size(act.decision) > LIMITS.record ? 'What is said about the warning is longer than a governed project takes.' : undefined);
    case 'release': return over('The label of a release', act.release.label, LIMITS.name) ?? over('The label of a release', act.next, LIMITS.name) ?? (tooDeep(act.release.validation) ? deepText('What the checks found') : undefined);
    default: return undefined;
  }
}

export type Told = { acts: Act[]; edit: Content; refused?: undefined } | { refused: string };

/** Thrown within this file only. */
class Refusal extends Error {}
const refuse = (why: string): never => { throw new Refusal(why); };

const listOf = <T,>(content: Content, name: string) => (content[name] ?? []) as T[];

/** Records by what tells them apart, with those of before beside those of now. */
function beside<T>(was: T[], now: T[], key: (x: T) => string): { key: string; was: T[]; now: T[] }[] {
  const out = new Map<string, { key: string; was: T[]; now: T[] }>();
  for (const [side, list] of [['was', was], ['now', now]] as const) {
    for (const x of list) {
      const k = key(x);
      if (!out.has(k)) out.set(k, { key: k, was: [], now: [] });
      out.get(k)![side].push(x);
    }
  }
  return [...out.values()];
}

/** The design that each new commit left, oldest commit first. */
function commitsIn(stored: Content, target: Content): Act[] {
  const [was, now] = [listOf<Revision>(stored, 'history'), listOf<Revision>(target, 'history')];
  const known = new Map(was.map((r) => [identityOf(r), r]));
  const fresh = now.filter((r) => !known.has(identityOf(r)));
  const kept = now.filter((r) => known.has(identityOf(r)));
  if (kept.length !== was.length || kept.some((r) => !same(r, known.get(identityOf(r))))) refuse('A commit that is recorded cannot be changed or removed.');
  if (!fresh.length) return same(stored.committed, target.committed) ? [] : refuse('The committed design changes only with a commit.');
  if (fresh.some((r, i) => r !== now[i])) refuse('A new commit has to come after those that are recorded.');
  if (fresh.length === 1) return [{ kind: 'commit', record: fresh[0], design: target.committed as InstanceDesign }];
  const states = statesOf(target as unknown as StoredProject, fresh);
  if (!states || !same(states[0], stored.committed)) return refuse('The new commits do not say what each of them changed, so they cannot be recorded one by one. Undo all but one, and save after each commit.');
  return [...fresh].reverse().map((record, i): Act => ({ kind: 'commit', record, design: states[i + 1] }));
}

function releasesIn(stored: Content, target: Content): Act[] {
  const all = beside(listOf<Baseline>(stored, 'baselines'), listOf<Baseline>(target, 'baselines'), (b) => b.label);
  const plain = (list: Baseline[]) => list.map(({ state: _state, ...b }) => b);
  const fresh = all.filter((x) => !x.was.length).flatMap((x) => x.now);
  if (all.some((x) => x.was.length && !same(plain(x.was), plain(x.now)))) refuse('A release that is recorded cannot be changed or removed.');
  if (fresh.length > 1) refuse('Only one release can be made in one save.');
  if (!fresh.length && (['baseline', 'baselineLabel'] as const).some((k) => !same(stored[k], target[k]))) refuse('What the working copy is based on changes only with a release.');
  return fresh.map((release): Act => ({ kind: 'release', release, next: target.nextRelease }));
}

function approvalsIn(stored: Content, target: Content): Act[] {
  const all = beside(listOf<ApprovalRecord>(stored, 'approvalRecords'), listOf<ApprovalRecord>(target, 'approvalRecords'), (a) => `${a.role}|${a.checksum}`);
  if (all.some((x) => x.was.length && x.now.length && !same(x.was, x.now)) || all.some((x) => !x.was.length && x.now.length > 1)) refuse('An approval that is recorded cannot be changed. Take it back and give it again.');
  if (all.some((x) => !x.now.length)) refuse('An approval is taken back at once and with a reason, and not by a save.');
  return all.filter((x) => !x.was.length).flatMap((x) => x.now.map((approval): Act => ({ kind: 'approve', approval })));
}

function decisionsIn(stored: Content, target: Content): Act[] {
  const changed = beside(listOf<Disposition>(stored, 'dispositions'), listOf<Disposition>(target, 'dispositions'), (d) => d.finding).filter((x) => !same(x.was, x.now));
  if (changed.some((x) => x.now.length > 1)) refuse('A warning can be accepted only once.');
  if (changed.some((x) => !x.now.length)) refuse('That a warning is accepted is taken back at once and with a reason, and not by a save. Undo the edit that took it back.');
  return changed.map((x): Act => ({ kind: 'decide', about: x.key, decision: x.now[0] }));
}

/** Marks of who changed what, without those that a save makes for the records. The events of the project say that, with the account. */
function marksOfEdits(stored: Content, target: Content, but: ReadonlySet<string>): Content {
  if (!target.lastChanged) return {};
  const had = (stored.lastChanged ?? {}) as Record<string, LastChange>;
  const marks = Object.fromEntries(Object.entries(target.lastChanged as Record<string, LastChange>).flatMap(([k, mark]) => {
    if (!but.has(k.split('/')[0])) return [[k, mark]];
    return Object.hasOwn(had, k) ? [[k, had[k]]] : [];
  }));
  return stored.lastChanged || Object.keys(marks).length ? { lastChanged: marks } : {};
}

/**
 * What was done between what is stored and what is to be saved, in the order
 * in which it can be recorded, and the project with the edits alone. Decisions
 * and commits come first, as they end the approvals there are. Refused when a
 * record that is there was changed, which no part of the workbench does.
 */
export function tell(stored: Content, target: Content): Told {
  try {
    // First, as the rule on missing approvals is written along with it.
    if (!same(stored.releasePolicy, target.releasePolicy)) refuse('What blocks a release is a rule of this governed project, and a save does not change it. Take the edit of the release policy back. Your edits are still in the workbench.');
    if (!same(stored.approvals, target.approvals) || !same(stored.missingApprovals, target.missingApprovals)) refuse('Which approvals are needed, and that a release waits for them, are rules of this governed project. A save does not change them.');
    if (!same(stored.oldNames, target.oldNames)) refuse('The former names of LRUs and buses belong to what is recorded, and a save does not change them.');
    const releases = releasesIn(stored, target);
    const acts = [...decisionsIn(stored, target), ...commitsIn(stored, target), ...approvalsIn(stored, target), ...releases];
    const { lastChanged: _marks, ...rest } = target;
    const records = Object.fromEntries(RECORD_PARTS.flatMap((k) => (stored[k] === undefined ? [] : [[k, stored[k]]])));
    return {
      acts,
      edit: {
        ...workingCopy(rest), ...records,
        // The label suggested next is set together with the release, whose account need not be allowed to edit.
        ...(releases.length ? { nextRelease: stored.nextRelease } : {}),
        ...marksOfEdits(stored, target, releases.length ? new Set([...RECORDS, 'nextRelease']) : RECORDS),
      },
    };
  } catch (e) {
    if (e instanceof Refusal) return { refused: e.message };
    throw e;
  }
}
