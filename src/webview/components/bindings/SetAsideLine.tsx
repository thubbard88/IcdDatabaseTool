import { useState } from 'react';
import { changedBindings, setAside } from '../../lib/bindings/follow';
import { Go } from '../../lib/router';
import { plural } from '../../lib/routing';
import { useProject } from '../../model/store';

/** Under the save bar after an edit that set signal bindings aside. It goes when they are attached again, by Undo or a fix. */
export function SetAsideLine() {
  const { project, opening } = useProject();
  const [last, setLast] = useState({ project, opening, ids: [] as string[] });
  if (last.project !== project || last.opening !== opening) {
    const came = last.opening === opening && project.signalBindings?.length ? changedBindings(last.project, project).aside.map((b) => b.id) : [];
    // All that an edit set aside stays known: Undo of a removal sets one aside again.
    setLast({ project, opening, ids: [...new Set([...(last.opening === opening ? last.ids : []), ...came])] });
  }
  const aside = new Set(last.ids.length ? setAside(project).map((x) => x.binding.id) : []);
  const n = last.ids.filter((id) => aside.has(id)).length;
  if (!n) return null;
  return <p className="warn" role="status">{plural(n, 'signal binding')} {n === 1 ? 'was' : 'were'} set aside. <Go to="software" target={{ show: 'aside' }}>Show</Go></p>;
}
