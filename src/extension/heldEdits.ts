import { onTopOf, overServer } from '../core/lasting';
import type { Project } from '../core/model/types';
import type { Unfit } from '../core/together';
import { withMarks } from '../core/people';
import type { Session } from './openProject';

/**
 * The unsaved edits as the host knows them, and everything that can become of them. Pure: what is held goes in, what is held
 * after that comes out, and the same object when nothing changed. `UnsavedEdits` is the one place that keeps it.
 */

export interface Draft {
  session: Session;
  version: number;
  base: string;
  project: Project;
  /** What does not fit in them, and nobody was asked about yet. */
  asks?: Unfit[];
}

export interface Held {
  /** What the page has on screen. */
  draft?: Draft;
  /** Edits from a workbench that was closed, until they are back on screen. */
  restoring?: Draft;
  /** The same while it is asked what to do with them. */
  leaving?: Draft;
}

/** What storage made of a save. `made`: the server of a governed project, or an approval in between, made something else of it than `given`. `sent`: others' edits are in it too, and `given` is known under this name in the place of a revision. */
export interface Confirmed { given: Project; revision: string; project: Project; made: boolean; sent?: string }

/** Edits that would be lost, on screen or waiting to be put back. */
export const pendingOf = (h: Held): Draft | undefined => h.draft ?? h.restoring;
/** What is kept on disk, for after a crash. */
export const toKeep = (h: Held): Draft | undefined => pendingOf(h) ?? h.leaving;

/** The page has edits. */
export const drafted = (h: Held, draft: Draft): Held => ({ ...h, draft });
/** The page says that nothing is unsaved, as of its version. */
export const cleaned = (h: Held, s: Session, version: number): Held => (h.draft?.session === s && h.draft.version <= version ? { ...h, draft: undefined } : h);
/** The page wants these stored. Until they are, they are unsaved edits, whatever becomes of the page. */
export const offered = (h: Held, draft: Draft): Held => (!h.draft || h.draft.version <= draft.version ? { ...h, draft } : h);

/** A page has started, and has nothing yet. */
export const pageStarted = (h: Held): Held => ({ ...h, draft: undefined, restoring: pendingOf(h) });
/** The page has gone, and it is asked what to do. One that goes with nothing unsaved takes nothing from the question about the one before. */
export const pageClosed = (h: Held): Held => ({ leaving: pendingOf(h) ?? h.leaving });
/** The page sent these before it heard that its project was left, and earlier ones are still held. */
export const heardLater = (h: Held, d: Draft): Held => {
  const later = (x: Draft | undefined) => (x?.session === d.session && x.version < d.version ? d : x);
  return { draft: later(h.draft), restoring: later(h.restoring), leaving: later(h.leaving) };
};
/** The answer was to go back to them. A save that ended meanwhile can have left none. */
export const goingBack = (h: Held): Held => ({ ...h, restoring: h.leaving, leaving: undefined });
/** The answer is that they are given up, or they are stored. */
export const dealtWith = (h: Held): Held => ({ ...h, leaving: undefined });
/** Another project takes the place of the one that these were of, after they were dealt with. */
export const movedOn = (h: Held): Held => ({ ...h, draft: undefined, restoring: undefined });
/** Edits wait to be put back when their project is shown. */
export const waiting = (h: Held, restoring: Draft): Held => ({ ...h, restoring });
/** Their project is shown. */
export const takenUp = (h: Held): Held => ({ ...h, restoring: undefined });
/** They are on screen. The page tells first that nothing is unsaved in what it loaded, its version 0. That is not about these edits. */
export const putBack = (h: Held, back: Draft, s: Session): Held => ({ ...h, draft: { ...back, session: s, version: 1 } });

/** Edits made while a save was running, on what it stored. With others' edits in that, they rest on what was sent: the page puts them together, and asks where that is needed. */
export const onStored = (d: Draft, { given, revision, project, made, sent }: Confirmed): Draft => (sent !== undefined ? { ...d, base: sent } : { ...d, base: revision, project: made ? overServer(project, given, d.project) : withMarks(d.project, project.lastChanged) });

/** Edits made while a commit or a release was running, under what it stored. */
export const onActed = (d: Draft, { given, revision, project, made }: Confirmed): Draft => ({ ...d, base: revision, project: onTopOf(project, made ? overServer(project, given, d.project) : d.project) });

/** One save that was stored: of the edits up to `version`, made on `base`. `alone`: the page did not ask for it, so it can ask for the same. `over` puts later ones on what it stored. */
export interface Done { /** Told to the page with the answer. */ no?: number; base: string; version: number; revision: string; made: boolean; alone: boolean; over: (d: Draft) => Draft }
export const doneWith = (d: Pick<Draft, 'base' | 'version'>, now: Confirmed, alone: boolean, over = (x: Draft) => onStored(x, now)): Done => ({ base: d.base, version: d.version, revision: now.revision, made: now.made, alone, over });
/**
 * What the page says of its edits before it has heard of the saves that were `done`, the oldest first. It holds what they
 * stored, so nobody is overwritten when it goes on from there.
 */
export const overDone = (d: Draft, done: readonly Done[]): Draft => done.reduce((x, s) => (x.base === s.base && (x.version > s.version || (x.version === s.version && s.alone)) ? s.over(x) : x), d);
/** Those that a page which rests on `base` may not have heard of. A revision can come back, as when somebody goes back to an earlier state, so none is kept for longer, and none up to the number that the page says it has `heard`: a page that rests on the revision from before that save again does so on purpose. */
export function unheard(all: readonly Done[], base: string, heard = 0): readonly Done[] {
  const done = heard ? all.filter((s) => s.no === undefined || s.no > heard) : all;
  return done[done.length - 1]?.revision !== base && done.some((s) => s.base === base) ? done : [];
}
/** The page has nothing in it that these have not stored. */
export const isDone = (d: Draft, done: readonly Done[]): boolean => {
  const at = done.findIndex((s) => s.base === d.base);
  return at >= 0 && done.slice(at).some((s) => d.version <= s.version);
};

const after = (d: Draft | undefined, s: Session, version: number, now: Confirmed): Draft | undefined => (d?.session !== s ? d : d.version <= version ? undefined : onStored(d, now));

/**
 * A save is confirmed. Edits made since rest on what it stored, wherever they are: a page that starts reads the project only
 * once nothing is being stored.
 */
export const saved = (h: Held, s: Session, version: number, now: Confirmed): Held => ({ draft: after(h.draft, s, version, now), restoring: after(h.restoring, s, version, now), leaving: after(h.leaving, s, version, now) });

/** The same for edits that were saved without the page, wherever they are by now: they may have been put back on screen meanwhile. */
export function savedAlone(h: Held, d: Draft, now: Confirmed): Held {
  const next = saved(h, d.session, d.version, now);
  return pendingOf(next)?.project === d.project ? { ...next, draft: undefined, restoring: undefined } : next;
}

/** What is left to save of the edits of a session. */
export const leftOf = (h: Held, s: Session): Draft | undefined => [h.draft, h.restoring, h.leaving].find((d) => d?.session === s);

const each = (h: Held, change: (d: Draft) => Draft | undefined): Held => {
  const of = (d: Draft | undefined) => d && change(d);
  return { draft: of(h.draft), restoring: of(h.restoring), leaving: of(h.leaving) };
};

/** Somebody was asked about them, and nothing was stored. */
export const askedAbout = (h: Held, asked: Draft): Held => each(h, (d) => (d.session === asked.session && d.asks ? { ...d, asks: undefined } : d));

/** A commit or a release is confirmed, with the edits up to `version`. Later ones stay, under what was committed or released. */
export const settledOn = (h: Held, s: Session, version: number, now: Confirmed): Held =>
  each(h, (d) => (d.session !== s ? d : d.version <= version ? undefined : onActed(d, now)));

/** The server did something at once, on what `was` stored at `base`. All edits stay. */
export const overAct = (h: Held, s: Session, base: string, was: Project | undefined, now: { revision: string; project: Project }): Held =>
  each(h, (d) => (was && d.session === s && d.base === base ? { ...d, base: now.revision, project: overServer(now.project, was, d.project) } : d));

/** A project without a place was stored in its first one. The session `s` goes on with what was edited since. */
export const firstPlace = (h: Held, s: Session, version: number, now: { revision: string; project: Project }): Held =>
  ({ ...h, draft: h.draft && h.draft.version > version ? { ...h.draft, session: s, base: now.revision, project: withMarks(h.draft.project, now.project.lastChanged) } : undefined });
