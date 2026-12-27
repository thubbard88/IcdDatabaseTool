import { useMemo } from 'react';
import { attentionAfter } from '../../../core/editSignals';
import type { Project } from '../../../core/model/types';
import { useReports } from '../../model/analysis';

/** Signals and lines that are listed. Beyond them Checks is the better place. */
const MOST = 20;

/** What needs a look once the signals are changed. In a large project it comes a moment later. */
export function Attention({ before, after, ids }: { before: Project; after: Project; ids: string[] }) {
  const { state, reports, error } = useReports(before, after);
  const found = useMemo(() => (reports ? attentionAfter([before, reports[0]], [after, reports[1]], ids.slice(0, MOST)) : []), [reports?.[0], reports?.[1], before, after, ids]);
  return (
    <div aria-live="polite">
      <h4 className={found.length ? 'warn' : undefined}>Needs attention afterwards</h4>
      {state === 'pending' ? <p className="muted">Checking…</p> : state === 'failed' ? <p className="error">The checks could not be run: {error}</p>
        : !found.length ? <p className="muted">Nothing found.</p> : found.map((a) => (
          <div key={a.name}><strong>{a.name}</strong><ul className="values-list">{a.lines.slice(0, MOST).map((x) => <li key={x}>{x}</li>)}{a.lines.length > MOST && <li>and {a.lines.length - MOST} more</li>}</ul></div>
        ))}
      {ids.length > MOST && <p className="muted">What was made for a replaced signal is listed for the first {MOST}. Checks lists what is found for all.</p>}
    </div>
  );
}
