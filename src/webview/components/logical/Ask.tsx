import { useEffect, useId, useRef, type ReactNode } from 'react';
import type { Reference } from '../../../core/editSignal';
import { Go } from '../../lib/router';
import { plural } from '../../../core/routing';
import './logical.css';
import { Editing } from '../readOnly/Editing';

/** Asks before something is deleted. While anything still refers to it, says what does and offers no way through. */
export function Ask({ title, refused, references = [], children, action, onDo, onCancel }: {
  title: string;
  /** Heading when it cannot be done. */
  refused?: string;
  references?: Reference[];
  children?: ReactNode;
  action: string;
  onDo: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  const keep = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // The safe answer has the focus, so Enter pressed once too often removes nothing.
  useEffect(() => {
    keep.current?.focus();
    box.current?.scrollIntoView?.({ block: 'nearest' });
  }, [title]);
  const no = references.length > 0;
  return (
    <div
      ref={box} className="callout warn edit-ask" role="alertdialog" aria-labelledby={`${id}t`} aria-describedby={`${id}d`}
      onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
    >
      <h3 id={`${id}t`}>{no ? refused : title}</h3>
      <div id={`${id}d`} className="edit-ask">
        {no && (
          <>
            <p>{plural(references.length, 'reference')} to it {references.length === 1 ? 'remains' : 'remain'}. Remove {references.length === 1 ? 'it' : 'them'} first:</p>
            <ul className="edit-list">
              {references.map((r) => <li key={r.text}><Go to={r.screen} param={r.param} target={r.target}>{r.text}</Go></li>)}
            </ul>
          </>
        )}
        {children}
      </div>
      <div className="row">
        {!no && <Editing><button type="button" className="btn danger" onClick={onDo}>{action}</button></Editing>}
        <button ref={keep} type="button" className="btn" onClick={onCancel}>{no ? 'Close' : 'Keep it'}</button>
      </div>
    </div>
  );
}
