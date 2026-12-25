import type { Act } from '../../storage/messages';
import type { Project } from '../model/types';
import { withMarks } from './people';

/* A commit and a release are stored at once, with the edits that are there, and are no edit themselves: Undo and Discard changes do not reach them. */

/** "Nothing was committed." */
export const NOT_DONE: Record<Act, string> = { commit: 'Nothing was committed.', release: 'Nothing was released.' };
export const UNSURE: Record<Act, string> = { commit: 'It is not known whether the commit was stored.', release: 'It is not known whether the release was stored.' };

/** Whether the message being written went with a commit that is stored since. One typed after it is for the next. */
const isUsed = (stored: Project, edited: Project) => stored.history.length > edited.history.length && edited.commitDraft.trim() === stored.history[0].message;
/** Edits without such a message. It would be taken for an edit, or for a conflict with one's own commit. */
export const withoutUsed = (stored: Project, edited: Project): Project => (isUsed(stored, edited) ? { ...edited, commitDraft: stored.commitDraft } : edited);

/** An edited project that was made without knowing of a commit or a release, with what is stored now under it. The edits stay edits. */
export function onTopOf(stored: Project, edited: Project): Project {
  const { committed, history, baselines, baseline, baselineLabel, nextRelease } = stored;
  return withMarks({ ...withoutUsed(stored, edited), committed, history, baselines, baseline, baselineLabel, nextRelease }, stored.lastChanged);
}
