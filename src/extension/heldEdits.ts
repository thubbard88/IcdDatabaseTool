import { onTopOf, overServer } from '../core/lasting';
import type { Project } from '../core/model/types';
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
}

export interface Held {
  /** What the page has on screen. */
  draft?: Draft;
  /** Edits from a workbench that was closed, until they are back on screen. */
  restoring?: Draft;
  /** The same while it is asked what to do with them. */
  leaving?: Draft;
}

/** What storage made of a save. `made`: the server of a governed project, or an approval in between, made something else of it than `given`. */
export interface Confirmed { given: Project; revision: string; project: Project; made: boolean }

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
/** The answer was to go back to them. */
export const goingBack = (h: Held, draft: Draft): Held => ({ ...h, restoring: draft, leaving: undefined });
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

/** Edits made while a save was running, on what it stored. */
export const onStored = (d: Draft, { given, revision, project, made }: Confirmed): Draft => ({ ...d, base: revision, project: made ? overServer(project, given, d.project) : withMarks(d.project, project.lastChanged) });

/** The save of the page is confirmed. Edits made since rest on what it stored. */
export const saved = (h: Held, s: Session, version: number, now: Confirmed): Held =>
  (h.draft?.session !== s ? h : { ...h, draft: h.draft.version <= version ? undefined : onStored(h.draft, now) });

/** Edits that were saved without the page are stored, wherever they are by now: they may have been put back on screen meanwhile. */
export function savedAlone(h: Held, d: Draft): Held {
  const next = cleaned(h, d.session, d.version);
  return pendingOf(next)?.project === d.project ? { ...next, draft: undefined, restoring: undefined } : next;
}

const each = (h: Held, change: (d: Draft) => Draft | undefined): Held => {
  const of = (d: Draft | undefined) => d && change(d);
  return { draft: of(h.draft), restoring: of(h.restoring), leaving: of(h.leaving) };
};

/** A commit or a release is confirmed, with the edits up to `version`. Later ones stay, under what was committed or released. */
export const settledOn = (h: Held, s: Session, version: number, { given, revision, project, made }: Confirmed): Held =>
  each(h, (d) => (d.session !== s ? d : d.version <= version ? undefined : { ...d, base: revision, project: onTopOf(project, made ? overServer(project, given, d.project) : d.project) }));

/** The server did something at once, on what `was` stored at `base`. All edits stay. */
export const overAct = (h: Held, s: Session, base: string, was: Project | undefined, now: { revision: string; project: Project }): Held =>
  each(h, (d) => (was && d.session === s && d.base === base ? { ...d, base: now.revision, project: overServer(now.project, was, d.project) } : d));

/** A project without a place was stored in its first one. The session `s` goes on with what was edited since. */
export const firstPlace = (h: Held, s: Session, version: number, now: { revision: string; project: Project }): Held =>
  ({ ...h, draft: h.draft && h.draft.version > version ? { ...h.draft, session: s, base: now.revision, project: withMarks(h.draft.project, now.project.lastChanged) } : undefined });
