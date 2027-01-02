import { Go } from '../../lib/router';
import { wordsOf, type Mark } from './findings';

/** The findings about one thing, in full. `said`: what stands beside it already, and is not said again. */
export function FindingList({ marks, said }: { marks?: readonly Mark[]; said?: string }) {
  return <>{marks?.map((m) => <div key={m.id}><strong>! {m.level}.</strong> {wordsOf(m, said)} <Go to="checks" target={{ finding: m.id }}>Show in Checks</Go></div>)}</>;
}
