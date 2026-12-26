import { useMemo } from 'react';
import { columnsOf, FLIGHT_SOFTWARE, SIMULATION, type Column } from '../../lib/bindings/columns';
import { allTargets, isBuiltIn } from '../../lib/bindings/data';
import { useView } from '../../lib/useView';
import { useProject } from '../../model/store';
import type { Project } from '../../model/types';

/** Before anybody has chosen: Flight software, and the first software endpoint beside the ICD. */
export function shownAtFirst(p: Project): string[] {
  const first = allTargets(p).find((t) => !isBuiltIn(t.id) && !t.retired && t.kind === 'software');
  return [FLIGHT_SOFTWARE.target, ...(first ? [first.id] : [])];
}

/**
 * Which endpoints the pages of LRUs show, by the ID of the endpoint: one choice for all of them. It is how the pages are
 * looked at, and no part of the project. Its key is that of no screen, so that Back does not change it.
 */
export function useShownEndpoints(): { all: Column[]; shown: Column[]; setShown: (targets: string[]) => void } {
  const { project } = useProject();
  const [chosen, setShown] = useView<string[] | undefined>('lru-endpoints', undefined);
  const all = useMemo(() => columnsOf(project).filter((c) => c.shown(project) || (c.key === SIMULATION.key && chosen?.includes(c.target))), [project, chosen]);
  const shown = useMemo(() => { const ids = chosen ?? shownAtFirst(project); return all.filter((c) => ids.includes(c.target)); }, [all, chosen, project]);
  return { all, shown, setShown };
}
