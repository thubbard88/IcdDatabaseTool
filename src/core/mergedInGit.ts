import { fixPaths } from './bindings/fixPaths';
import { compareDesigns, fieldOf, kindLabel, shownOf, showValue, withWords, type ShownConflict } from './changes';
import { inWords } from './changeWords';
import { historyProblems, identityOf, labelOf } from './commits';
import { conflictId, diff, overlapping, pairsOf, same, valueAt, type Conflict } from './diff';
import { INTEGRATION_KEYS } from './bindings/data';
import type { Baseline, LastChange, Project } from './model/types';
import { sha256 } from './sha256';
import { named } from './stored/names';
import { inOrder } from './stored/order';
import { designOfStored, kept, opened } from './stored/records';
import type { StoredProject } from './stored/storedProject';
import { withStates } from './stored/acts';
import { shownTogether, stillAsked, type Unfit } from './together';

/**
 * Two versions that are both in Git, put together by the rules of a save: `shownTogether`, and nothing beside it. Our
 * version is the one that is checked out, and theirs stands for what is stored.
 *
 * One thing is different. At a save only the other person's commits are stored, so ours can be put on top of them. Here the
 * commits of both are in files that never change, and others may have them. So all of them stay as they were made, next to
 * each other, as Git leaves them, and only the committed design is put together.
 */

export type Choice = 'local' | 'disk';
/** Something to be read and accepted, as there is nothing to choose. The key is made of the words, so it stands for what was read. */
export interface Open { key: string; text: string }
export interface InGit {
  project: Project;
  /** Every question, answered or not, in an order that no answer changes. */
  conflicts: Conflict[];
  /** What does not fit. Empty as long as a question has no answer. */
  unfit: (Open & { ask: Unfit; /** The commits do not explain the design any more. */ history?: true })[];
  notes: string[];
}

export const keyFor = (text: string): string => sha256(text).slice(0, 8);
const open = (ask: Unfit) => ({ key: keyFor(ask.text), text: ask.text, ask });

const COMMITTED = 'committed';
const early = (c: Conflict) => c.path[0] === COMMITTED;
/** A question about the committed design that is asked about the design already. */
function alsoAsked(c: Conflict, all: Conflict[]): Conflict | undefined {
  const at = { path: c.path.slice(1) };
  return early(c) ? all.find((w) => !early(w) && [w, ...(w.also ?? [])].some((x) => overlapping({ path: x.path }, at))) : undefined;
}

const sameRelease = (a: Baseline) => (b: Baseline) => a.label === b.label && a.id === b.id;
/** What a release says of the project beside itself. */
const CURRENT = ['baseline', 'baselineLabel', 'nextRelease'] as const satisfies (keyof StoredProject)[];
/**
 * Where both branches made a release, nobody is to choose which one is the current one: it is the later one. So ours says of it
 * what theirs does, or the other way round. Undefined where at most one of them made one.
 */
function laterRelease(base: Project, ours: Project, theirs: Project): { ours: Project; theirs: Project; ordered: (merged: Project) => Project; note: string } | undefined {
  const [was, own, other] = [base, ours, theirs].map(kept);
  const made = (p: StoredProject) => p.baselines.filter((b) => !was.baselines.some(sameRelease(b)));
  const [a, b] = [made(own)[0], made(other)[0]];
  if (!a || !b || sameRelease(a)(b)) return undefined;
  const oursIsLater = (a.date ?? '') > (b.date ?? '');
  const [last, first] = oursIsLater ? [a, b] : [b, a];
  const [from, to] = oursIsLater ? [own, other] : [other, own];
  const said = opened({ ...to, ...Object.fromEntries(CURRENT.filter((k) => from[k] !== was[k] && to[k] !== was[k]).map((k) => [k, from[k]])) } as StoredProject);
  const ordered = (merged: Project): Project => {
    const p = kept(merged);
    const at = (x: Baseline) => (sameRelease(last)(x) ? '~' : x.date ?? '');
    const late = p.baselines.filter((x) => !was.baselines.some(sameRelease(x))).sort((x, y) => (at(x) < at(y) ? 1 : at(x) > at(y) ? -1 : 0));
    return opened({ ...p, baselines: withStates([...late, ...p.baselines.filter((x) => was.baselines.some(sameRelease(x)))]) });
  };
  return { ours: oursIsLater ? ours : said, theirs: oursIsLater ? said : theirs, ordered, note: `Both branches made a release. ${last.label} is the later one, so it is the current one, and ${first.label} stands below it as superseded.` };
}

export function inGit(base: Project, ours: Project, theirs: Project, choose: Record<string, Choice> = {}): InGit {
  const releases = laterRelease(base, ours, theirs);
  if (!releases) return putTogether(base, ours, theirs, choose);
  const made = putTogether(base, releases.ours, releases.theirs, choose);
  return { ...made, project: releases.ordered(made.project), notes: [...made.notes, releases.note] };
}

function putTogether(base: Project, ours: Project, theirs: Project, choose: Record<string, Choice>): InGit {
  const [was, own, other] = [base, ours, theirs].map(kept);
  const known = new Set(was.history.map(identityOf));
  const made = (p: StoredProject) => p.history.filter((r) => !known.has(identityOf(r)));
  const both = made(own).length > 0 && (made(other).length > 0 || !same(was.committed, other.committed));
  if (!both) {
    const { merged, conflicts, asks, notes, both: edited } = shownTogether(base, ours, theirs, choose);
    // A save would write our commits anew where theirs has something that they lead to. Here they stay, so that is for the way below.
    const has = new Map(kept(merged).history.map((r) => [identityOf(r), r]));
    if (made(own).every((r) => same(has.get(identityOf(r)), r))) return { project: finished(merged, base, ours, theirs), conflicts, unfit: asks.map(open), notes: [...notes, ...edited] };
  }
  const [mine, disk] = [own, other].map((p) => opened({ ...p, history: was.history }));
  const first = shownTogether(base, mine, disk, choose);
  const answers = { ...choose };
  for (const c of first.conflicts) { const w = alsoAsked(c, first.conflicts); if (w && choose[conflictId(w)]) answers[conflictId(c)] = choose[conflictId(w)]; }
  const { merged, conflicts, asks, notes, both: edited } = shownTogether(base, mine, disk, answers);
  const there = new Set(other.history.map(identityOf));
  const history = inOrder([...made(own).filter((r) => !there.has(identityOf(r))), ...other.history]);
  const project = finished(opened({ ...kept(merged), history }), base, ours, theirs);
  const settled = conflicts.every((c) => answers[conflictId(c)]);
  const before = new Set(settled ? [ours, theirs].flatMap((p) => historyProblems(p).map((x) => x.about)) : []);
  const lost = settled ? historyProblems(project).filter((x) => !before.has(x.about)).map((x) => ({ ...open({ text: x.text }), history: true as const })) : [];
  return { project, conflicts: conflicts.filter((c) => !alsoAsked(c, conflicts)), unfit: [...asks.map(open), ...lost], notes: [...notes, ...edited] };
}

/** What the host does with the result at a save: a name keeps the path that it had. The marks say who changed what in the two versions, and not who put them together. */
function finished(merged: Project, base: Project, ours: Project, theirs: Project): Project {
  const p = withPaths(merged, base, ours, theirs);
  const [next, ...sides] = [p, theirs, ours].map(kept);
  const marks: Record<string, LastChange> = {};
  for (const s of sides) {
    const moved = pairsOf(s.mappings, next.mappings);
    for (const [key, m] of Object.entries(s.lastChanged ?? {})) {
      const [kind, id] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)];
      if (kind === 'mappings' && moved.has(id)) continue;
      // There is no place for a mark in a released revision.
      if (kind === 'definitions' && next.definitions.find((d) => d.id === id)?.revisions.at(-1)?.state === 'released') continue;
      if (!marks[key] || m.at > marks[key].at) marks[key] = m;
    }
  }
  const { lastChanged: _theirs, ...rest } = next;
  return opened(Object.keys(marks).length ? { ...rest, lastChanged: marks } : rest);
}

/** What a name's path hangs on. */
const LEADS = ['mappings', 'signalBindings', 'definitions', 'messages', 'realizations', 'subscriptions', 'devices'] as const satisfies (keyof StoredProject)[];
/** One person can give a signal a second path while the other gives it a name that does not say which one it has. It gets the one that it had, as on the page. */
export function withPaths(merged: Project, was: Project, mine: Project, theirs: Project): Project {
  const [before, after] = [kept(was), kept(mine)];
  return LEADS.every((k) => before[k] === after[k]) ? merged : fixPaths(named(merged), named(was), named(mine), named(theirs));
}

export interface Question { id: string; path: string[]; where: string; base: string; mine: string; theirs: string }
const oneLine = (v: unknown) => showValue(v).replace(/\s+/g, ' ');
/** What belongs to the whole project, and has no record to be named by. */
const WHOLE: Record<string, string> = { nextRelease: 'Label of the next release', commitDraft: 'Draft of the commit message', approvals: 'Approvals that a release needs', missingApprovals: 'Release without all approvals', releasePolicy: 'Release policy', approvalRecords: 'Approvals given', dispositions: 'Accepted warnings' };
/** A question in words: what it is about by block, port and signal, and the value of each version. */
export function questionOf(c: Conflict, base: Project, ours: Project, theirs: Project): Question {
  const s: ShownConflict = withWords(base, c, [ours, theirs]);
  const say = inWords([ours, theirs, base].map((p) => designOfStored(kept(p))));
  const value = (of: 'base' | 'local' | 'disk') => {
    const answer = of === 'base' ? undefined : s.answers?.[of];
    if (answer) return answer;
    return s.said.map((x) => say(oneLine(x[of])) || (c[of] === undefined ? 'removed' : 'none')).join('; ');
  };
  const rows = s.said.map((x) => say([WHOLE[x.path[0]] ?? x.path[0], ...x.path.slice(1)].join(' › ')));
  // One name that each gave another reads as two rows, and is one value.
  const one = rows.length > 1 && !c.also && !s.answers && [c.base, c.local, c.disk].every((x) => typeof x !== 'object');
  if (one) { const [b, m, t] = [c.base, c.local, c.disk].map((x) => say(oneLine(x)) || 'none'); return { id: conflictId(c), path: c.path, where: rows[0], base: b, mine: m, theirs: t }; }
  return { id: conflictId(c), path: c.path, where: `${early(c) && rows[0]?.startsWith('Committed') === false ? 'In the committed design: ' : ''}${[...new Set(rows)].join('; ')}`, base: c.base === undefined ? 'none' : value('base'), mine: value('local'), theirs: value('disk') };
}

// ---------------------------------------------------------------------------
// A merge that is done already

export interface Difference { key: string; text: string }
export interface Held {
  /** What the merge has and the rules do not give, or the other way round. */
  differs: Difference[];
  /** The rules ask, and the merge has neither of the two versions. */
  neither: Question[];
  /** The rules ask, and the merge has one of the two. */
  answered: (Question & { has: 'mine' | 'theirs' })[];
  /** What does not fit, and still does not in the merge. */
  unfit: Open[];
}

/** The notes of what was removed, without those of records that are there. A save leaves them out. */
function removedOf(p: StoredProject): StoredProject['removedIds'] {
  const there = new Set(Object.values(designOfStored(p)).flatMap((v) => (Array.isArray(v) ? (v as { id?: string }[]).flatMap((x) => x.id ?? []) : [])));
  return Object.fromEntries(Object.entries(p.removedIds ?? {}).filter(([id]) => !there.has(id)));
}
/** Parts that are no matter of the design, or of which nothing is lost: who changed what, a message being written, where a block is drawn. */
const LEFT_OUT: ReadonlySet<string> = new Set(['lastChanged', 'commitDraft', 'blockPlaces', 'integrationNewer', 'history', COMMITTED]);

/** Holds a merge that is done against what the rules give from the two versions before it. */
export function heldAgainst(base: Project, ours: Project, theirs: Project, done: Project): Held {
  const now = kept(done);
  const answer = (c: Conflict): Choice | undefined => {
    const parts = [c, ...(c.also ?? [])];
    const has = (side: Choice) => parts.every((x) => same(valueAt(now, x.path), x[side]));
    return has('local') ? 'local' : has('disk') ? 'disk' : undefined;
  };
  const { conflicts } = inGit(base, ours, theirs);
  const answers = Object.fromEntries(conflicts.map((c) => [conflictId(c), answer(c)] as const));
  const rules = inGit(base, ours, theirs, Object.fromEntries(Object.entries(answers).map(([id, x]) => [id, x ?? 'local'])));
  const open = conflicts.filter((c) => !answers[conflictId(c)]);
  const asked = (path: string[]) => open.some((c) => [c, ...(c.also ?? [])].some((x) => overlapping({ path: x.path }, { path })));
  const expected = kept(rules.project);
  const differs: Difference[] = [];
  const designs = (a: StoredProject, b: StoredProject, where = '') => {
    for (const item of compareDesigns(designOfStored(a), designOfStored(b))) for (const c of item.changes) {
      if (asked(c.path)) continue;
      const { before, after } = shownOf(c);
      differs.push({ key: [...(where ? [COMMITTED] : []), ...c.path].join('/'), text: `${where}${kindLabel(item.collection)} ${item.name}, ${fieldOf(c)}: the rules give ${oneLine(before) || 'nothing'}, and the merge has ${oneLine(after) || 'nothing'}.` });
    }
  };
  designs(expected, now);
  designs({ ...expected, ...expected.committed } as StoredProject, { ...now, ...now.committed } as StoredProject, 'In the committed design: ');
  const say = inWords([done, ours, theirs, base].map((p) => designOfStored(kept(p))));
  const shown = new Set<string>(Object.keys(designOfStored(expected)).concat(Object.keys(designOfStored(now))));
  for (const k of new Set([...Object.keys(expected), ...Object.keys(now)])) {
    if (LEFT_OUT.has(k) || shown.has(k)) continue;
    const list = (p: StoredProject) => (k === 'removedIds' ? removedOf(p) : (p as unknown as Record<string, unknown>)[k]) ?? ((INTEGRATION_KEYS as readonly string[]).includes(k) ? [] : undefined);
    for (const c of diff(list(expected), list(now), [k])) if (!asked(c.path)) differs.push({ key: c.path.join('/'), text: `${say(c.path.join(' › '))}: the rules give ${say(oneLine(c.before)) || 'nothing'}, and the merge has ${say(oneLine(c.after)) || 'nothing'}.` });
  }
  const have = new Map(now.history.map((r) => [identityOf(r), r]));
  for (const r of expected.history) {
    const there = have.get(identityOf(r));
    if (!there || !same(there, r)) differs.push({ key: `history/${identityOf(r)}`, text: `Commit ${labelOf(expected.history, r)} ${there ? 'is not what it was' : 'is not in the merge'}.` });
  }
  const words = (c: Conflict) => questionOf(c, base, ours, theirs);
  const still = new Set(stillAsked(rules.unfit.map((u) => u.ask), done, theirs));
  // What the commits do not explain is no matter of the design, so it is looked at in the merge itself.
  const unexplained = new Set(historyProblems(done).map((x) => x.text));
  for (const u of rules.unfit) if (u.history && !unexplained.has(u.text)) still.delete(u.ask);
  return {
    differs, neither: open.map(words), unfit: rules.unfit.filter((u) => still.has(u.ask)).map(({ key, text }) => ({ key, text })),
    answered: conflicts.flatMap((c) => { const has = answers[conflictId(c)]; return has ? [{ ...words(c), has: has === 'local' ? 'mine' as const : 'theirs' as const }] : []; }),
  };
}
