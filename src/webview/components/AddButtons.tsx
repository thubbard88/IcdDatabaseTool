import type { MouseEvent, Ref } from 'react';
import { QUICK_ADD } from '../lib/addWords';

interface Props {
  /** As in "Add signal". */
  what: string;
  /** What the guided steps ask for. */
  full: string;
  /** What the short form asks for, and what it leaves out. */
  quick: string;
  open: boolean;
  onFull: () => void;
  onQuick: (e: MouseEvent<HTMLButtonElement>) => void;
  quickRef?: Ref<HTMLButtonElement>;
}

/** The guided steps to a complete record, and beside them the short form for a bare one. */
export function AddButtons({ what, full, quick, open, onFull, onQuick, quickRef }: Props) {
  return (
    <div className="row">
      <button type="button" className="btn primary" title={full} onClick={onFull}>Add {what}</button>
      <button ref={quickRef} type="button" className="btn quiet" title={quick} aria-expanded={open} onClick={onQuick}>{QUICK_ADD}</button>
    </div>
  );
}
