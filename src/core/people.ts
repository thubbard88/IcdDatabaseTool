import { keptToShow } from './stored/records';
import type { StoredProject } from './stored/storedProject';
import type { MessageDefinition } from './instances/types';
import type { LastChange, Project } from './model/types';
import { diff, keyOf, pairsOf, same, valueAt } from './diff';
import { checksum } from './sha256';
import { localMinute } from './day';

/**
 * Who changed what, and when. Every save marks each record it changes with the
 * name of the person saving. One mark for each record, not a log of saves, so
 * that it does not grow with use. The extension host makes the marks, whatever
 * the webview sent. A mark is a recorded name in a file that others can edit,
 * not proof of who someone is.
 */

const MAX_NAME = 100;

/** Collections that are not marked: a commit and a release hold their own name, a message being written is not part of the ICD, and where a block is drawn says nothing about the software. */
export const NOT_MARKED: ReadonlySet<string> = new Set(['history', 'baselines', 'committed', 'commitDraft', 'lastChanged', 'integrationNewer', 'blockPlaces']);

export const cleanName = (name: string): string => name.replace(/[\s\p{Cc}]+/gu, ' ').trim();

/** Why a text cannot be recorded as someone's name. */
export function nameProblem(name: string): string | undefined {
  const text = cleanName(name);
  if (!text) return 'Give a name.';
  if (/\S@\S/.test(text)) return 'Give a name, not an email address.';
  return text.length > MAX_NAME ? `Give a name of at most ${MAX_NAME} characters.` : undefined;
}

const contentOf = (value: unknown): string => checksum(value).slice(0, 12);
/** As it is kept, or for a test as it is read. */
type Marked = StoredProject | Project;
const listsAlike = (from: Marked, like: Marked): Marked =>
  Object.fromEntries(Object.entries(like).map(([k, v]) => [k, (from as unknown as Record<string, unknown>)[k] ?? (Array.isArray(v) ? [] : undefined)])) as unknown as Marked;

/** The records that differ, as paths: ['signals', 'ICD-SIG-0611'], or ['nextRelease'] for a single value. A release policy is one, whatever is in it. */
export function changedRecords(before: Marked, after: Marked): string[][] {
  // A list that is absent holds nothing, so what is added to it is still told record by record.
  const paths = diff(listsAlike(before, { ...before, ...after } as Marked), listsAlike(after, { ...before, ...after } as Marked)).map((c) => c.path.slice(0, c.path[0] === 'releasePolicy' ? 1 : 2)).filter(([k]) => !NOT_MARKED.has(k));
  const all = [...new Map(paths.map((p) => [p.join('/'), p])).values()];
  // An ID is only noted as used when its record goes, and that record has a mark of its own.
  const records = all.filter(([k]) => k !== 'removedIds');
  return records.length ? records : all;
}

/** `after` with the marks of `before`, and a new one on every record that differs. Marks that `after` came with are ignored. */
export function markChanges<P extends Marked>(before: P, after: P, by: string, at: string): P {
  const marks: Record<string, LastChange> = { ...before.lastChanged };
  // One that got its path stands under another key, and the mark of the old one would say that it was removed.
  for (const k of pairsOf(before.mappings ?? [], after.mappings ?? []).keys()) delete marks[`mappings/${k}`];
  for (const path of changedRecords(before, after)) {
    const value = valueAt(after, path);
    // One whose newest revision is released is not written again, so there is no place for a mark.
    if (path[0] === 'definitions' && (value as MessageDefinition | undefined)?.revisions?.at(-1)?.state === 'released') continue;
    marks[path.join('/')] = { by, at, ...(value === undefined ? {} : { content: contentOf(value) }) };
  }
  return withMarks(after, Object.keys(marks).length ? marks : undefined);
}

export function withMarks<P extends Marked>(p: P, lastChanged: Project['lastChanged']): P {
  const { lastChanged: _old, ...rest } = p;
  return (lastChanged ? { ...rest, lastChanged } : rest) as P;
}

export interface Standing {
  /** Differs from what is stored: no save, and so no name, covers it yet. */
  unsaved: boolean;
  /** The mark that describes the stored record. */
  mark?: LastChange;
  /** A mark that no longer describes it: a script, a Git merge or an older version changed the record since, without leaving a name. */
  outdated?: LastChange;
}

/** Who last saved a record, by its path in stored form: a device by its permanent ID. */
export function standingOf(shown: Project, savedAs: Project, path: string[]): Standing {
  const [working, saved] = [keptToShow(shown), keptToShow(savedAs)];
  return standingBy((x) => valueAt(working, x), (x) => valueAt(saved, x), saved.lastChanged)(path);
}

/** The same for many records of one project, each of which is found without going through its whole list. */
export function standingsIn(shown: Project, savedAs: Project): (path: string[]) => Standing {
  const [working, saved] = [keptToShow(shown), keptToShow(savedAs)];
  return standingBy(recordsOf(working), recordsOf(saved), saved.lastChanged);
}

function standingBy(inWorking: (path: string[]) => unknown, inSaved: (path: string[]) => unknown, marks: Project['lastChanged']): (path: string[]) => Standing {
  const whole = new Map<string, string>();
  const wholeOf = (list: string) => {
    if (!whole.has(list)) whole.set(list, contentOf(inSaved([list])));
    return whole.get(list)!;
  };
  return (path) => {
    const now = inSaved(path);
    const unsaved = !same(inWorking(path), now);
    const own = marks?.[path.join('/')];
    if (own && own.content === (now === undefined ? undefined : contentOf(now))) return { unsaved, mark: own };
    // A list without unique keys, or put in another order, is marked as a whole.
    const all = marks?.[path[0]];
    if (all && path.length > 1 && all.content === wholeOf(path[0])) return { unsaved, mark: all };
    return { unsaved, ...(own ? { outdated: own } : {}) };
  };
}

/** valueAt() for many paths. */
function recordsOf(p: StoredProject): (path: string[]) => unknown {
  const lists = new Map<string, Map<string | undefined, unknown>>();
  return ([list, key, ...rest]) => {
    const held: unknown = p[list as keyof StoredProject];
    if (key === undefined || !Array.isArray(held)) return valueAt(p, key === undefined ? [list] : [list, key, ...rest]);
    let known = lists.get(list);
    if (!known) {
      lists.set(list, known = new Map());
      // The first with a key is the one it names.
      for (const x of held) { const k = keyOf(list, x); if (!known.has(k)) known.set(k, x); }
    }
    return valueAt(known.get(key), rest, key);
  };
}

export const NOT_RECORDED = 'Not recorded';
export const moment = localMinute;
const signed = (m: LastChange) => `${m.by || NOT_RECORDED}, ${moment(m.at)}`;

/** "Last saved by A. Engineer, 2026-01-15 09:30" */
/** Of the records that are shown as one: unsaved if any is, with the mark made last. */
export function latest(all: Standing[]): Standing {
  const [mark, outdated] = (['mark', 'outdated'] as const).map((k) => all.flatMap((x) => x[k] ?? []).sort((a, b) => b.at.localeCompare(a.at))[0]);
  return { unsaved: all.some((x) => x.unsaved), ...(mark ? { mark } : outdated ? { outdated } : {}) };
}

export function standingText({ unsaved, mark, outdated }: Standing): string {
  const stored = mark ? `Last saved by ${signed(mark)}`
    : outdated ? `Last saved by: ${NOT_RECORDED}. It was changed outside the workbench after ${signed(outdated)}` : `Last saved by: ${NOT_RECORDED}`;
  return unsaved ? `Your edits are not saved yet. ${stored}` : stored;
}

type Signed = Pick<Project, 'history' | 'baselines' | 'approvalRecords' | 'dispositions'>;
/**
 * Why new records cannot be stored: each commit, release, approval and accepted
 * warning has to say whose it is. Records from before names were kept have no
 * ID, and stay as they are.
 */
export function unnamedProblem(before: Signed, after: Signed): string | undefined {
  const added = <T,>(have: T[] | undefined, now: T[] | undefined, key: (x: T) => string | undefined) => {
    const known = new Set((have ?? []).map(key));
    return (now ?? []).filter((x) => key(x) !== undefined && !known.has(key(x)));
  };
  const bad: [string, string | undefined][] = [
    ...added(before.history, after.history, (r) => r.id).map((r): [string, string | undefined] => [`Commit ${r.rev}`, r.author]),
    ...added(before.baselines, after.baselines, (b) => b.id).map((b): [string, string | undefined] => [`Release ${b.label}`, b.actor]),
    ...added(before.approvalRecords, after.approvalRecords, (a) => `${a.role}|${a.checksum}${a.policy ? `|${a.policy}` : ''}`).map((a): [string, string | undefined] => [`The record of ${a.role}`, a.name]),
    ...added(before.dispositions, after.dispositions, (d) => `${d.finding}|${d.date}`).map((d): [string, string | undefined] => [`The accepted warning on ${d.item}`, d.reviewer]),
  ];
  for (const [what, name] of bad) {
    const problem = nameProblem(name ?? '');
    if (problem) return `${what} has no usable name. ${problem}`;
  }
  return undefined;
}
