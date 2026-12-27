import { changeSetOf, setToText } from '../core/changeSet';
import type { Project } from '../core/model/types';
import type { OthersWork } from '../core/othersWork';
import { toSend } from '../core/stored/records';
import type { OnTop, ToWebview } from '../storage/messages';
import { ConflictError, EMPTY, whyUnsure, type Stored } from '../storage/repository';

/** What became of a save or an act, and what the page is told of it. Pure. */

/** What is stored after a save. `made`: something else than was handed in. `over`: revisions by others that it went on from. `onTop`: their edits are in it as well, and what is to be said of that. */
export interface Result { revision: string; project: Project; made: boolean; over: string[]; onTop?: { notes: string[]; others: OthersWork } }

/** Others stored something meanwhile, and a person has to look before the edits go on top of it. `now` is what is stored. `why`: what does not fit though there is nothing to choose. */
export class Asks extends Error {
  constructor(readonly now: Stored, readonly why: string[]) {
    super(`Someone else stored changes meanwhile, and the two versions do not go together by themselves. ${why.length ? why.join(' ') : 'Both changed the same values.'}`);
  }
}

export type Failure =
  /** Storage holds something else than the edits were made on. `now` is missing when it holds nothing any more. `why`: what does not fit though there is nothing to choose. */
  | { how: 'overtaken'; now?: Stored; why?: string[] }
  /** It may have been stored all the same. `why` is a sentence. */
  | { how: 'unknown'; why: string; message: string }
  | { how: 'failed'; message: string };

export function failureOf(e: unknown): Failure {
  if (e instanceof ConflictError) return { how: 'overtaken', now: e.stored as Stored | undefined };
  if (e instanceof Asks) return { how: 'overtaken', now: e.now, why: e.why };
  const why = whyUnsure(e);
  const { message } = e as Error;
  return why ? { how: 'unknown', why, message } : { how: 'failed', message };
}

/** Which save an answer is about: the numbers the page gave it. */
export interface Asked { session: number; version: number }

/** `alone`: what was stored without the page having asked, and the revision it was made on. */
export const savedMessage = (to: Asked, { revision, project, made, over }: Result, no?: number, alone?: { base: string; project: Project }, onTop?: OnTop): Extract<ToWebview, { type: 'saved' }> =>
  ({ type: 'saved', ...to, ...(no ? { no } : {}), ...(alone ? { alone } : {}), revision, lastChanged: project.lastChanged, ...(onTop ? { onTop } : made ? { stored: project } : {}), ...(over.length ? { over } : {}) });

/** What the page is told of others' edits under its own. `sent` is the name for what it sent, which is `given`. `whole`: a set did not do. */
export function onTopOf(sent: string, given: Project, { project, onTop }: Result, whole = false): OnTop | undefined {
  if (!onTop) return undefined;
  const set = whole ? undefined : changeSetOf(toSend(given), toSend(project), sent);
  return { sent, ...onTop, ...(set ? { set: setToText(set) } : { project: toSend(project) }) };
}

/** `act`: a commit or a release, of which it is said when it is not known whether it was stored. Of edits it is not, as they are still there. */
export function refusedMessage(to: Asked, f: Failure, act: boolean): ToWebview {
  if (f.how === 'overtaken') return { type: 'conflict', ...to, revision: f.now?.revision ?? EMPTY, project: f.now?.project, ...(f.why?.length ? { why: f.why } : {}) };
  if (f.how === 'unknown' && act) return { type: 'saveFailed', ...to, message: f.why, unsure: true };
  return { type: 'saveFailed', ...to, message: f.message };
}
