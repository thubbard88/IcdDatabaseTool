import { useState } from 'react';
import { changedNames, setAside, variablesAside } from '../../../core/bindings/follow';
import { Go } from '../../lib/router';
import { plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import type { SoftwareMapping } from '../../../core/model/types';
import { Stopped } from '../Stopped';

/** Under the save bar after an edit that set names aside. A project that it cannot read must not take Save away with it. */
export function SetAsideLine() {
  const { project } = useProject();
  return <Stopped what="The names that were set aside" of={[project]} instead={<p className="warn">Whether names were set aside could not be worked out.</p>}><Line /></Stopped>;
}

/** It goes when they are attached again, by Undo or a fix. */
function Line() {
  const { project, opening } = useProject();
  const [last, setLast] = useState({ project, opening, ids: [] as string[], variables: [] as SoftwareMapping[] });
  if (last.project !== project || last.opening !== opening) {
    const same = last.opening === opening;
    const came = same && (project.signalBindings?.length || project.mappings.length) ? changedNames(last.project, project) : undefined;
    // All that an edit set aside stays known: Undo of a removal sets one aside again.
    setLast({
      project, opening,
      ids: [...new Set([...(same ? last.ids : []), ...(came?.aside.map((x) => x.record.id) ?? [])])],
      variables: [...new Set([...(same ? last.variables : []), ...(came?.variables.map((x) => x.record) ?? [])])],
    });
  }
  const aside = new Set(last.ids.length ? setAside(project).map((x) => x.binding.id) : []);
  const lost = new Set(last.variables.length ? variablesAside(project).map((x) => x.binding) : []);
  const [n, v] = [last.ids.filter((id) => aside.has(id)).length, last.variables.filter((x) => lost.has(x)).length];
  if (!n && !v) return null;
  const what = [n ? plural(n, 'signal binding') : '', v ? plural(v, 'software variable') : ''].filter(Boolean).join(' and ');
  return <p className="warn" role="status">{what} {n + v === 1 ? 'was' : 'were'} set aside. <Go to="software" target={{ show: 'aside' }}>Show</Go></p>;
}
