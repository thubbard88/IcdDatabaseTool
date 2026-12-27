import { useContext, useMemo, useState } from 'react';
import { pathRows, type PathRow } from '../../lib/bindings/rows';
import { isBinding, waitingNames } from '../../lib/bindings/waiting';
import { Go } from '../../lib/router';
import { plural } from '../../lib/routing';
import { useView } from '../../lib/useView';
import { Ctx, useProject } from '../../model/store';
import { Drafts } from './DraftInput';
import { NotApplied } from './NotApplied';
import { asideNames } from './SetAside';
import { TargetBar } from './TargetBar';
import { useBindingEditing } from './useBindingEditing';
import { boxOf, useDrafts } from './useDrafts';
import './messageNames.css';

/**
 * What software calls the signals of one message at one LRU, sent or received: a row for each path, in the grid and
 * with the editing of Signal bindings. It is folded until it is asked for.
 */
export function MessageNames(of: {
  /** The LRU by name. */
  device: string;
  messageId: string;
  /** What the message is called. */
  what: string;
}) {
  // The page of an LRU is also drawn without a store, and then nothing can be entered.
  return useContext(Ctx) ? <Folded {...of} /> : null;
}

function Folded({ device, messageId, what }: { device: string; messageId: string; what: string }) {
  const { project } = useProject();
  // A signal that nothing carries yet has no path to tell its message by.
  const rows = useMemo(() => pathRows(project, device).filter((r) => (r.path ? r.path.messageId === messageId : r.messages.some((m) => m.id === messageId))), [project, device, messageId]);
  const view = `devices/names/${JSON.stringify([device, messageId])}`;
  const [open, setOpen] = useView<boolean>(`${view}/open`, false);
  const { held } = useDrafts();
  const typed = [...held.keys()].filter((place) => { const x = boxOf(place); return x.device === device && rows.some((r) => r.key === x.row); }).length;
  return (
    <div className="bd-message">
      <div className="row">
        <button type="button" className="btn fold" aria-expanded={open} onClick={() => setOpen(!open)}>Names in software: {what}</button>
        <Summary rows={rows} typed={typed} />
      </div>
      {open && <Editor device={device} rows={rows} view={view} what={what} />}
    </div>
  );
}

function Summary({ rows, typed }: { rows: PathRow[]; typed: number }) {
  const { project } = useProject();
  const paths = rows.filter((r) => r.path);
  const without = rows.length - paths.length;
  const open = useMemo(() => waitingNames(project), [project]).filter((x) => rows.some((r) => r.value === x.value && r.device === x.lru)).length;
  const said = [
    paths.length || !without ? `${plural(paths.length, 'path')}, ${paths.filter((r) => r.mapping?.variable).length} with a flight software variable` : '',
    without ? `${plural(without, 'signal')} without a path yet` : '',
  ].filter(Boolean).join(', ');
  return (
    <>
      <span className="muted">{said}</span>
      {open > 0 && <span className="warn">{plural(open, 'name')} not assigned</span>}
      {typed > 0 && <span className="warn">{typed} typed and not applied</span>}
    </>
  );
}

function Editor({ device, rows, view, what }: { device: string; rows: PathRow[]; view: string; what: string }) {
  const { all, hidden, setHidden, setChosen, setToShow, status, statusAt, drafts, page, grid, said, inspector, picker } = useBindingEditing({
    device, rows, view, scoped: true, label: `Names in software of ${device}: ${what}`,
  });
  const [targets, setTargets] = useState<'manage' | 'add'>();
  const { row, column, node } = inspector(rows);
  // One is in the box that it was typed in, and needs no line while that box is on the page.
  const held = [...drafts.held].filter(([place]) => { const x = boxOf(place); return x.device === device && rows.some((r) => r.key === x.row) && (x.row !== row?.key || x.col !== column.key); });
  const toDraft = (place: string) => {
    const x = boxOf(place);
    setHidden(hidden.filter((h) => h !== x.col));
    setChosen({ row: x.row, col: x.col });
    setToShow({ row: x.row, col: x.col });
  };
  return (
    <Drafts value={drafts}>
      <div ref={page} className="stack">
        <div className="bd-bar">
          <Go to="software" param={device}>All of {device} on Signal bindings</Go>
          {status && <span ref={statusAt} tabIndex={-1} role="status" className="muted">{status}</span>}
          <TargetBar columns={all} hidden={hidden} onHidden={setHidden} open={targets} onOpen={setTargets} />
        </div>
        <NotApplied held={held} onGo={toDraft} onDiscard={(place) => drafts.hold(place)} />
        {picker}
        {rows.length === 0 ? <p className="muted">It carries no signals.</p> : (
          <>
            <div>{grid(rows, { grouped: true })}{said(rows)}</div>
            <section className="callout stack" aria-label={`Binding of ${what}`}>{node}</section>
          </>
        )}
      </div>
    </Drafts>
  );
}

/** The names of one LRU that stand under no message, or that are only handled on Signal bindings, with the way there. */
export function NamesElsewhere({ device }: { device: string }) {
  return useContext(Ctx) ? <Elsewhere device={device} /> : null;
}

function Elsewhere({ device }: { device: string }) {
  const { project } = useProject();
  const uid = project.devices.find((d) => d.id === device)?.uid;
  const open = useMemo(() => waitingNames(project), [project]).filter((x) => x.lru === device);
  const aside = useMemo(() => asideNames(project), [project]).filter((x) => x.binding.device === device || x.binding.device === uid);
  if (!open.length && !aside.length) return null;
  const bindings = open.filter((x) => isBinding(x.record)).length;
  return (
    <section className="callout warn stack" aria-label={`Names of ${device} to see to`}>
      {open.length > 0 && <p>{plural(open.length, bindings === open.length ? 'signal binding' : 'name')} of {device} {open.length === 1 ? 'is' : 'are'} not assigned to a path. <Go to="software" param={device}>Assign on Signal bindings</Go></p>}
      {aside.length > 0 && <p>{plural(aside.length, 'name')} of {device} {aside.length === 1 ? 'is' : 'are'} set aside, as the path is not in the design now. <Go to="software" target={{ show: 'aside' }}>Show what is set aside</Go></p>}
    </section>
  );
}
