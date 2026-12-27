import type { Project } from '../core/model/types';
import type { ToWebview } from '../storage/messages';
import { ConflictError, EMPTY, whyUnsure, type Stored } from '../storage/repository';
import type { Result } from './storing';

/** What became of a save or an act, and what the page is told of it. Pure. */

export type Failure =
  /** Storage holds something else than the edits were made on. `now` is missing when it holds nothing any more. */
  | { how: 'overtaken'; now?: Stored }
  /** It may have been stored all the same. `why` is a sentence. */
  | { how: 'unknown'; why: string; message: string }
  | { how: 'failed'; message: string };

export function failureOf(e: unknown): Failure {
  if (e instanceof ConflictError) return { how: 'overtaken', now: e.stored as Stored | undefined };
  const why = whyUnsure(e);
  const { message } = e as Error;
  return why ? { how: 'unknown', why, message } : { how: 'failed', message };
}

/** Which save an answer is about: the numbers the page gave it. */
export interface Asked { session: number; version: number }

/** `alone`: what was stored without the page having asked, and the revision it was made on. */
export const savedMessage = (to: Asked, { revision, project, made, over }: Result, alone?: { base: string; project: Project }): ToWebview =>
  ({ type: 'saved', ...to, ...(alone ? { alone } : {}), revision, lastChanged: project.lastChanged, ...(made ? { stored: project } : {}), ...(over.length ? { over } : {}) });

/** `act`: a commit or a release, of which it is said when it is not known whether it was stored. Of edits it is not, as they are still there. */
export function refusedMessage(to: Asked, f: Failure, act: boolean): ToWebview {
  if (f.how === 'overtaken') return { type: 'conflict', ...to, revision: f.now?.revision ?? EMPTY, project: f.now?.project };
  if (f.how === 'unknown' && act) return { type: 'saveFailed', ...to, message: f.why, unsure: true };
  return { type: 'saveFailed', ...to, message: f.message };
}
