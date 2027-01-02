import type { ReactNode } from 'react';

/** One entry of a list that has an order, such as a member or a parameter: its fields, and buttons that move and remove it. */
export function Entry({ what, at, count, onMove, onRemove, children }: { what: string; at: number; count: number; onMove: (by: -1 | 1) => void; onRemove: () => void; children: ReactNode }) {
  return (
    <fieldset className="bk-add">
      <legend>{what}</legend>
      {children}
      <div className="row">
        <button type="button" className="btn" aria-label={`Move ${what} up`} disabled={at === 0} onClick={() => onMove(-1)}>Move up</button>
        <button type="button" className="btn" aria-label={`Move ${what} down`} disabled={at === count - 1} onClick={() => onMove(1)}>Move down</button>
        <button type="button" className="btn danger" aria-label={`Remove ${what}`} onClick={onRemove}>Remove</button>
      </div>
    </fieldset>
  );
}
