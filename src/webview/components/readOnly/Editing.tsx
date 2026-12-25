import { useContext, type ReactNode } from 'react';
import { noRelease } from '../../lib/noRelease';
import { Ctx } from '../../model/store';

/** Why the open project cannot be edited, or undefined when it can. */
export const useReadOnly = (): string | undefined => useContext(Ctx)?.source.readOnly;

/** Why nothing can be approved or released now, or undefined when it can. Editing goes on while storage is only out of reach. */
export function useNoRelease(): string | undefined {
  const source = useContext(Ctx)?.source;
  return source?.readOnly ?? (source?.trouble?.offline ? noRelease(source.trouble.message) : undefined);
}

function Off({ why, children }: { why?: string; children: ReactNode }) {
  // Always there, so that nothing inside is drawn anew, and what is typed lost, when a right goes or comes back.
  return <fieldset disabled={!!why} title={why} aria-label={why} role={why ? undefined : 'presentation'} style={{ display: 'contents', border: 0 }}>{children}</fieldset>;
}

/**
 * Around the controls that change the project. Without the right to edit they are off, and say why. The store refuses an
 * edit all the same, so a control that is not in one of these changes nothing either.
 */
export const Editing = ({ children }: { children: ReactNode }) => <Off why={useReadOnly()}>{children}</Off>;

/** The same around those that approve or release, which are also off while storage cannot be reached. */
export const Releasing = ({ children }: { children: ReactNode }) => <Off why={useNoRelease()}>{children}</Off>;
