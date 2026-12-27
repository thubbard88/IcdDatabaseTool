import { useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '../../../core/model/types';
import { list, plural } from '../../../core/routing';
import { sharedRevisions, sorted, stateOf, type Plan } from '../../lib/bulk/plan';
import { BindingEffect } from '../bindings/BindingEffect';
import { ReplacedNames } from '../bindings/ReplacedNames';
import { Editing } from '../readOnly/Editing';
import { Scope } from './Scope';
import './bulk.css';

/** Rows and LRUs that are listed before a person asks for all. */
const FIRST = 100;
const LRUS = 8;

/**
 * What an edit of many rows would do, for every table: old and new values, what cannot be changed and why, and whom it
 * reaches. Nothing is written before Apply, and Apply is off while a value is invalid.
 */
export function BulkPreview({ project, plan, what, whats = `${what}s`, act = 'Change', hidden = 0, withHidden = false, onWithHidden, onLeaveOut, onApply, onCancel, children }: {
  project: Project;
  plan: Plan;
  /** What a row is: "signal". */
  what: string;
  whats?: string;
  /** What the button does: "Change", "Paste". */
  act?: string;
  /** Rows that a filter hides, included or not. */
  hidden?: number;
  withHidden?: boolean;
  onWithHidden?: (on: boolean) => void;
  /** Takes the invalid rows out of the edit. */
  onLeaveOut: (keys: string[]) => void;
  onApply: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const el = heading.current!;
    el.focus({ preventScroll: true });
    // In a bar at the edge of the window the preview begins at its top, with what was typed above it.
    const bar = el.closest('.edit-bar');
    if (bar) bar.scrollTop += el.getBoundingClientRect().top - bar.getBoundingClientRect().top - 10;
    else el.scrollIntoView?.({ block: 'nearest' });
  }, []);
  const [all, setAll] = useState(false);
  const { rows, count, keys } = useMemo(() => sorted(plan.rows), [plan]);
  const shared = useMemo(() => sharedRevisions(project, plan.project), [project, plan]);
  const left = hidden > 0 && !withHidden ? hidden : 0;
  const n = (k: number) => plural(k, what, whats);
  const counts = [`${n(count.change)} ${count.change === 1 ? 'changes' : 'change'}`, count.same && `${count.same} already ${count.same === 1 ? 'has' : 'have'} these values`, count.readOnly && `${count.readOnly} cannot be changed`, count.invalid && `${count.invalid} not valid`].filter(Boolean).join(' · ');
  return (
    <section className="bulk" aria-label="Preview of the change" onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.stopPropagation(); onCancel(); } }}>
      <h3 ref={heading} tabIndex={-1}>Preview: {n(plan.rows.length)}{left ? `, and ${left} hidden left out` : ''}</h3>
      {onWithHidden && <Scope hidden={hidden} included={withHidden} onInclude={onWithHidden} />}
      <p aria-live="polite">{counts}</p>
      {plan.notes.map((x) => <p key={x} className="warn">{x}</p>)}
      {rows.length > 0 && <div className="bulk-list" role="region" aria-label="Rows and what happens to them" tabIndex={0}>
        <table className="t">
          <thead><tr><th scope="col">Row</th><th scope="col">Column</th><th scope="col">Now</th><th scope="col">New</th><th scope="col">What happens</th></tr></thead>
          <tbody>
            {(all ? rows : rows.slice(0, FIRST)).flatMap((r) => {
              const state = stateOf(r);
              // Of a row that changes, only what does.
              const some = r.cells.filter((c) => c.problem || c.after !== c.before);
              const cells = some.length && state !== 'readOnly' ? some : r.cells.slice(0, 1);
              const said = state === 'readOnly' ? <span className="warn">Left as it is. {r.readOnly}</span> : state === 'same' ? <span className="muted">Nothing changes</span> : r.note;
              return (cells.length ? cells : [undefined]).map((c, i) => (
                <tr key={`${r.key} ${i}`}>
                  <th scope="row">{r.name}{r.hidden && <span className="warn"> (hidden)</span>}</th>
                  <td>{c?.column}</td>
                  <td>{c && (c.before || (c.column && <span className="muted">Empty</span>))}</td>
                  <td>{c && state !== 'readOnly' && state !== 'same' ? c.after : ''}</td>
                  <td>{c?.problem && state === 'invalid' ? <span className="error">{c.problem}</span> : state === 'invalid' ? '' : said}</td>
                </tr>
              ));
            })}
          </tbody>
        </table>
      </div>}
      {!all && rows.length > FIRST && <div className="row"><button type="button" className="btn" onClick={() => setAll(true)}>Show all {rows.length}</button></div>}
      {shared.length > 0 && <div className="callout warn">
        <p>This changes {plural(shared.length, 'shared revision')}, for every LRU that has {shared.length === 1 ? 'it' : 'them'}:</p>
        <ul>{(all ? shared : shared.slice(0, FIRST)).map((x) => <li key={x.name}>{x.name}: {x.lrus.length > LRUS ? `${x.lrus.slice(0, LRUS).join(', ')} and ${x.lrus.length - LRUS} more` : list(x.lrus)}</li>)}</ul>
        {!all && shared.length > FIRST && <p>and {shared.length - FIRST} more</p>}
      </div>}
      <BindingEffect before={project} after={plan.project} />
      <ReplacedNames before={project} after={plan.project} />
      {children}
      {count.invalid > 0 && <div className="row">
        <p className="error" role="status">{count.invalid === 1 ? '1 row is' : `${count.invalid} rows are`} not valid, so nothing can be applied yet.</p>
        <button type="button" className="btn" onClick={() => { onLeaveOut(keys.invalid); heading.current?.focus(); }}>Leave {count.invalid === 1 ? 'this row' : 'these rows'} out</button>
      </div>}
      <div className="row bulk-act">
        <Editing><button type="button" className="btn primary" disabled={count.invalid > 0 || !count.change} onClick={onApply}>{act} {n(count.change)}</button></Editing>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        <span className="muted">One undo step.</span>
      </div>
    </section>
  );
}
