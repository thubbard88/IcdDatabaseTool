import { setFromText, withChangeSet } from '../src/core/changeSet';
import type { Project } from '../src/core/model/types';
import { toSend, type Sent } from '../src/core/stored/records';
import type { ToHost } from '../src/storage/messages';

/** The whole project of a draft or a save, as the host makes it. `saved` is what is stored as its `base`. */
export function wholeOf(m: Extract<ToHost, { type: 'draft' | 'save' }>, saved: Project): Sent {
  if (m.project) return m.project;
  const got = withChangeSet(toSend(saved), m.base, setFromText(m.set!)!);
  if ('misfit' in got) throw new Error(got.misfit);
  return got.made;
}
