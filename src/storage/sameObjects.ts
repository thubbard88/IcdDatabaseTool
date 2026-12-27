import { deltaOf, withDelta } from '../core/delta';
import { kept, opened } from '../core/stored/records';
import type { Project } from '../core/model/types';
import type { StoredProject } from '../core/stored/storedProject';

/**
 * For one repository of `inMemory`: what is read has the objects of what was read or written before it, wherever it says the
 * same. Several versions of a large project are held at a time, and each takes only the room of what differs.
 */
export function sameObjects(): { open: (s: StoredProject) => Project; close: (p: Project) => StoredProject } {
  let last: StoredProject | undefined;
  return {
    open: (s) => {
      const d = last && deltaOf(last, s);
      last = !last ? s : d ? withDelta(last, d) as StoredProject : last;
      return opened(last);
    },
    close: (p) => (last = kept(p)),
  };
}
