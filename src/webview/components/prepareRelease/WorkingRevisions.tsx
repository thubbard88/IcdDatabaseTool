import { useEffect, useMemo, useRef, useState } from 'react';
import { releaseAll } from '../../../core/instances/revisions';
import { workingRevisions } from '../../lib/prepareRelease';
import { releaseGuide } from '../../lib/prepareReleaseSession';
import { list, plural } from '../../../core/routing';
import { useReleaseRevisions } from '../../model/instances';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { Panel } from '../ui';
import type { useYourName } from '../YourName';
import { UntilChecked } from '../UntilChecked';
import { useNoRelease } from '../readOnly/Editing';

/** Lines of the list before the rest is only counted. */
const FIRST = 12;

/** Interfaces and message definitions that LRUs use and that can still change, with the means to release them. Not there when a project has none. */
export function WorkingRevisions({ base, you }: { base: Project; you: ReturnType<typeof useYourName> }) {
  const { project, saving, opening, source } = useProject();
  const releaseRevisions = useReleaseRevisions();
  const all = useMemo(() => workingRevisions(base), [base]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [more, setMore] = useState(false);
  const held = useNoRelease();
  const [problems, setProblems] = useState<string[]>([]);
  const [released, setReleased] = useState<string[]>([]);
  // The button is off or gone after it, so what was done has the focus.
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (released.length) line.current?.focus(); }, [released]);
  if (!all.length && !released.length) return null;
  const known = new Set(all.map((x) => x.id));
  // What an interface names goes with it: it cannot be released before that.
  const going = [...new Set(all.filter((x) => chosen.includes(x.id)).flatMap((x) => [x.id, ...x.needs]))];
  const extra = going.filter((id) => !known.has(id) || !chosen.includes(id)).length;
  // A governed project has no name field in this workflow, so the account stands in where no name was given.
  const by = source.governed ? source.user ?? source.governed.account : you.name;
  const release = () => {
    if (!source.governed && you.problem) return setProblems([you.problem]);
    setProblems([]);
    setReleased([]);
    releaseRevisions((d) => releaseAll(d, going, by, new Date().toISOString()), (how) => {
      if (!how.ok) return setProblems(how.problems);
      setReleased(how.names);
      setChosen([]);
      // It is done from this workflow, so it need not ask whether to look at the project again.
      releaseGuide.recheck(how.project, { opening, folder: source.folder });
    });
    if (!source.governed) you.remember();
  };
  return (
    <Panel title="Working revisions in use" note={all.length ? plural(all.length, 'revision') : 'None'}>
      {released.length > 0 && <p ref={line} tabIndex={-1} className="callout" role="status">Released {released.length > FIRST ? plural(released.length, 'revision') : list(released)}, and saved. That changes the design, so commit it on Changes and then go on with the review of the new commit.</p>}
      {all.length > 0 && <>
        <p className="warn" style={{ fontSize: 13 }}>LRUs use these, and they can still change. The baseline keeps an exact copy, so it can be released with them. Releasing them first makes their content final. It saves the project at once, with every unsaved edit in it, and cannot be undone.</p>
        <ul className="as-list" style={{ paddingLeft: 0, listStyle: 'none' }}>
          {(more ? all : all.slice(0, FIRST)).map((x) => (
            <li key={x.id}><label className="as-check"><input type="checkbox" checked={chosen.includes(x.id)} onChange={(e) => { setProblems([]); setChosen(e.target.checked ? [...chosen, x.id] : chosen.filter((id) => id !== x.id)); }} /><span><strong>{x.name}</strong>, {x.kind.toLowerCase()}, used by {plural(x.installations, 'LRU')}</span></label></li>
          ))}
        </ul>
        {!more && all.length > FIRST && <button type="button" className="btn as-gap" onClick={() => setMore(true)}>Show all {all.length}</button>}
        <div className="row as-gap">
          <button type="button" className="btn" onClick={() => setChosen(chosen.length === all.length ? [] : all.map((x) => x.id))}>{chosen.length === all.length ? 'Select none' : 'Select all'}</button>
          <UntilChecked><button type="button" className="btn" disabled={saving || !going.length || project !== base || !!held} title={held} onClick={release}>Release {going.length ? plural(going.length, 'revision') : 'the selected'}</button></UntilChecked>
        </div>
        {held && <p className="as-hint">{held}</p>}
        {extra > 0 && <p className="as-hint">{plural(extra, 'message definition')} that a selected description names {extra === 1 ? 'goes' : 'go'} with it.</p>}
      </>}
      {problems.length > 0 && <div className="callout error as-gap" role="alert">{problems.slice(0, FIRST).map((x) => <p key={x}>{x}</p>)}</div>}
    </Panel>
  );
}
