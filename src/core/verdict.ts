import { stateOf, type DeliveryState } from './deliveries';
import type { Outcome } from './endToEndDelay';

/**
 * How far something has been checked, in the five words that every screen and
 * export uses. The states behind them are worked out elsewhere: this only says
 * which word each one goes by. Accepting a warning changes none of them.
 */
export const VERDICTS = ['Verified', 'Failed', 'Estimated', 'Unassessed', 'N/A'] as const;
export type Verdict = (typeof VERDICTS)[number];

export const VERDICT: Record<Verdict, { icon: string; tone: 'ok' | 'error' | 'warn' | ''; means: string }> = {
  Verified: { icon: '✓', tone: 'ok', means: 'Everything needed is known, and it passes.' },
  Failed: { icon: '✕', tone: 'error', means: 'It is known to break a rule or a limit.' },
  Estimated: { icon: '≈', tone: 'warn', means: 'It passes, but on an estimate or an assumed figure.' },
  Unassessed: { icon: '?', tone: 'warn', means: 'Something needed is missing or cannot be right, so nobody can tell.' },
  'N/A': { icon: '–', tone: '', means: 'There is nothing to hold it against, for the reason given.' },
};

/** What a delivery is for the end-to-end limit. */
export const DELIVERY_VERDICT: Record<DeliveryState, Verdict> = {
  disconnected: 'Failed', 'not carried': 'Failed', overloaded: 'Failed', late: 'Failed', incomplete: 'Unassessed', estimated: 'Estimated', proven: 'Verified', 'no limit': 'N/A',
};

type Judged = Pick<Outcome, 'status' | 'late' | 'limitMs'>;
/** What a worked-out delay is for the end-to-end limit. Without a limit there is nothing to hold it against, whatever the delay. */
export const outcomeVerdict = (o: Judged): Verdict => (o.limitMs === undefined ? 'N/A' : DELIVERY_VERDICT[stateOf(o)]);
/** The word with what is behind it: "Failed, late, incomplete", "N/A, no limit", or "Verified" alone. */
export const outcomeWords = (o: Judged) => [
  outcomeVerdict(o),
  ...(o.limitMs === undefined ? ['no limit'] : o.late && o.status !== 'overloaded' ? ['late'] : []),
  ...(o.status === 'overloaded' || o.status === 'incomplete' ? [o.status] : []),
].join(', ');

/** Which one counts where several hold: a failure is one whatever else is open, and one open part leaves the whole open. */
const WEIGHT: readonly Verdict[] = ['Failed', 'Unassessed', 'Estimated', 'Verified', 'N/A'];
export const worstVerdict = (vs: Verdict[]): Verdict => WEIGHT.find((v) => vs.includes(v)) ?? 'N/A';
export const isVerdict = (text: string | undefined): text is Verdict => VERDICTS.some((v) => v === text);
