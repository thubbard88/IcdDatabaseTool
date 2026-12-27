import { LEVEL_WORD, openOf, otherWords } from '../../../core/bindings/findings';
import type { Diagnostic } from '../../../core/bindings/resolve';

/**
 * The result of the chosen configuration in one line: Ready, or the first reason why not, with Resolve to where it is
 * mended and the others to step through. It is announced when it changes.
 */
export function ResultLine({ diagnostics, at, onStep, onResolve, onList }: {
  diagnostics?: Diagnostic[];
  /** Which of the errors and warnings is shown. */
  at: number;
  onStep: (at: number) => void;
  onResolve: (d: Diagnostic) => void;
  onList: () => void;
}) {
  const open = openOf(diagnostics ?? []);
  const i = Math.min(Math.max(at, 0), Math.max(open.length - 1, 0));
  const shown: Diagnostic | undefined = open[i];
  const others = diagnostics && otherWords(diagnostics);
  const ready = !open.some((d) => d.level === 'error' && !d.observer);
  // Ready, and yet something is not recorded: that is said too.
  const lead = !ready || !shown ? '' : shown.observer && shown.level === 'error' ? 'Not recorded: ' : `${LEVEL_WORD[shown.level]}: `;
  return (
    <section className={'bd-result ' + (!diagnostics ? 'none' : ready ? 'ready' : 'not-ready')} aria-label="Result">
      <p role="status">
        {!diagnostics ? 'Choose or make a configuration' : (
          <>
            <span aria-hidden="true">{ready ? '✓' : '⚠'} </span>
            <strong>{ready ? 'Ready.' : 'Not ready.'}</strong>
            {shown && <> {lead}{shown.message}</>}
          </>
        )}
      </p>
      {shown && <button type="button" className="btn primary" onClick={() => onResolve(shown)}>Resolve</button>}
      {open.length > 1 && (
        <span className="bd-step">
          <button type="button" className="btn" aria-label="Previous reason" disabled={i === 0} onClick={() => onStep(i - 1)}>‹</button>
          <span>{i + 1} of {open.length}</span>
          <button type="button" className="btn" aria-label="Next reason" disabled={i === open.length - 1} onClick={() => onStep(i + 1)}>›</button>
        </span>
      )}
      {others && <button type="button" className="btn" onClick={onList}>{others}</button>}
    </section>
  );
}
