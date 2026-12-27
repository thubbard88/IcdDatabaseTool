import { useMemo } from 'react';
import { unsavedAccepted } from '../../../core/governed';
import type { Project } from '../../../core/model/types';

/** Of accepted warnings that a release would not record, as the server only knows what is saved. */
export function UnsavedAccepted({ project, saved }: { project: Project; saved: Project }) {
  const text = useMemo(() => unsavedAccepted(project, saved), [project, saved]);
  return text ? <p className="warn" role="status">{text}</p> : null;
}
