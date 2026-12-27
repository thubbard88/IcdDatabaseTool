import { useEffect, useMemo, useRef, useState } from 'react';
import type { ScreenId } from '../../../core/checks';
import { reviewDelete, type Line } from '../../../core/deleteLru';
import { removeDevice } from '../../../core/instances/installations';
import type { InstanceView } from '../../lib/instances/view';
import { Go } from '../../lib/router';
import { plural } from '../../../core/routing';
import { useOutcome } from '../../model/analysis';
import type { Device } from '../../../core/model/types';
import { Findings } from '../instances/Findings';
import { Problems } from '../instances/Revisions';
import '../guided/guided.css';
import '../instances/installation.css';
import '../logical/logical.css';
import { Editing } from '../readOnly/Editing';

/** Asks before an LRU is deleted with all that only it has: what goes, who loses a source, and what is open afterwards. Or says what something else still needs. */
export function DeleteDevice({ view, device, onDeleted, onCancel }: { view: InstanceView; device: Device; onDeleted: (left: Line[]) => void; onCancel: () => void }) {
  const { project, design } = view;
  const { id } = device;
  const key = device.uid ?? id;
  const keep = useRef<HTMLButtonElement>(null);
  // The safe answer has the focus, so Enter pressed once too often deletes nothing. The review is read from its start.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { keep.current?.focus({ preventScroll: true }); box.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  const [failed, setFailed] = useState<string[]>([]);
  const { needs, problems, goes, loses, stays, project: after } = useMemo(() => reviewDelete(project, design, key), [project, design, key]);
  const outcome = useOutcome(project, after);
  const errors = after ? outcome.outcome?.comes.filter((f) => f.level === 'Error').length ?? 0 : 0;
  const remove = () => {
    const done = view.run((d) => removeDevice(d, key));
    setFailed(done.problems);
    if (!done.problems.length) onDeleted(loses);
  };
  return (
    <div
      ref={box} className="callout warn edit-ask stack" role="alertdialog" aria-labelledby="device-delete-title" aria-describedby="device-delete-text"
      onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
    >
      <h3 id="device-delete-title">{after ? `Delete ${id}?` : `${id} cannot be deleted yet`}</h3>
      <div id="device-delete-text" className="stack">
        {needs.length > 0 && (
          <div className="inst-open">
            <p>Something else still needs these. Settle them first. What only {id} has goes with it afterwards.</p>
            <ul className="edit-list">{needs.map((u) => <li key={u.text}><Go to={u.screen} param={u.param}>{u.text}</Go></li>)}</ul>
          </div>
        )}
        <Problems title="This stands in the way" problems={problems} />
        {after && (
          <>
            <Lines title="Goes with it" lines={goes.map((text) => ({ text }))} />
            <Lines title="Loses a source" lines={loses} />
            <Lines title="Stays" lines={stays} />
          </>
        )}
      </div>
      {after && <Findings of={outcome} />}
      <Problems title="Nothing was deleted" problems={failed} />
      <div className="as-bar">
        {after && <Editing><button type="button" className="btn danger" disabled={outcome.state === 'pending'} onClick={remove}>Confirm delete</button></Editing>}
        <button ref={keep} type="button" className="btn" onClick={onCancel}>{after ? 'Keep it' : 'Close'}</button>
        {errors > 0 && <span className="error">{plural(errors, 'error')} open after this</span>}
      </div>
    </div>
  );
}

/** Lines shown of one kind. The rest are counted. */
const MOST = 50;
const WHERE: Partial<Record<ScreenId, string>> = { devices: 'Open on Installed LRUs', software: 'Open on Signal bindings', messages: 'Open on Messages', buses: 'Open on Connections', signals: 'Open on Signals' };
export const Lines = ({ title, lines }: { title: string; lines: Line[] }) => lines.length > 0 && (
  <div className="inst-open">
    <h4>{title}</h4>
    <ul className="edit-list">
      {lines.slice(0, MOST).map((x) => <li key={x.text}>{x.text}{x.screen && <> <Go to={x.screen} param={x.param} target={x.target}>{x.target?.interface ? 'Open its description' : WHERE[x.screen]}</Go></>}</li>)}
      {lines.length > MOST && <li className="muted">And {lines.length - MOST} more.</li>}
    </ul>
  </div>
);
