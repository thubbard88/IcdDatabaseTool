import { fixPaths, openedPaths, pathsWritten } from '../../core/bindings/fixPaths';
import { withWords, type ShownConflict } from '../../core/changes';
import { mergeProjects, missingFrom } from '../../core/commits';
import { conflictId, diff } from '../../core/diff';
import { isSoftware } from '../../core/blocks/words';
import { DOES_NOT_FIT, shownTogether, stillAsked, type Unfit } from '../../core/together';
import { hardwareLost, withWiring } from '../../core/designEdits';
import { EditRefused } from '../../core/instances/refused';
import { releasedChange, releasingChange } from '../../core/instances/edit';
import { LOOK_IN, NOT_DONE, onlyWrittenDown, onTopOf, overServer, UNSURE, withoutUsed, withWrittenDown, type Act } from '../../core/lasting';
import { isEmptyProject } from '../../core/model/empty';
import { othersWorkText, type OthersWork } from '../../core/othersWork';
import type { Project } from '../../core/model/types';
import { markChanges, withMarks } from '../../core/people';
import { withBusTypes } from '../../core/protocols';
import { changedText, holdsAllText, lostHistoryText } from '../../core/storedWords';
import { named, settled } from '../../core/stored/names';
import { ChangedDirectlyError, keptToShow } from '../../core/stored/records';
import { numberProblems, refusal } from '../../core/stored/storable';
import { subscribeRefused } from '../../core/subscribeGuard';

/**
 * The working copy of the open project, and everything that can become of it: edits, Undo, a save and its outcome, and what
 * others store meanwhile. Pure: a state and what happened go in, the next state and what is to be done about it come out.
 * Nothing here knows React or the host; store.tsx keeps the state and carries out the effects, in their order.
 *
 * A save hands over what differs between `saved` and what is to be stored: see handOver.ts. `confirmed` is where the answer
 * is put under the edits made since, with others' work where the save went on top of that.
 */

export type GovernDone = (how: { ok: true } | { ok: false; why: string }) => boolean | void;
export type Settled = { ok: true; project: Project } | { ok: false; why: string };
export interface Settling {
  act: Act;
  /** The project that was on screen when it was asked for. Nothing is committed or released of another. */
  seen: Project;
  change: (p: Project) => Project;
  /** Told once, in the same moment as the new project is shown. `why` is a whole answer: that nothing was done, and the reason. */
  done: (how: Settled) => void;
}

/** A stored version, as it came in. */
export interface Disk { disk: Project; revision: string }

export interface State {
  /** The opening of the data folder this belongs to. */
  session: number;
  /** Stored revision that `saved` is a copy of. */
  base: string;
  saved: Project;
  /**
   * `saved` with the paths that opening wrote into its names, where it wrote any (core/bindings/fixPaths.ts). It is not
   * saved, and it is no edit of anybody: no step of Undo, and what Discard goes back to. Otherwise either would let a name
   * go to another path without a word.
   */
  opened?: Project;
  working: Project;
  past: Project[];
  /** Counts changes to the working copy. */
  version: number;
  /** The save under way, and exactly what it holds. */
  saving?: { version: number; project: Project; settling?: Pick<Settling, 'act' | 'done'> & { from: Project } };
  /** What the server is carrying out. */
  governing?: { id: number; done: GovernDone };
  /** A stored version that arrived during a save, looked at once the save is settled. */
  waiting?: Disk;
  failed?: string;
  /** What does not fit since others' work came in under the edits, and nobody was held up by yet. The next save asks: `askFirst`. */
  unasked?: Unfit[];
  conflict?: Disk;
  /**
   * How it was before conflicts about blocks were answered. One Undo from `result` goes back to it, and with it the questions.
   * Nothing of it holds once another version is stored, as `disk` tells.
   */
  asked?: { result: Project; disk: Project; back: State };
  /** See `Source`. Nothing is saved, committed, released or exported meanwhile. */
  unchecked?: boolean;
}

/** What the words and the rules go by, beside the project: see `Source`. */
export interface About { kind?: string; governed?: unknown; readOnly?: string }

export type Effect =
  /** Something to say in the bar, in the place of what is there. */
  | { do: 'say'; text?: string }
  /** The same in several lines, with a link to `see`, a record on Changes. */
  | { do: 'sayStored'; lines: string[]; see?: string }
  /** What became of the stored version. */
  | { do: 'sayChanged'; text: string }
  /** Something was not made. That stays in front until the next try. */
  | { do: 'sayNotDone'; text: string }
  /** Tells whoever asked for a commit or a release. */
  | { do: 'answer'; done: Settling['done']; how: Settled }
  /** The same for an act of the server. `why` it was not done is said in the bar as well: always, or when there is no place left to show it. */
  | { do: 'answerAct'; done: GovernDone; why?: string; inBar?: 'always' | 'if not shown' }
  /** `stored` is `from` as the save left it. */
  | { do: 'savedAs'; stored: Project; from: Project };

export interface Step {
  state: State;
  effects: Effect[];
  /** A version that is looked at next, once the effects are done. */
  then?: Disk;
}
const step = (state: State, ...effects: (Effect | undefined)[]): Step => ({ state, effects: effects.filter((e) => e !== undefined) });

export const fresh = (p: Project, at: { session: number; base: string }, opened = p): State => ({ ...at, saved: p, ...(opened === p ? {} : { opened }), working: opened, past: [], version: 0 });
/** What there is before the first edit. */
export const startOf = (s: State): Project => s.opened ?? s.saved;
export const isDirty = (s: State): boolean => s.working !== s.saved;
/** The same as the host has to know it: during a save, what was taken back of it is an edit once it is stored. */
export const isUnsaved = (s: State): boolean => isDirty(s) || (!!s.saving && s.working !== (s.saving.settling?.from ?? s.saving.project));
/** The host has not said yet how it went. */
export const isBusy = (s: State): boolean => !!(s.saving || s.governing);

/** The same change to every version held here, once for each, so that what was one object stays one. */
function toEach(s: State, was: Project, now: Project, change: (p: Project) => Project): Pick<State, 'saved' | 'opened' | 'working' | 'past' | 'version'> {
  const seen = new Map<Project, Project>([[was, now]]);
  const over = (p: Project) => { const next = seen.get(p) ?? change(p); seen.set(p, next); return next; };
  return { saved: now, opened: s.opened && over(s.opened), working: over(s.working), past: s.past.map(over), version: s.version + 1 };
}

// What is stored, and what others store.

/** What is said to those who wait for an answer when the project is opened again. */
export const abandoned = (s: State | undefined): Effect[] => [
  ...(s?.saving?.settling ? [{ do: 'answer' as const, done: s.saving.settling.done, how: { ok: false as const, why: 'The project was opened again before the answer came. Look at its history to see whether it was stored.' } }] : []),
  ...(s?.governing ? [{ do: 'answerAct' as const, done: s.governing.done, why: 'The project was opened again before the answer came. Look at its events to see whether this was done.' }] : []),
];

/** A project is opened, in the place of whatever was there. */
export function open(stored: Project, at: { session: number; base: string }, unchecked?: boolean): Step {
  const opened = openedPaths(stored);
  return step({ ...fresh(stored, at, opened), unchecked }, { do: 'say', text: pathsWritten(stored, opened) });
}

/** The stored versions that the page has, by which the host can say another one. */
export const versionsHeld = (s: State): Disk[] => [{ disk: s.saved, revision: s.base }, ...[s.conflict, s.waiting].filter((d) => d !== undefined)];

/** The stored version is another one than before. During a save it waits for the answer. */
export const arrived = (s: State, d: Disk, about: About): Step => (isBusy(s) ? step({ ...s, waiting: d }) : takeIn(s, d, about));

/**
 * The same for one that the page asked to have whole. The page can have it by now, as the answer to a save came before it.
 * Then there is nothing to take in: during a save it would be looked at after the answer, and take the place of what was saved.
 * But what was in conflict is stored no more then, and what was shown before the folder was read is what is stored.
 */
export const sentAgain = (s: State, d: Disk, about: About): Step => (d.revision === s.base && !s.conflict ? step({ ...checked(s), waiting: undefined }) : arrived(s, d, about));

/** Two versions put together. A name without a path is held against the version it was in: the stored one of before, mine, or theirs. */
function together(s: State, disk: Project, merged: Project): Pick<State, 'saved' | 'opened' | 'working' | 'past' | 'conflict' | 'version'> & { same: boolean } {
  const opened = openedPaths(disk, startOf(s));
  const next = fixPaths(named(merged), startOf(s), s.working, disk);
  const same = diff(keptToShow(opened), keptToShow(next)).length === 0;
  return { same, saved: disk, opened: opened === disk ? undefined : opened, working: same ? opened : next, past: same ? [] : [opened], conflict: undefined, version: s.version + 1 };
}

/**
 * A newer stored version under what is here, without losing, or silently overwriting, anything edited here. `how`: nobody
 * needs to know; there was no edit; it holds every edit that was here; they were put together; they clash; they could not be.
 * `overlaps`: a save would have asked about them, or named a record that both edited. `lost`: an edit had no place any more.
 */
type Under = { state: State; said: string[]; overlaps?: boolean; lost?: boolean; how: 'quiet' | 'taken' | 'holds' | 'together' | 'clash' | 'failed' };
function under(as: State, { disk, revision }: Disk, { kind, governed }: About): Under {
  if (governed && !as.conflict && onlyWrittenDown(as.saved, disk)) {
    // Somebody approved or released, which changes nothing that is edited here: no word, and every step of Undo stays.
    return { how: 'quiet', said: [], state: { ...as, unchecked: undefined, base: revision, ...toEach(as, as.saved, disk, (p) => withWrittenDown(disk, as.saved, p)) } };
  }
  const s = as.working === startOf(as) ? as : { ...as, working: withoutUsed(disk, as.working) };
  if (s.working === startOf(s)) {
    // What was on screen knows more of the paths than the last commit, which can have come in together with the change.
    const opened = openedPaths(disk, startOf(s));
    // What was shown before the folder was read was never said to be stored.
    const gone = s.unchecked ? [] : missingFrom(s.saved.history, disk.history);
    const said = [gone.length ? lostHistoryText(kind, gone) : undefined, pathsWritten(disk, opened)].filter((x) => x !== undefined);
    return { how: 'taken', said, state: { ...fresh(disk, { session: s.session, base: revision }, opened), version: s.version + 1 } };
  }
  const settled = { ...s, unchecked: undefined, saving: undefined };
  let merge;
  try {
    merge = shownTogether(s.saved, s.working, disk);
  } catch (e) {
    if (!(e instanceof ChangedDirectlyError)) throw e;
    return { how: 'failed', said: [], state: { ...settled, failed: e.message } };
  }
  const { merged, conflicts, notes, twice, both, lost, asks } = merge;
  if (conflicts.length) return { how: 'clash', said: [], state: { ...settled, conflict: { disk, revision } } };
  // One step back leads to the stored version: older steps would undo the other person's work too.
  const { same, ...next } = together(s, disk, merged);
  return { how: same ? 'holds' : 'together', said: [...notes, ...twice, ...both], overlaps: twice.length + both.length > 0, lost, state: { ...settled, ...next, base: revision, unasked: same ? undefined : withMore(s, asks) } };
}

/** One case is asked about once, also when it comes up again before that. */
const withMore = (s: State, asks: Unfit[]): Unfit[] | undefined => {
  const all = [...new Map([...(s.unasked ?? []), ...asks].map((q) => [q.text, q])).values()];
  return all.length ? all : undefined;
};

/** Takes in what others stored, and says so. `why`: what does not fit then, as the host found it. */
export function takeIn(s: State, now: Disk, about: About, why: string[] = []): Step {
  const { state, said, how, overlaps, lost } = under(s, now, about);
  if (how === 'taken') return step(state, said.length ? { do: 'sayChanged', text: said.join(' ') } : undefined);
  if (how !== 'holds' && how !== 'together') return step(state);
  const more = why.filter((x) => !said.join(' ').includes(x));
  // What had no place any more is gone, though nothing of the edits is left to save.
  const first = how === 'holds' ? (lost ? `${changedText(about.kind)}. Nothing is left of your edits to save.` : holdsAllText(about.kind)) : `${changedText(about.kind)}. Those changes were added to yours${why.length || overlaps ? '' : '; nothing overlapped'}. Undo goes back to the stored version.`;
  return step(state, { do: 'sayChanged', text: [first, ...said, ...more].join(' ') });
}

/** What was shown before the folder was read is what is stored. */
export const checked = (s: State): State => ({ ...s, unchecked: undefined });

/** Unsaved edits of before are put back, on the project they were made on, with what was still to be asked about them. */
export const restored = (s: State, project: Project, unasked?: Unfit[]): State => ({ ...s, unasked, working: fixPaths(named(project), startOf(s)), past: [startOf(s)], version: s.version + 1 });

/** The project had no place and has one now, where it is stored as it was at `version`. */
export function placed(s: State, version: number, stored: Project, revision: string): State {
  // Nothing edited since, or those edits given up: what is stored is what there is.
  const same = s.version === version || s.working === s.saved;
  return { ...s, failed: undefined, base: revision, saved: stored, opened: undefined, ...(same ? { working: stored, past: [] } : { working: withMarks(s.working, stored.lastChanged), past: [stored] }) };
}

export const clashes = (s: State): ShownConflict[] => {
  const { saved, working, conflict } = s;
  return conflict ? mergeProjects(saved, working, conflict.disk).conflicts.map((c) => withWords(saved, c, [working, conflict.disk])) : [];
};

/** Somebody has chosen for every conflict. Undefined as long as one is left out. */
export function resolved(s: State, choices: Record<string, 'local' | 'disk'>): Step | undefined {
  if (!s.conflict) return undefined;
  const { disk, revision } = s.conflict;
  const { merged, conflicts, notes, twice, asks } = shownTogether(s.saved, s.working, disk, choices);
  if (conflicts.some((c) => !choices[conflictId(c)])) return undefined;
  const { same, ...next } = together(s, disk, merged);
  const state: State = { ...s, ...next, base: revision, unasked: same ? undefined : withMore(s, asks) };
  // A project without blocks goes on as it always did.
  if (conflicts.some(isSoftware)) {
    // With the stored version kept there is no step of its own, and Undo must have one. Never our own version of before:
    // where the questions cannot come back, as during a save, it would take out what others stored.
    if (same) state.past = [state.working];
    state.asked = { result: state.working, disk, back: s };
  }
  return step(state, { do: 'say', text: [same ? 'The stored version was kept.' : 'Combined with the stored version. Save to store the result.', ...notes, ...twice].join(' ') });
}

// Edits.

/** The one gate of every edit: IDs for what was made without, and the path of before for a name that the edit would take to another. */
const edited = (p: Project, change: (p: Project) => Project): Project => withBusTypes(p.busTypes, () => {
  const next = change(p);
  return next === p ? settled(p) : fixPaths(settled(withWiring(next)), p);
});

/** Why `next` cannot take the place of the working copy while a release is being stored. */
const whileReleasing = (s: State, next: Project): string | undefined =>
  s.saving?.settling && releasingChange(s.saving.settling.from.records, s.saving.project.records, s.working.records, next.records);

const UNDO_LIMIT = 200;

/** Carries out an edit, or says why not. `typingOn`: in the box of the edit before, whose step of Undo it extends. */
export function edit(s: State, change: (p: Project) => Project, { readOnly }: About, typingOn = false): { state: State } | { refused: string } {
  let working: Project;
  try { working = edited(s.working, change); } catch (e) { if (e instanceof EditRefused) return { refused: e.message }; throw e; }
  if (working === s.working) return { state: s };
  if (readOnly) return { refused: readOnly };
  const settles = s.unchecked && (working.history !== s.working.history || working.baselines !== s.working.baselines);
  // The example comes into an empty project with a committed design of its own. That opens a project, and subscribes nobody.
  const loads = isEmptyProject(s.working) && working.committed !== s.working.committed;
  const why = settles ? 'The folder is still being checked. Commit or release once that is done.' : releasedChange(s.saved.records, s.working.records, working.records) ?? whileReleasing(s, working) ?? hardwareLost(s.working, working) ?? (loads ? undefined : subscribeRefused(s.working, working));
  if (why) return { refused: why };
  // Typing on in the same box extends the current undo step rather than adding one per keystroke.
  const past = typingOn && s.past.length > 0 ? s.past : [...s.past, s.working].slice(-UNDO_LIMIT);
  return { state: { ...s, working, past, version: s.version + 1 } };
}

/** Takes back the last edit. Not while nothing can be edited, as it could not be made again. */
export function undo(s: State, about: About): Step | { refused: string } | undefined {
  if (!s.past.length || about.readOnly) return undefined;
  const { asked } = s;
  if (asked && s.working === asked.result && s.saved === asked.disk && !isBusy(s)) return step({ ...asked.back, version: s.version + 1 }, { do: 'say' });
  const working = s.past[s.past.length - 1];
  const why = whileReleasing(s, working);
  if (why) return { refused: why };
  // With no edit left there is nothing that others' work does not fit.
  const state = { ...s, working, past: s.past.slice(0, -1), version: s.version + 1, ...(working === startOf(s) ? { unasked: undefined } : {}) };
  // With what was in conflict taken back there is nothing left to choose, and the stored version comes in.
  return s.conflict && !clashes(state).length ? takeIn({ ...state, conflict: undefined }, s.conflict, about) : step(state);
}

export function discard(s: State): Step | undefined {
  if (isBusy(s)) return undefined;
  // With a conflict open, giving up the edits means taking what is stored.
  const to = s.conflict ? { project: s.conflict.disk, base: s.conflict.revision, opened: openedPaths(s.conflict.disk, startOf(s)) } : { project: s.saved, base: s.base, opened: startOf(s) };
  return step({ ...fresh(to.project, { session: s.session, base: to.base }, to.opened), version: s.version + 1 }, { do: 'say', text: pathsWritten(to.project, to.opened) });
}

// A save, from being asked for to its outcome.

/** The edits are to be stored. Undefined when that cannot be now. Without `saving` in it there was a value that cannot be stored. */
export function startSave(s: State, { readOnly }: About): State | undefined {
  if (!isDirty(s) || isBusy(s) || s.conflict || s.unchecked || readOnly) return undefined;
  // Checked here as well as in storage: on the way to the host NaN would turn into null.
  const problems = numberProblems(s.working);
  return problems.length ? { ...s, failed: refusal(problems) } : { ...s, saving: { version: s.version, project: s.working }, failed: undefined };
}

/**
 * What a save would have asked if it had met the others' work itself. Here that came in before, so the save is held back
 * once, with the same question. Undefined when there is nothing to ask: what was mended since is not asked about.
 */
export function askFirst(s: State): Step | undefined {
  const open = stillAsked(s.unasked, s.working, s.saved);
  return open.length ? step({ ...s, unasked: undefined }, { do: 'sayNotDone', text: [`Nothing was saved yet, ${DOES_NOT_FIT}`, ...open.map((q) => q.text)].join(' ') }) : undefined;
}
/** The host has asked these, as the edits were to be stored without the page. */
export const asked = (s: State, texts: string[]): State => ({ ...s, unasked: s.unasked?.filter((q) => !texts.includes(q.text)) });

/** A commit or a release is to be stored, with the edits that are there. `offline`: why nothing can be released. */
export function startSettling(s: State, { act, seen, change, done }: Settling, offline: string | undefined, { readOnly }: About): { state: State; made: Project; refused?: undefined } | { refused: string; state?: State } {
  if (readOnly) return { refused: readOnly };
  if (act !== 'commit' && offline) return { refused: offline };
  if (s.unchecked) return { refused: 'The folder is still being checked. Try again once that is done.' };
  if (isBusy(s)) return { refused: 'A save is under way. Try again once it is done.' };
  if (s.conflict) return { refused: 'Settle the conflicts in the bar at the top first.' };
  if (s.working !== seen) return { refused: 'The project changed just now. Look at it as it is, and try again.' };
  const open = askFirst(s);
  if (open) return { state: open.state, refused: ['The two versions do not fit together.', ...stillAsked(s.unasked, s.working, s.saved).map((q) => q.text), `Mend that, or ${act === 'commit' ? 'commit' : 'release'} again to store it as it is.`].join(' ') };
  const made = edited(s.working, change);
  if (made === s.working) return { refused: 'What was chosen cannot go by itself.' };
  const barred = subscribeRefused(s.working, made);
  if (barred) return { refused: barred };
  const problems = numberProblems(made);
  if (problems.length) return { refused: refusal(problems) };
  return { made, state: { ...s, saving: { version: s.version, project: made, settling: { act, done, from: s.working } }, failed: undefined } };
}

/** In a browser there is nothing to store it in: `made` is what is saved from now on, marked with the name when there is one. */
export function storedInPage(s: State, made: Project, user: string | undefined, now: string): State {
  const stored = user ? withMarks(made, markChanges(keptToShow(s.saved), keptToShow(made), user, now).lastChanged) : made;
  return { ...s, saved: stored, opened: undefined, working: stored, past: [], failed: undefined };
}

/** Whether an answer is about the save that is under way. Any other one is late. */
export const isAwaited = (s: State, version: number): boolean => s.saving?.version === version;

/** Whatever has become of the edits, the commit or the release is not there. Said in the bar as well, as the screen that asked may be gone. */
function notMade(s: State, why: string, unsure = false): Effect[] {
  const settling = s.saving?.settling;
  if (!settling) return [];
  const text = unsure ? `${UNSURE[settling.act]} ${why} Look for it in the ${LOOK_IN[settling.act]} before you try again.` : `${NOT_DONE[settling.act]} ${why}`;
  return [{ do: 'sayNotDone', text }, { do: 'answer', done: settling.done, how: { ok: false, why: text } }];
}

/** What the host says of a save that was stored. */
export interface Answer { revision: string; lastChanged?: Project['lastChanged']; stored?: Project; over?: string[]; onTop?: { sent: string; project: Project; notes: string[]; others: OthersWork } }

/**
 * The save is stored. Later edits stay, and stay unsaved. Undo reaches back as far as what was stored. The host marked who
 * changed what: every version held here gets those marks, so that they are never taken for an edit. `stored`: what the server
 * made of it, when that is something else. `over`: revisions by others that it went over. `onTop`: others' edits are in it.
 */
export function confirmed(s: State, answer: Answer, about: About = {}): Step {
  const { revision, lastChanged, stored: made, over, onTop } = answer;
  const { project: sent, settling } = s.saving!;
  const { waiting } = s;
  const next = waiting && waiting.revision !== revision && !over?.includes(waiting.revision) ? { then: waiting } : {};
  if (onTop) return { ...onTopOfOthers(s, sent, { disk: onTop.project, revision }, onTop, about), ...next };
  const from = settling?.from ?? sent;
  const at = s.past.indexOf(from);
  const stored = made ?? withMarks(sent, lastChanged);
  const onServer = (p: Project) => (made ? overServer(stored, from, p) : p);
  const rebased = (p: Project) => (settling ? onTopOf(stored, onServer(p)) : withMarks(onServer(p), lastChanged));
  const later = at >= 0 ? s.past.slice(at + 1).map(rebased) : [];
  const state: State = {
    ...s, saving: undefined, waiting: undefined, failed: undefined, base: revision, saved: stored, opened: undefined,
    ...(s.working === from ? { working: stored, past: [] } : { working: rebased(s.working), past: [stored, ...later] }),
  };
  return {
    ...step(state, settling ? { do: 'answer', done: settling.done, how: { ok: true, project: state.working } } : { do: 'savedAs', stored, from }),
    ...next,
  };
}

/**
 * The save is stored, on top of what others had stored. What was sent is stored first, under the name that the host gave it,
 * and then the others' work comes in like any change from outside. Edits made since are put together with it, or it is asked.
 */
function onTopOfOthers(s: State, sent: Project, now: Disk, { sent: base, others, notes }: NonNullable<Answer['onTop']>, about: About): Step {
  const at = s.past.indexOf(sent);
  const rested: State = { ...s, saving: undefined, waiting: undefined, failed: undefined, base, saved: sent, opened: undefined, past: [sent, ...(at >= 0 ? s.past.slice(at + 1) : [])] };
  const { state, said, how } = under(rested, now, about);
  const since = how === 'clash' ? ['What you edited since is not saved yet, and clashes with that. Settle the conflicts below, and then save again.'] : [];
  return step(state, { do: 'sayStored', lines: [`Saved. ${othersWorkText(others)} They are in your project now.`, ...notes, ...said, ...since], see: others.first });
}

/** The edits up to `version` were stored without a save of the page. Undefined when that is overtaken: a save of the page is under way, or what is stored after it has come in already. */
export function confirmedAlone(s: State, version: number, alone: { base: string; project: Project }, answer: Answer): Step | undefined {
  if (isBusy(s) || s.conflict || s.base !== alone.base || s.version < version) return undefined;
  return confirmed({ ...s, saving: { version, project: s.version === version ? s.working : alone.project } }, answer);
}

/** The save was not stored, or it is not known. The edits are as they were. */
export function failed(s: State, message: string, unsure: boolean | undefined, about: About): Step {
  const { waiting } = s;
  const state: State = { ...s, saving: undefined, waiting: undefined, ...(s.saving?.settling ? {} : { failed: message }) };
  const next = waiting ? takeIn(state, waiting, about) : step(state);
  return step(next.state, ...next.effects, ...notMade(s, message, unsure));
}

/** Others stored something first, and a person has to look. It comes in, and nothing was saved. */
export function overtaken(s: State, now: Disk, about: About, why?: string[]): Step {
  const settling = s.saving?.settling;
  const next = takeIn({ ...s, saving: undefined, waiting: undefined }, now, about, why);
  // What came in is said in the same moment as that nothing was stored, so the question is asked.
  const state = next.state.conflict ? next.state : { ...next.state, unasked: undefined };
  const again = settling?.act === 'commit' ? 'commit again' : 'release again';
  const said: Effect[] = settling ? notMade(s, state.conflict ? `Someone else changed the same values meanwhile. Settle that in the bar at the top, save, and then ${again}.` : `${changedText(about.kind)} meanwhile. Look at what came in, and then ${again}.`)
    : isDirty(state) ? [{ do: 'sayNotDone', text: state.conflict ? 'Nothing was saved. Settle the conflicts below, and then save again.' : why?.length ? `Nothing was saved yet, ${DOES_NOT_FIT}` : 'Nothing was saved yet. Save again to store your edits.' }] : [];
  return step(state, ...next.effects, ...said);
}

/** Nothing is stored there any more. */
export function gone(s: State, revision: string): Step {
  // Without an edit there would be nothing to save.
  const working = isDirty(s) ? s.working : { ...s.working };
  return step({ ...s, working, version: s.version + 1, saving: undefined, waiting: undefined, base: revision, failed: 'The stored data is gone. Your version is still here; Save again to store it anew.' }, ...notMade(s, 'The stored data is gone.'));
}

// Acts of the server of a governed project.

/** Why the server cannot be asked to do something now. */
export const actBlocked = (s: State): string | undefined =>
  (s.unchecked ? 'The project is still being read. Try again once that is done.' : isBusy(s) ? 'A save is under way. Try again once it is done.' : s.conflict ? 'Settle the conflicts in the bar at the top first.' : undefined);

/** The server has answered. `got` is what is stored now, `why` that it did not do it. Undefined for an answer that nobody waits for. */
export function acted(s: State, id: number, got: Disk | undefined, why: string | undefined, about: About): Step | undefined {
  if (s.governing?.id !== id) return undefined;
  const { governing: { done } } = s;
  // What comes with a refusal was read last, so what came in before it is behind.
  const waiting = got && why !== undefined ? undefined : s.waiting;
  const at: State = { ...s, governing: undefined, waiting: undefined };
  // Only the server's part is another one. The edits, and the steps of Undo, stay on top of it.
  let next = got && why === undefined ? step({ ...at, base: got.revision, ...toEach(s, s.saved, got.disk, (p) => overServer(got.disk, s.saved, p)) })
    : got ? takeIn(at, got, about) : step(at);
  if (waiting && waiting.revision !== got?.revision) {
    const after = takeIn(next.state, waiting, about);
    next = step(after.state, ...next.effects, ...after.effects);
  }
  // Also in the bar when something came in with it, as that can take away the form that asked.
  return step(next.state, ...next.effects, { do: 'answerAct', done, why, inBar: got ? 'always' : 'if not shown' });
}

/** The host has gone, and no answer is coming. The working copy does not hold a commit or a release, so what is handed over holds none. */
export function cutOff(s: State): Step {
  const settling = s.saving?.settling;
  const why = settling && `${UNSURE[settling.act]} This tab was cut off before the answer came. What is opened again shows it in the ${LOOK_IN[settling.act]}.`;
  return step(isBusy(s) ? { ...s, saving: undefined, governing: undefined, waiting: undefined } : s,
    s.governing && { do: 'answerAct', done: s.governing.done, why: 'It is not known whether this was done. This tab was cut off before the answer came. Look at the events once the project is open again.' },
    ...(settling ? [{ do: 'say' as const, text: why }, { do: 'answer' as const, done: settling.done, how: { ok: false as const, why: why! } }] : []));
}
