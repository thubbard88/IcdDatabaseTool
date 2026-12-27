import { useCallback, useMemo } from 'react';
import { designOfStored, keptToShow } from '../../core/stored/records';
import { editRecords } from '../../core/editRecords';
import { newlyReleased } from '../../core/instances/revisions';
import type { InstanceView } from '../lib/instances/view';
import { useProject } from './store';

/** The definitions, interfaces and installations of the project on screen, by ID, for the screens that show and edit them. */
export function useInstances(): InstanceView {
  const { project, current, take } = useProject();
  const release = useReleaseRevisions();
  return useMemo(() => ({
    release, design: designOfStored(keptToShow(project)), project,
    run: (edit) => {
      const { project: next, result } = editRecords(current(), edit);
      let why = 'The edit was not taken, so nothing was changed.';
      return next === current() || take(() => next, (x) => { why = x; }) ? result : { design: designOfStored(keptToShow(current())), problems: [why], notes: [] };
    },
  }), [project, current, take, release]);
}

/** `InstanceView.release` for the project on screen. See core/lasting.ts. */
export function useReleaseRevisions(): InstanceView['release'] {
  const { current, settle } = useProject();
  return useCallback((edit, done) => {
    const seen = current();
    const { project: next, result } = editRecords(seen, edit);
    if (result.problems.length) return done({ ok: false, problems: result.problems });
    const names = newlyReleased(designOfStored(keptToShow(seen)), result.design);
    settle({ act: 'revision', seen, change: () => next, done: (how) => done(how.ok ? { ok: true, names, project: how.project } : { ok: false, problems: [how.why] }) });
  }, [current, settle]);
}
