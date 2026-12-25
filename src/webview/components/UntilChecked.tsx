import { useContext, type ReactNode } from 'react';
import { WAITS } from '../lib/saveFile';
import { Ctx } from '../model/store';

/** Around the buttons that commit, release or hand on the project. They wait for as long as it is not known to be what is stored. */
export function UntilChecked({ children }: { children: ReactNode }) {
  if (!useContext(Ctx)?.source.unchecked) return <>{children}</>;
  return <fieldset disabled title={WAITS} aria-label={WAITS} style={{ display: 'contents', border: 0 }}>{children}</fieldset>;
}
