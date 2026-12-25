import { useCallback, useState } from 'react';
import { keyOf } from '../../lib/bindings/follow';
import { useProject } from '../../model/store';
import type { Project } from '../../model/types';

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

/** While the bindings that an edit changed are where it put them. */
export function bindingsStand(before: Project, after: Project): Stands {
  const places = (p: Project) => new Map((p.signalBindings ?? []).map((b) => [b.id, `${b.target} ${keyOf(b)}`]));
  const [was, is] = [places(before), places(after)];
  const changed = [...new Set([...was.keys(), ...is.keys()])].filter((id) => was.get(id) !== is.get(id));
  return (p) => {
    const now = places(p);
    return changed.every((id) => now.get(id) === is.get(id));
  };
}
