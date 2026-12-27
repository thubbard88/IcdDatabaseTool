import { useMemo, useState } from 'react';
import { receiversAfter } from '../../../core/expected/wireChanges';
import type { Project } from '../../../core/model/types';
import { list, plural } from '../../../core/routing';
import { designOfStored, keptToShow } from '../../../core/stored/records';
import { sharedRevisions } from '../../lib/bulk/plan';
import { SharedReach } from '../instances/SharedEdit';

/** Revisions and LRUs that are listed before a person asks for all. */
const FIRST = 100;
const LRUS = 8;

/**
 * The shared revisions that an edit of many rows changes, with the LRUs that have them. It stands in the preview, in place
 * of the question that the same edit of one record brings afterwards: so Apply is the one confirmation, and the form makes
 * its edit with `take`.
 */
export function SharedRevisions({ before, after, all }: { before: Project; after: Project; all?: boolean }) {
  const shared = useMemo(() => sharedRevisions(before, after), [before, after]);
  const designs = useMemo(() => (shared.length ? [before, after].map((p) => designOfStored(keptToShow(p))) : undefined), [shared, before, after]);
  const refuse = useMemo(() => (designs ? receiversAfter(designs[0], designs[1]).refuse : []), [designs]);
  const ids = useMemo(() => shared.map((x) => x.id), [shared]);
  // A list of every message and its bus is long to work out, so it is made when it is asked for.
  const [open, setOpen] = useState(false);
  if (!designs) return null;
  return (
    <div className="callout warn">
      <p>This changes {plural(shared.length, 'shared revision')}, for every LRU that has {shared.length === 1 ? 'it' : 'them'}:</p>
      <ul>{(all ? shared : shared.slice(0, FIRST)).map((x) => <li key={x.id}>{x.name}: {!x.lrus.length ? 'no LRU has it yet' : x.lrus.length > LRUS ? `${x.lrus.slice(0, LRUS).join(', ')} and ${x.lrus.length - LRUS} more` : list(x.lrus)}</li>)}</ul>
      {!all && shared.length > FIRST && <p>and {shared.length - FIRST} more</p>}
      {refuse.map((x) => <p key={x}>{x}</p>)}
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Messages, buses and receivers</summary>
        {open && <div className="stack"><SharedReach before={designs[0]} after={designs[1]} revisionIds={ids} projects={{ from: before, to: after }} /></div>}
      </details>
    </div>
  );
}
