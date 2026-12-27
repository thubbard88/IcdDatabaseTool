import { useCallback, useState } from 'react';
import { isBinding, type Name } from '../../../core/bindings/waiting';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';

/** Whether what a message speaks of is still so. */
export type Stands = (p: Project) => boolean;

/** A message about what was done. It goes when the state that it speaks of is gone, as by Undo. */
export function useSaid(): [string, (text: string, stands?: Stands) => void] {
  const { project } = useProject();
  const [said, setSaid] = useState<{ text: string; stands?: Stands }>();
  const gone = !!said?.stands && !said.stands(project);
  if (gone) setSaid(undefined);
  return [said && !gone ? said.text : '', useCallback((text: string, stands?: Stands) => setSaid({ text, stands }), [])];
}

/** While none of these names is as it was before the edit. Undo brings back the very same records. */
export const namesChanged = (of: Name[]): Stands => (p) => !of.some((x) => (isBinding(x) ? p.signalBindings?.includes(x) : p.mappings.includes(x)));
