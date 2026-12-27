import { useEffect, useState } from 'react';
import { isLarge, QUIET_MS } from '../lib/analyst';
import { withBusTypes } from '../../core/protocols';
import { Go } from '../lib/router';
import { plural } from '../../core/routing';
import { pendingOf } from '../../core/shared';
import { useProject } from '../model/store';
import type { Project } from '../../core/model/types';

/** How many items Changes lists. In a large project they are counted once typing has stopped for a moment, and the number before stands until then. */
function useNotCommitted(): number | undefined {
  const { project, opening } = useProject();
  const [last, setLast] = useState<{ project: Project; opening: object; count: number }>();
  const large = isLarge(project);
  const known = last?.project === project;
  useEffect(() => {
    if (!large || known) return;
    const timer = setTimeout(() => {
      try {
        const count = withBusTypes(project.busTypes, () => pendingOf(project).length);
        setLast({ project, opening, count });
      } catch (e) {
        // Thrown while drawing, where <Stopped> takes it.
        setLast(() => { throw e; });
      }
    }, QUIET_MS);
    return () => clearTimeout(timer);
  }, [project, opening, large, known]);
  if (!large) return pendingOf(project).length;
  return last?.opening === opening ? last.count : undefined;
}

/** Until the folder has been read it is the number for what is shown, which can be out of date. */
const useDoubt = () => (useProject().source.unchecked ? ' (not checked yet)' : '');

/** In Details, where it says so too when there is nothing. */
export function NotCommitted() {
  const count = useNotCommitted();
  const doubt = useDoubt();
  return <>{count === undefined ? 'What is not committed is being counted' : `${plural(count, 'changed item')} not committed${doubt}`}</>;
}

/** On every screen, as "No unsaved changes" alone reads as if all was done. */
export function NotCommittedLink() {
  const count = useNotCommitted();
  const doubt = useDoubt();
  return count ? <Go to="changes" title="Since the last commit, unsaved edits included. Opens Changes" aria-label={`${plural(count, 'changed item')} not committed${doubt}`}>{count}<span className="long"> changed {count === 1 ? 'item' : 'items'}</span> not committed{doubt}</Go> : null;
}
