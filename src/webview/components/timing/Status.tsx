import type { Outcome } from '../../lib/endToEndDelay';
import { delayText, marginText, outcomeTone, STATUS_LABEL } from '../../lib/timing';

/** How far a result can be trusted, always in words. */
export function Status({ outcome }: { outcome: Outcome }) {
  return <span className={`badge ${outcomeTone(outcome) ?? ''}`}>{STATUS_LABEL[outcome.status]}{outcome.late && outcome.status !== 'overloaded' ? ', late' : ''}</span>;
}

/** The slowest delay, with its limit and margin when there is an end-to-end limit. */
export function DelayOutcome({ outcome: o }: { outcome: Outcome }) {
  return <span className={outcomeTone(o)}>{delayText(o)}{o.limitMs !== undefined && ` · limit ${o.limitMs} ms · ${marginText(o)}`}</span>;
}
