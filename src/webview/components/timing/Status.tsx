import type { Outcome } from '../../../core/endToEndDelay';
import { delayText, marginText, outcomeTone } from '../../../core/timing';
import { outcomeVerdict, outcomeWords, VERDICT } from '../../../core/verdict';

/** What a delay comes to, always in words. */
export function Status({ outcome }: { outcome: Outcome }) {
  return <span className={`badge ${outcomeTone(outcome) ?? ''}`}><span aria-hidden="true">{VERDICT[outcomeVerdict(outcome)].icon} </span>{outcomeWords(outcome)}</span>;
}

/** The slowest delay, with its limit and margin when there is an end-to-end limit. */
export function DelayOutcome({ outcome: o }: { outcome: Outcome }) {
  return <span className={outcomeTone(o)}>{delayText(o)}{o.limitMs !== undefined && ` · limit ${o.limitMs} ms · ${marginText(o)}`}</span>;
}
