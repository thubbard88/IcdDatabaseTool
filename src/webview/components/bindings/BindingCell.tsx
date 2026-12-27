import { ICONS, type Cell } from '../../../core/bindings/cells';

/** What a cell of a target shows: an icon and words for its state, and below, what else the target says of the value. */
export function BindingCell({ cell, details }: { cell: Cell; details: string[] }) {
  if (cell.state === 'needed') return <span className="bd-state needed"><span aria-hidden="true">{ICONS.needed}</span> Bind</span>;
  // Why nothing can be entered, in the cell itself.
  if (cell.state === 'unneeded' && !cell.path && cell.note) return <span className="bd-state unneeded" title={cell.say}><span aria-hidden="true">{ICONS.unneeded}</span> <span className="bd-note">{cell.note}</span></span>;
  if (cell.state === 'unneeded' && !cell.path) return <span className="bd-state unneeded" title="Not bound"><span aria-hidden="true">{ICONS.unneeded}</span><span className="sr-only">Not bound</span></span>;
  return (
    <>
      <span className={'bd-state ' + cell.state}>
        <span aria-hidden="true">{ICONS[cell.state]}</span> <span className="mono bd-path">{cell.path}</span>
      </span>
      {details.length > 0 && <span className="bd-detail mono">{details.join(' · ')}</span>}
      {cell.note && <span className={'bd-note ' + cell.state}>{cell.note}</span>}
    </>
  );
}
