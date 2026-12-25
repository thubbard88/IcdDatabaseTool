import { useContext, type ReactNode } from 'react';
import { Ctx } from '../../model/store';

/** Why the open project cannot be edited, or undefined when it can. */
export const useReadOnly = (): string | undefined => useContext(Ctx)?.source.readOnly;

/**
 * Around the controls that change the project. Without the right to edit they are off, and say why. The store refuses an
 * edit all the same, so a control that is not in one of these changes nothing either.
 */
export function Editing({ children }: { children: ReactNode }) {
  const why = useReadOnly();
  // Always there, so that nothing inside is drawn anew, and what is typed lost, when a right goes or comes back.
  return <fieldset disabled={!!why} title={why} aria-label={why} role={why ? undefined : 'presentation'} style={{ display: 'contents', border: 0 }}>{children}</fieldset>;
}
