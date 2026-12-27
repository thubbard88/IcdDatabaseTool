import { useCallback, useContext, useState } from 'react';
import { Ctx } from '../model/store';
import type { Project } from '../../core/model/types';

/**
 * The line that says what was done, such as "Undo takes it back". It goes with the next edit and with Undo, after which
 * it would not be true. What is said belongs to the project that is drawn first with it.
 */
export function useDone(first = ''): [string, (text: string) => void] {
  // A table of one LRU is also drawn with no store around it, where nothing can be changed.
  const project = useContext(Ctx)?.project;
  const [said, setSaid] = useState<{ text: string; of?: Project | null } | undefined>(first ? { text: first } : undefined);
  const gone = said?.of !== undefined && said.of !== (project ?? null);
  if (said && said.of === undefined) setSaid({ ...said, of: project ?? null });
  else if (gone) setSaid(undefined);
  return [said && !gone ? said.text : '', useCallback((text: string) => setSaid(text ? { text } : undefined), [])];
}
