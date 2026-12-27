import type { ShareAsk, SharePlan, Sharing } from '../../../core/instances/shareHardware';
import { partWords } from '../../lib/hardware/part';
import { byName, sayTogether, wordsFor } from '../../lib/hardware/share';

/** Records of which the program cannot tell which belongs to which. A name does not decide, but a person can say with one click that it does. */
export function SharePairs({ plan, x, onChange }: { plan: SharePlan; x: Sharing; onChange: (x: Sharing) => void }) {
  return (
    <section className="stack" aria-label="Which belongs to which">
      <h4>Which belongs to which</h4>
      <p className="muted">The program cannot tell here, as an LRU has several or none. Give the same choice to those that are the same part. The others stay as they are.</p>
      {plan.ask.map((a) => <Ask key={a.key} ask={a} name={plan.groups.find((g) => a.key === `${g.key}/wires`)?.name} onSay={(words) => onChange(sayTogether(x, words))} />)}
    </section>
  );
}

function Ask({ ask: a, name, onSay }: { ask: ShareAsk; name?: string; onSay: (words: Record<string, string>) => void }) {
  const what = a.kind === 'wire' ? `Wires of ${name ?? a.port}` : a.kind === 'connector' ? 'Connectors' : partWords({ kind: a.kind, side: a.side, port: a.port });
  const words = wordsFor(a);
  const named = byName(a);
  return (
    <div className="hw-group" role="group" aria-label={what}>
      <h5>{what.charAt(0).toUpperCase() + what.slice(1)}</h5>
      {named && <div><button type="button" className="btn" onClick={() => onSay(named)}>Those with the same name belong together</button></div>}
      <div className="hw-grid">
        {a.items.map((i) => (
          <label key={i.key} className="field">
            <span>{i.title} of {i.name}</span>
            <select value={i.word ?? ''} onChange={(e) => onSay({ [i.key]: e.target.value })}>
              <option value="">Stays with {i.name}</option>
              {words.map((w) => <option key={w.word} value={w.word}>{w.name}</option>)}
            </select>
          </label>
        ))}
      </div>
    </div>
  );
}
