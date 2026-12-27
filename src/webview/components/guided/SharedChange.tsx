import { useMemo } from 'react';
import { keptDesign } from '../../../core/stored/records';
import { definitionChanges } from '../../../core/instances/sharedChange';
import { list } from '../../../core/routing';
import type { Project } from '../../../core/model/types';
import { SharedReach } from '../instances/SharedEdit';
import { Panel } from '../ui';

const namesOf = (xs: { before: { name: string; label: string } }[]) => list(xs.map((x) => `${x.before.name} ${x.before.label}`));

/** The definitions that a draft would change and others share, and why it cannot be applied where one is released. */
export function useSharedChange(base: Project, candidate: Project | undefined) {
  return useMemo(() => {
    if (!candidate || candidate === base) return undefined;
    const [before, after] = [keptDesign(base), keptDesign(candidate)];
    const { released, shared } = definitionChanges(before, after);
    return {
      ...(released.length ? { refused: `${namesOf(released)} ${released.length === 1 ? 'is' : 'are'} released and cannot be changed. Make a new revision first.` } : {}),
      ...(shared.length ? { panel: <Panel title={`Changes ${namesOf(shared)} for everyone who sends it`}><SharedReach before={before} after={after} revisionIds={shared.map((x) => x.before.id)} projects={{ from: base, to: candidate }} /></Panel> } : {}),
    };
  }, [base, candidate]);
}
