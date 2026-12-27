import type { AlsoExpected as Case } from '../../lib/expected/ownCopy';
import { list } from '../../lib/routing';

/** First in a preview: the edit of a sender changes what somebody else expects. */
export function AlsoExpected({ cases, refuse }: { cases: Case[]; /** What receivers say to the copy that the sender can have. */ refuse: string[] }) {
  return <>{cases.map((x) => <p key={x.before.id} className="warn"><strong>{list(x.by)} {x.by.length === 1 ? 'expects' : 'expect'} {x.before.name} {x.before.label} as it is now.</strong> This edit changes that too.</p>)}{cases.length > 0 && refuse.map((x) => <p key={x} className="warn">With its own copy: {x}</p>)}</>;
}
export const OWN_COPY = 'Give the sender its own copy';
