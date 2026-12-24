import type { Outcome } from '../../lib/endToEndDelay';
import { outcomeTone, STATUS_LABEL } from '../../lib/timing';

/** How far a result can be trusted, always in words. */
export function Status({ outcome, partial = false }: { outcome: Outcome; partial?: boolean }) {
  return <span className={`badge ${outcomeTone(outcome)}`}>{STATUS_LABEL[outcome.status]}{outcome.late && outcome.status !== 'overloaded' ? ', late' : ''}{partial ? ', bus only' : ''}</span>;
}
