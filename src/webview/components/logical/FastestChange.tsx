import { useEffect, useId, useRef, useState } from 'react';
import { canSetMaxRate, setMaxRate } from '../../../core/editSignal';
import { MAX_RATE_HELP } from '../../lib/hints';
import { readNumber } from '../../../core/newSignal';
import { useRoute } from '../../lib/router';
import { perSecond } from '../../../core/sampling';
import { useProject } from '../../model/store';
import type { Signal } from '../../../core/model/types';
import { useUnfinished } from '../inspector/unfinished';
import './logical.css';
import { useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';

/**
 * The fastest change of a signal, with a way to fill it in where the signal
 * itself is fixed already. A link with the target field "maxRate" opens it.
 */
export function FastestChange({ signal: s }: { signal: Signal }) {
  const { project: p, update } = useProject();
  const route = useRoute();
  const [text, setText] = useState<string>();
  const [problem, setProblem] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const can = canSetMaxRate(p, s);
  const now = s.maxRate === undefined ? '' : String(s.maxRate);
  const open = text !== undefined;
  useUnapplied('fastest', 'Fastest change', open && text !== now);
  useUnfinished(open && can);

  // Each visit by such a link opens it, also one from this same page.
  useEffect(() => { if (route.target?.field === 'maxRate') setText((t) => t ?? now); }, [route]);
  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    input.current?.scrollIntoView?.({ block: 'center' });
  }, [open, route]);

  const close = () => {
    setText(undefined);
    setProblem('');
    setTimeout(() => button.current?.focus());
  };
  if (!open || !can) {
    return (
      <span className="edit-inline">
        {s.maxRate === undefined ? <span className="muted">Not set</span> : `${s.maxRate} ${perSecond(s.unit)}`}
        <Editing>{can && <button ref={button} type="button" className="btn" aria-label={`${s.maxRate === undefined ? 'Set' : 'Change'} the fastest change`} onClick={() => setText(now)}>{s.maxRate === undefined ? 'Set' : 'Change'}</button>}</Editing>
      </span>
    );
  }
  return (
    <form
      className="edit-fields" aria-label="Fastest change" noValidate onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) close(); }}
      onSubmit={(e) => {
        e.preventDefault();
        const value = readNumber(text);
        if (value !== undefined && !(value > 0)) return setProblem(Number.isNaN(value) ? `${text.trim()} is not a number.` : 'It must be above zero. Leave it blank if it is not known.');
        update((q) => setMaxRate(q, s.id, value));
        close();
      }}
    >
      <div className="field">
        <Editing><label className="field">
          <span>Most it can change, {perSecond(s.unit)}</span>
          <input ref={input} type="text" inputMode="decimal" autoComplete="off" value={text} aria-invalid={!!problem} aria-describedby={id} onChange={(e) => { setText(e.target.value); setProblem(''); }} />
        </label></Editing>
        <span id={id} className={problem ? 'error' : 'muted'}>{problem || `${MAX_RATE_HELP} Filling it in does not make a new signal.`}</span>
      </div>
      <div className="row">
        <Editing><button type="submit" className="btn primary">Apply</button></Editing>
        <button type="button" className="btn" onClick={close}>Cancel</button>
      </div>
    </form>
  );
}
