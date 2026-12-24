import { useMemo, useState } from 'react';
import { editRecords } from '../../model/instances';
import { releaseAll } from '../../lib/instances/revisions';
import { workingRevisions } from '../../lib/prepareRelease';
import { releaseGuide } from '../../lib/prepareReleaseSession';
import { plural } from '../../lib/routing';
import { useProject } from '../../model/store';
import type { Project } from '../../model/types';
import { Panel } from '../ui';
import type { useYourName } from '../YourName';

/** Lines of the list before the rest is only counted. */
const FIRST = 12;

/** Interfaces and message definitions that LRUs use and that can still change, with the means to release them. Not there when a project has none. */
export function WorkingRevisions({ base, you }: { base: Project; you: ReturnType<typeof useYourName> }) {
  const { project, current, update, opening, source } = useProject();
  const all = useMemo(() => workingRevisions(base), [base]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [more, setMore] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [released, setReleased] = useState(0);
  if (!all.length && !released) return null;
  const known = new Set(all.map((x) => x.id));
  // What an interface names goes with it: it cannot be released before that.
  const going = [...new Set(all.filter((x) => chosen.includes(x.id)).flatMap((x) => [x.id, ...x.needs]))];
  const extra = going.filter((id) => !known.has(id) || !chosen.includes(id)).length;
  const release = () => {
    if (you.problem) return setProblems([you.problem]);
    const { project: next, result } = editRecords(current(), (d) => releaseAll(d, going, you.name, new Date().toISOString()));
    setProblems(result.problems);
    if (result.problems.length) return;
    you.remember();
    update(() => next);
    setReleased(going.length);
    setChosen([]);
    // It is an edit of this workflow, so it need not ask whether to look at the project again.
    releaseGuide.recheck(current(), { opening, folder: source.folder });
  };
  return (
    <Panel title="Working revisions in use" note={all.length ? plural(all.length, 'revision') : 'None'}>
      {released > 0 && <p className="callout" role="status">{plural(released, 'revision')} released. That changes the design, so commit it on Changes and then review the new commit from the start.</p>}
      {all.length > 0 && <>
        <p className="warn" style={{ fontSize: 13 }}>LRUs use these, and they can still change. The baseline keeps an exact copy, so it can be released with them. Releasing them first makes their content final.</p>
        <ul className="as-list" style={{ paddingLeft: 0, listStyle: 'none' }}>
          {(more ? all : all.slice(0, FIRST)).map((x) => (
            <li key={x.id}><label className="as-check"><input type="checkbox" checked={chosen.includes(x.id)} onChange={(e) => { setProblems([]); setChosen(e.target.checked ? [...chosen, x.id] : chosen.filter((id) => id !== x.id)); }} /><span><strong>{x.name}</strong>, {x.kind.toLowerCase()}, used by {plural(x.installations, 'LRU')}</span></label></li>
          ))}
        </ul>
        {!more && all.length > FIRST && <button type="button" className="btn as-gap" onClick={() => setMore(true)}>Show all {all.length}</button>}
        <div className="row as-gap">
          <button type="button" className="btn" onClick={() => setChosen(chosen.length === all.length ? [] : all.map((x) => x.id))}>{chosen.length === all.length ? 'Select none' : 'Select all'}</button>
          <button type="button" className="btn" disabled={!going.length || project !== base} onClick={release}>Release {going.length ? plural(going.length, 'revision') : 'the selected'}</button>
        </div>
        {extra > 0 && <p className="as-hint">{plural(extra, 'message definition')} that a selected interface names {extra === 1 ? 'goes' : 'go'} with it.</p>}
      </>}
      {problems.length > 0 && <div className="callout error as-gap" role="alert">{problems.slice(0, FIRST).map((x) => <p key={x}>{x}</p>)}</div>}
    </Panel>
  );
}
