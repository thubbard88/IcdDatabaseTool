import { useId, useRef, useState } from 'react';
import type { LineKind } from '../../../core/blocks/types';
import { LineStroke } from './Line';
import { FORM } from './words';

const LINES: [LineKind, string][] = [
  ['scalar', 'one value, an enumeration or an opaque type'], ['array', 'an array'], ['struct', 'a struct'], ['call', 'a function call'],
];

/** What the forms and words on lines mean. */
export function Key() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId().replace(/:/g, '');
  return (
    <div className="bk-key-box" onKeyDown={(e) => {
      if (e.key !== 'Escape' || !open) return;
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    }}>
      <button ref={button} type="button" className="btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>Key of the lines</button>
      <div id={id} className="bk-key" hidden={!open}>
        <ul>
          {LINES.map(([kind, what]) => (
            <li key={kind}>
              <svg aria-hidden="true" width="56" height="12" viewBox="0 0 56 12"><LineStroke points={[{ x: 2, y: 6 }, { x: 54, y: 6 }]} kind={kind} /></svg>
              <span>{FORM[kind]}: {what}</span>
            </li>
          ))}
        </ul>
        <p>A dot: one line goes to more than one port. Lines that cross without a dot are not joined.</p>
        <p>A name in angle brackets, as &lt;pitch&gt;, comes from further up.</p>
        <p>A small box on a line stands in front of the port that it feeds. Delay: reads the value of the last step. Hold: the receiver sees the last value until there is a new one. Sample: the receiver sees the newest value when it runs. A box without a word: a rate change between equal rates, or rates that are not set.</p>
      </div>
    </div>
  );
}
