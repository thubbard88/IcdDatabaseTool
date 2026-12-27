import { useMemo, useState } from 'react';
import { columnsOf, FLIGHT_SOFTWARE, SIMULATION, type Column } from '../../../core/bindings/columns';
import { allTargets, isBuiltIn } from '../../../core/bindings/data';
import { inView, rememberShown, rememberedShown, withShown } from '../../lib/bindings/shown';
import { useView } from '../../lib/useView';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';

/** Before anybody has chosen: Flight software, and the first software endpoint beside the ICD. */
export function shownAtFirst(p: Project): string[] {
  const first = allTargets(p).find((t) => !isBuiltIn(t.id) && !t.retired && t.kind === 'software');
  return [FLIGHT_SOFTWARE.target, ...(first ? [first.id] : [])];
}

/** What had to make room, and what there was no room for, when endpoints were shown beside the others. */
export interface MadeRoom { added: string[]; out: string[]; left: string[] }

/**
 * Which endpoints the pages of LRUs show, by the ID of the endpoint: one choice for all of them, at most four at a time.
 * Its key is that of no screen, so that Back does not change it.
 */
export function useShownEndpoints(): {
  all: Column[]; shown: Column[]; madeRoom: MadeRoom | undefined;
  /** Exactly these are shown. */
  setShown: (targets: string[]) => void;
  /** These are shown too. */
  show: (targets: string[]) => void;
} {
  const { project, source } = useProject();
  const folder = source.folder ?? '';
  const [kept, keep] = useView<string[] | undefined>('lru-endpoints', undefined);
  const chosen = useMemo(() => {
    const ids = kept ?? rememberedShown(folder);
    // A choice of which nothing is there is of another project that was kept in this folder.
    return ids && (!ids.length || allTargets(project).some((t) => ids.includes(t.id))) ? ids : undefined;
  }, [kept, folder, project]);
  const all = useMemo(() => columnsOf(project).filter((c) => c.shown(project) || (c.key === SIMULATION.key && chosen?.includes(c.target))), [project, chosen]);
  const shown = useMemo(() => {
    const ids = inView(chosen ?? shownAtFirst(project), all.map((c) => c.target));
    return all.filter((c) => ids.includes(c.target));
  }, [all, chosen, project]);
  const [madeRoom, setMadeRoom] = useState<MadeRoom>();
  const put = (ids: string[]) => { keep(ids); rememberShown(folder, ids); };
  return {
    all, shown, madeRoom,
    setShown: (targets) => { setMadeRoom(undefined); put(targets); },
    show: (targets) => {
      const { chosen: next, ...said } = withShown(shown.map((c) => c.target), targets);
      if (!said.added.length) return;
      put(next);
      setMadeRoom(said.out.length || said.left.length ? said : undefined);
    },
  };
}
