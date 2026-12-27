import { useEffect, useRef, useState } from 'react';
import { omissionsCsv, type Omission } from '../../../core/sheets/omissions';
import { plural } from '../../../core/routing';
import '../instances/instances.css';

/** How many records of a category are named here. The saved list has all of them. */
const SHOWN = 20;

interface Props {
  /** "workbook" or "CSV files". */
  what: string;
  list: Omission[];
  onExport: () => void;
  onCancel: () => void;
  /** Saves the list, and says how that went. */
  save: (text: string) => Promise<{ text: string; bad?: boolean } | undefined>;
}

/** What the file will not hold, before it is written (issue #409). */
export function Omissions({ what, list, onExport, onCancel, save }: Props) {
  const box = useRef<HTMLDialogElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    box.current?.showModal?.();
    head.current?.focus();
    return () => { if (back?.isConnected) back.focus(); };
  }, []);
  const [full, empty] = [list.filter((o) => o.records.length), list.filter((o) => !o.records.length)];
  return (
    <dialog
      ref={box} open={'showModal' in HTMLDialogElement.prototype ? undefined : true}
      className="shared-ask shared-edit" aria-labelledby="sheet-omits" onCancel={(e) => { e.preventDefault(); onCancel(); }}
    >
      <div className="stack">
        <h3 id="sheet-omits" ref={head} tabIndex={-1}>The {what} will not hold all of this project</h3>
        <p>The project’s own files keep everything, so keep them. A baseline keeps a frozen copy of the design only.</p>
        {full.map((o) => (
          <details key={o.category}>
            <summary>{o.title}: {plural(o.records.length, 'record')}</summary>
            <p>{o.reason}</p>
            <p>Into an empty project: {o.intoEmpty}<br />Updating this project: {o.updating}</p>
            <ul>
              {o.records.slice(0, SHOWN).map((r) => <li key={`${r.in} ${r.id}`}>{r.name} <span className="muted">{r.id}</span></li>)}
              {o.records.length > SHOWN && <li>and {o.records.length - SHOWN} more, in the saved list</li>}
            </ul>
          </details>
        ))}
        {empty.length > 0 && <p className="muted">Nothing of these: {empty.map((o) => o.title).join('; ')}.</p>}
        <p role="status" className={said?.bad ? 'error' : 'ok'}>{said?.text}</p>
        <div className="row">
          <button type="button" className="btn primary" onClick={onExport}>Export {what}</button>
          <button type="button" className="btn" onClick={() => void save(omissionsCsv(list)).then(setSaid)}>Save this list</button>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </dialog>
  );
}