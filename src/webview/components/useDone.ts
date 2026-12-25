import { useCallback, useState } from 'react';
import { useProject } from '../model/store';
import type { Project } from '../model/types';

/**
 * The line that says what was done, such as "Undo takes it back". It goes with the next edit and with Undo, after which
 * it would not be true. What is said belongs to the project that is drawn first with it.
 */
export function useDone(first = ''): [string, (text: string) => void] {
  const { project } = useProject();
  const [said, setSaid] = useState<{ text: string; of?: Project } | undefined>(first ? { text: first } : undefined);
  const gone = !!said?.of && said.of !== project;
  if (said && !said.of) setSaid({ ...said, of: project });
  else if (gone) setSaid(undefined);
  return [said && !gone ? said.text : '', useCallback((text: string) => setSaid(text ? { text } : undefined), [])];
}
