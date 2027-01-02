import { useRef, useState } from 'react';
import type { Result } from '../../../../core/blocks/edit';
import type { Project } from '../../../../core/model/types';
import { useProject } from '../../../model/store';

/**
 * One act on requirements: one edit, so one step of Undo. `said` is the line that says what was done, or why it was
 * refused. It gets the keyboard, as the button that was pressed goes away with most of these acts.
 */
export function useRequirementEdit() {
  const { project, current, update } = useProject();
  const [said, setSaid] = useState<{ text: string; at: Project; refused?: boolean }>();
  const line = useRef<HTMLParagraphElement>(null);

  const act = (edit: (p: Project) => Result, done: string): boolean => {
    const before = current();
    const tried = edit(before);
    if ('refused' in tried) {
      setSaid({ text: tried.refused, at: before, refused: true });
      return false;
    }
    if (!update(() => tried.project)) return false;
    setSaid({ text: `${done} Undo takes this back.`, at: tried.project });
    setTimeout(() => line.current?.focus());
    return true;
  };

  // Said only while it is true: a later edit, or Undo, may have taken it back.
  const shown = said && said.at === project ? said : undefined;
  return {
    act,
    said: <p ref={line} tabIndex={-1} role="status" className={shown ? (shown.refused ? 'warn' : 'secondary') : 'sr-only'}>{shown?.text}</p>,
  };
}
