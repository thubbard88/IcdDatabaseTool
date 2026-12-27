import { Fragment } from 'react';
import { useProject } from '../../model/store';
import { Go } from '../../lib/router';
import { NotApplied } from '../bindings/NotApplied';
import { boxOf } from '../bindings/useDrafts';
import { Editing } from '../readOnly/Editing';
import type { VariableEditing } from './useVariableEditing';

/**
 * Above a table of software variables: what the last entry did, with Undo, why one was not taken, the question about a
 * key, and what was typed and not applied. `has` says whether a cell is one of the table's, and `onGo` makes sure that it is listed.
 */
export function EntryLines({ edit, has, onGo }: { edit: VariableEditing; has: (device: string, row: string, col: string) => boolean; onGo: (target: string | undefined) => void }) {
  const { undo } = useProject();
  const { confirmed, refused, status, picker, open } = edit;
  const held = [...edit.drafts.held].filter(([place]) => { const x = boxOf(place); return has(x.device, x.row, x.col) && !(open && x.row === open.row && x.col === open.col && x.field === open.field); });
  const go = (place: string) => {
    const x = boxOf(place);
    onGo(edit.all.find((c) => c.key === x.col)?.target);
    edit.setOpen({ row: x.row, col: x.col, field: x.field });
  };
  return (
    <>
      <div aria-live="polite" className="ep-live">
        {confirmed && (
          <div className={`ep-said ${confirmed.inIcd ? 'ep-waits-for' : ''}`}>
            <span aria-hidden="true">{confirmed.inIcd ? '●' : '✓'}</span> {confirmed.parts.map((x, i) => <Fragment key={i}>{typeof x === 'string' ? x : <span className="mono">{x.name}</span>}</Fragment>)}{' '}
            <Editing><button type="button" className="jump" onClick={undo}>Undo</button></Editing>
          </div>
        )}
        {status && <p className="ep-said">{status}</p>}
      </div>
      {refused && <p className="ep-said ep-no" role="alert">{refused.text}{refused.message !== undefined && <> <Go to="routing" param={refused.message}>Make a path on Routing</Go></>}</p>}
      {picker}
      <NotApplied held={held} onGo={go} onDiscard={(place) => edit.drafts.hold(place)} />
    </>
  );
}
