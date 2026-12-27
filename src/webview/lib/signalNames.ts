import type { Project } from '../../core/model/types';
import { signalById } from '../../core/lookup';

/** The signals of a message by name in one short line: the first few, then how many more. */
export function signalNames(p: Project, ids: string[], shown = 3): string {
  const names = ids.slice(0, shown).map((id) => signalById(p, id)?.name ?? id).join(', ');
  return ids.length > shown ? `${names} and ${ids.length - shown} more` : names;
}
