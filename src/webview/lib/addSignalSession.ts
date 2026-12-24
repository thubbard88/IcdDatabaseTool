import { useSyncExternalStore } from 'react';
import type { Project } from '../model/types';
import { messageIdOf, signalIdOf } from './addSignal';
import { withProposals, type Draft } from './addSignalFrames';
import { confirm, newDraft, rebase, type Confirmed, type StepId } from './addSignalReview';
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
