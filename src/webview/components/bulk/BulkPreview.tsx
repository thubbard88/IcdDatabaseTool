import { useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '../../../core/model/types';
import type { Into } from '../../../core/editSignals';
import { list, plural } from '../../../core/routing';
import { sorted, stateOf, type Plan } from '../../lib/bulk/plan';
import { BindingEffect } from '../bindings/BindingEffect';
import { ReplacedNames } from '../bindings/ReplacedNames';
import { Editing } from '../readOnly/Editing';
import { ChipGroup } from '../ui';
import { Scope } from './Scope';
import { SharedRevisions } from './SharedRevisions';
import './bulk.css';

/** Rows that are listed before a person asks for all. */
const FIRST = 100;
/** Released messages that a line names. */
const NAMED = 5;

const some = (names: string[]) => (names.length > NAMED ? `${names.slice(0, NAMED).join(', ')} and ${names.length - NAMED} more` : list(names));
const withUnit = (value: string, unit?: string) => (unit ? <>{value} <span className="muted">{unit}</span></> : value);

/**
 * What an edit of many rows would do, for every table: old and new values, what cannot be changed and why, and whom it
 * reaches. Nothing is written before Apply, and Apply is off while a value is invalid.
 */
export function BulkPreview({ project, plan, what, whats = `${what}s`, act = 'Change', hidden = 0, withHidden = false, onWithHidden, into, onInto, onLeaveOut, onApply, onBack, onCancel, children }: {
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
  /** Where what a released message holds goes. Absent, it is left as it is. */
  into?: Into;
  onInto?: (into?: Into) => void;
  /** Takes the invalid rows out of the edit. */
  onLeaveOut: (keys: string[]) => void;
  onApply: () => void;
  /** Back to what was typed or pasted, which stays. */
  onBack?: () => void;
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
  /** Another save can come in while this is open. Then the rows are worked out again, and a person has to know. */
  const [first] = useState(project);
  const left = hidden > 0 && !withHidden ? hidden : 0;
  const { released } = plan;
  const n = (k: number) => plural(k, what, whats);
  const counts = [`${n(count.change)} ${count.change === 1 ? 'changes' : 'change'}`, count.same && `${count.same} already ${count.same === 1 ? 'has' : 'have'} these values`, count.readOnly && `${count.readOnly} cannot be changed`, count.invalid && `${count.invalid} not valid`].filter(Boolean).join(' · ');
  return (
    <section className="bulk" aria-label="Preview of the change" onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.stopPropagation(); (onBack ?? onCancel)(); } }}>
      <h3 ref={heading} tabIndex={-1}>Preview: {n(plan.rows.length)}{left ? `, and ${left} hidden left out` : ''}</h3>
      {onWithHidden && <Scope hidden={hidden} included={withHidden} onInclude={onWithHidden} />}
      <p aria-live="polite">{counts}</p>
      {project !== first && <p className="warn" role="status">The project was changed while this was open. The rows are as they are now, so look at them again.</p>}
      {plan.notes.map((x) => <p key={x} className="warn">{x}</p>)}
      {released && onInto && <div className="callout stack">
        <p>{some(released.names)} {released.names.length === 1 ? 'is' : 'are'} released, and {released.names.length === 1 ? 'has' : 'have'} {released.ids.length} of these {whats}.</p>
        <Editing><ChipGroup<Into | 'leave'>
          label="Signals of released messages" value={into ?? 'leave'} onChange={(x) => onInto(x === 'leave' ? undefined : x)}
          options={[
            { value: 'leave', label: 'Leave them as they are' },
            ...(released.work ? [{ value: 'work' as const, label: released.work.length === 1 ? `Change ${released.work[0]}, which is in work` : `Change the ${released.work.length} revisions in work` }] : []),
            { value: 'new', label: released.fresh.length === 1 ? `Make ${released.fresh[0]}` : `Make ${released.fresh.length} new revisions` },
          ]}
        /></Editing>
        {into === 'new' && <p>{released.fresh.length > 1 && `This makes ${some(released.fresh)}. `}No LRU uses {released.fresh.length === 1 ? 'the new revision' : 'the new revisions'} until it is moved there. Until then the old signals stay in use.</p>}
        {into === 'work' && <p>LRUs that have a released revision keep the old signals.</p>}
      </div>}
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
                  <td>{c && (c.before ? withUnit(c.before, c.unit) : c.column && <span className="muted">Empty</span>)}</td>
                  <td>{c && state !== 'readOnly' && state !== 'same' ? (c.problem ? c.after : withUnit(c.after, c.unit)) : ''}</td>
                  <td>{c?.problem && state === 'invalid' ? <span className="error">{c.problem}</span> : state === 'invalid' ? '' : said}</td>
                </tr>
              ));
            })}
          </tbody>
        </table>
      </div>}
      {!all && rows.length > FIRST && <div className="row"><button type="button" className="btn" onClick={() => setAll(true)}>Show all {rows.length}</button></div>}
      <SharedRevisions before={project} after={plan.project} all={all} />
      <BindingEffect before={project} after={plan.project} />
      <ReplacedNames before={project} after={plan.project} />
      {children}
      {count.invalid > 0 && <div className="row">
        <p className="error" role="status">{count.invalid === 1 ? '1 row is' : `${count.invalid} rows are`} not valid, so nothing can be applied yet.</p>
        <button type="button" className="btn" onClick={() => { onLeaveOut(keys.invalid); heading.current?.focus(); }}>Leave {count.invalid === 1 ? 'this row' : 'these rows'} out</button>
      </div>}
      <div className="row bulk-act">
        <Editing><button type="button" className="btn primary" disabled={count.invalid > 0 || !count.change} onClick={onApply}>{act} {n(count.change)}</button></Editing>
        {onBack && <button type="button" className="btn" onClick={onBack}>Back</button>}
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        <span className="muted">One undo step.</span>
      </div>
    </section>
  );
}
