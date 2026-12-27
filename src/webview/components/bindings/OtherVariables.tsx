import { removeNames } from '../../../core/bindings/moveNames';
import { nameText, type Name } from '../../../core/bindings/waiting';
import type { ActOnNames } from './WaitingNames';

/** The variables that a path or a discrete has beside the first one. */
export function OtherVariables({ of, others, onAct }: { of: 'path' | 'discrete'; others: Name[]; onAct: ActOnNames }) {
  if (!others.length) return null;
  return (
    <section className="stack" aria-label={`Other variables of this ${of}`}>
      <h3>Other variables of this {of}</h3>
      <p className="muted bd-says">A {of} has one variable, and a Git merge left more. Remove all but one here.</p>
      {others.map((m, i) => (
        <div key={i} className="row">
          <span className="mono">{nameText(m)}</span>
          <button type="button" className="btn danger" aria-label={`Remove the variable ${nameText(m)}`} onClick={() => onAct((q) => removeNames(q, [m]), `Removed ${nameText(m)}`, [m])}>Remove</button>
        </div>
      ))}
    </section>
  );
}
