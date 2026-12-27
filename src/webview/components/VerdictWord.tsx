import { VERDICT, type Verdict } from '../../core/verdict';

/** One of the five words, with its icon. The colour only repeats what they say. */
export const VerdictWord = ({ verdict }: { verdict: Verdict }) => (
  <span className={`verdict ${VERDICT[verdict].tone}`}><span aria-hidden="true">{VERDICT[verdict].icon} </span>{verdict}</span>
);
