import { useSyncExternalStore } from 'react';
import { emptyProject } from '../model/empty';
import type { Project } from '../model/types';
import { emptySignal, messageIdOf, signalIdOf } from './addSignal';
import { withProposals, type Draft } from './addSignalFrames';
import { confirm, newDraft, rebase, reviewOf, STEPS, stepStates, type Confirmed, type StepId } from './addSignalReview';
import type { SetupTarget } from './addSignalRoutes';
import { navigate } from './router';
import type { View } from './signalCatalogue';

/**
 * The one draft being worked on. It is held outside the project and outside
 * any screen, so following a finding elsewhere and coming back keeps it, and
 * nothing in it can become an Undo step or an unsaved change.
 */

/** Address of the workflow, below Signals. No signal ID looks like it. */
export const ADD_SIGNAL = 'add-signal';

export interface Place {
  opening: object;
  folder?: string;
}

export interface Origin {
  screen: 'signals' | 'messages';
  param?: string;
}

export interface Session extends Place {
  draft: Draft;
  /** The draft as it was opened, to tell whether anything would be lost. */
  initial: Draft;
  /** The working copy that everything in the draft was checked against. */
  base: Project;
  step: StepId;
  confirmed: Confirmed;
  origin: Origin;
  /** Search and sorting of the catalogue, put back on return. */
  view?: View;
  /** The setup form that is open. */
  setup?: SetupTarget;
  /** Review.evidence as it stood when the open errors were accepted. */
  accepted?: string;
  /** Set once applied: the project it made. Undo makes the draft current again. */
  applied?: { project: Project; signal: string };
  /** What a recheck against a changed project had to alter. */
  notes: string[];
  /** Asked for while another draft was open. */
  asked?: { origin: Origin; messageId?: string };
}

let current: Session | undefined;
const listeners = new Set<() => void>();
const set = (next: Session | undefined) => { current = next; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => void listeners.delete(l); };

export const currentDraft = () => current;
export const useDraft = () => useSyncExternalStore(subscribe, currentDraft);

export const isModified = (s: Session) => JSON.stringify(s.draft) !== JSON.stringify(s.initial);
/** Applied, and not undone since: neither by Undo, nor by giving up every unsaved edit. */
export const isApplied = (s: Session, live: Project) => !!s.applied && live !== s.base && messageOf(live, s) !== undefined;
const messageOf = (p: Project, s: Session) => p.messages.find((m) => m.id === messageIdOf(s.draft) && m.signalIds.includes(signalIdOf(s.draft)));
export const isStale = (s: Session, live: Project, at: Place) => !isApplied(s, live) && (s.base !== live || s.opening !== at.opening);
/** Another data folder is open. Without a name there is no telling, so an unnamed one never counts as the same. */
export const isElsewhere = (s: Session, at: Place) => s.opening !== at.opening && (!s.folder || s.folder !== at.folder);

export function openDraft(p: Project, at: Place, origin: Origin, more: { messageId?: string; view?: View } = {}): void {
  const draft = newDraft(p, more.messageId);
  set({ opening: at.opening, folder: at.folder, draft, initial: draft, base: p, step: 1, confirmed: {}, origin, view: more.view, notes: [] });
}

/** The project that the draft was started in, which had no folder, has one now. */
export const placeDraft = (at: Place) => { if (current && current.opening === at.opening && !current.folder) set({ ...current, folder: at.folder }); };

/** From a button that starts the workflow. A draft with something in it is never replaced unasked. */
export function beginDraft(p: Project, at: Place, origin: Origin, more: { messageId?: string; view?: View } = {}): void {
  if (current && !isApplied(current, p) && isModified(current)) set({ ...current, asked: { origin, messageId: more.messageId } });
  else openDraft(p, at, origin, more);
  navigate('signals', ADD_SIGNAL);
}

export const patchSession = (part: Partial<Session>) => { if (current) set({ ...current, ...part }); };
export const editDraft = (change: (d: Draft) => Draft) => { if (current) set({ ...current, draft: change(current.draft) }); };

export const endDraft = () => set(undefined);

/** Marks a step as finished and opens another. Entering step 4 fills in a proposal for each bus that has none. */
export function finishStep(step: StepId, next: StepId): void {
  if (!current) return;
  const confirmed = confirm(current.base, current.draft, step, current.confirmed);
  set({ ...current, confirmed, step: next, setup: undefined, draft: next === 4 ? withProposals(current.base, current.draft) : current.draft });
}

export function goToStep(step: StepId): void {
  if (current) set({ ...current, step, setup: undefined, draft: step === 4 ? withProposals(current.base, current.draft) : current.draft });
}

/** Checks the draft against the project as it is now. Never against another folder. */
export function recheckDraft(live: Project, at: Place): void {
  if (!current || isElsewhere(current, at)) return;
  const { draft, notes } = rebase(live, current.draft);
  set({ ...current, draft, notes, base: live, opening: at.opening, accepted: undefined, applied: undefined });
}

export const markApplied = (project: Project) => { if (current) set({ ...current, applied: { project, signal: signalIdOf(current.draft) } }); };

// ---------------------------------------------------------------------------
// Kept while the workbench is closed

type Kept = Pick<Session, 'folder' | 'draft' | 'initial' | 'step' | 'confirmed' | 'origin' | 'view'>;

/** What has to be kept of a draft so that closing the workbench does not lose it. Undefined when there is nothing to lose. */
export function keptText(s: Session | undefined, live: Project): string | undefined {
  if (!s || !isModified(s) || isApplied(s, live)) return undefined;
  const { folder, draft, initial, step, confirmed, origin, view } = s;
  const kept: Kept = { folder, draft, initial, step, confirmed, origin, view };
  return JSON.stringify(kept);
}

/**
 * Opens a kept draft again. Nothing it was checked against is kept with it: it is checked against the project as it is
 * now, or, when it was started in another folder, held back until that one is open. False when it cannot be read, for
 * example because another version of the workbench wrote it.
 */
export function restoreDraft(text: string, live: Project, at: Place): boolean {
  // Something was started since. It is never replaced unasked.
  if (current && isModified(current)) return true;
  try {
    const kept = JSON.parse(text) as Kept;
    // A field that came after the draft was kept is blank.
    for (const d of [kept.draft, kept.initial]) d.signal = { ...emptySignal(), ...d.signal };
    const here = kept.folder === at.folder;
    const base = here ? live : emptyProject();
    const { draft, notes } = here ? rebase(live, kept.draft) : { draft: kept.draft, notes: [] };
    const next: Session = {
      ...(here ? at : { opening: {}, folder: kept.folder }), draft, initial: kept.initial, base, step: kept.step, confirmed: kept.confirmed, origin: kept.origin, view: kept.view,
      notes: ['This draft was kept while the workbench was closed.', ...notes],
    };
    // Goes through every step, so that a draft the screens could not show fails here instead.
    reviewOf(base, draft);
    stepStates(base, draft, next.confirmed);
    if (!isModified(next) || !next.origin.screen || !STEPS.some((x) => x.id === next.step)) return false;
    set(next);
    return true;
  } catch {
    return false;
  }
}
