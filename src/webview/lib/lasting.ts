import type { Project } from '../model/types';
import { withMarks } from './people';

/** A commit and a release are stored at once, with the edits that are there, and are no edit themselves: Undo and Discard changes do not reach them. */
export type Act = 'commit' | 'release';
/** "Nothing was committed." */
export const NOT_DONE: Record<Act, string> = { commit: 'Nothing was committed.', release: 'Nothing was released.' };
export const UNSURE: Record<Act, string> = { commit: 'It is not known whether the commit was stored.', release: 'It is not known whether the release was stored.' };

/** An edited project that was made without knowing of a commit or a release, with what is stored now under it. The edits stay edits. */
export function onTopOf(stored: Project, edited: Project): Project {
  const { committed, history, baselines, baseline, baselineLabel, nextRelease } = stored;
  // The message went with the commit. One typed since is for the next.
  const used = history.length !== edited.history.length && edited.commitDraft.trim() === history[0]?.message;
  return withMarks({ ...edited, committed, history, baselines, baseline, baselineLabel, nextRelease, ...(used ? { commitDraft: '' } : {}) }, stored.lastChanged);
}
