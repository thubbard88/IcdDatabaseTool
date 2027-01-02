import { useEffect, useRef, type ReactNode } from 'react';

/** One entry of a list that has an order, such as a member or a parameter: its fields, and buttons that move and remove it. */
export function Entry({ what, at, count, onMove, onRemove, children }: { what: string; at: number; count: number; onMove: (by: -1 | 1) => void; onRemove: () => void; children: ReactNode }) {
  const box = useRef<HTMLFieldSetElement>(null);
  const moved = useRef<-1 | 1>(undefined);
  // At the end of the list the button that was pressed is off. The keyboard goes to the other one, and not to nowhere.
  useEffect(() => {
    const by = moved.current;
    moved.current = undefined;
    if (by !== undefined && (by < 0 ? at === 0 : at === count - 1)) box.current?.querySelector<HTMLElement>(`[data-by="${-by}"]`)?.focus();
  }, [at, count]);
  const move = (by: -1 | 1) => { moved.current = by; onMove(by); };
  return (
    <fieldset className="bk-add" ref={box}>
      <legend>{what}</legend>
      {children}
      <div className="row">
        <button type="button" className="btn" aria-label={`Move ${what} up`} data-by={-1} disabled={at === 0} onClick={() => move(-1)}>Move up</button>
        <button type="button" className="btn" aria-label={`Move ${what} down`} data-by={1} disabled={at === count - 1} onClick={() => move(1)}>Move down</button>
        <button type="button" className="btn danger" aria-label={`Remove ${what}`} onClick={onRemove}>Remove</button>
      </div>
    </fieldset>
  );
}
