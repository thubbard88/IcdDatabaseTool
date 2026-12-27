import { useEffect, useMemo, useState } from 'react';
import { QUIET_MS } from '../../lib/analyst';
import type { InstanceDesign } from '../../../core/instances/types';
import { affectedBy, stepsBefore, type Affected } from '../../lib/library/affected';
import { plural } from '../../../core/routing';

/** Lines shown of one kind. The rest are counted. */
const MOST = 100;

/** Records from which it is worked out a moment later, as the checks are: see lib/analyst.ts. */
const LARGE = 1000;
interface Outcome { before: InstanceDesign; after: InstanceDesign; affected?: Affected; error?: string }
function useAffected(before: InstanceDesign, after: InstanceDesign): Outcome | undefined {
  const large = after.signals.length + after.messages.length + after.realizations.length >= LARGE;
  const now = useMemo(() => (large ? undefined : { before, after, affected: affectedBy(before, after) }), [large, before, after]);
  const [later, setLater] = useState<Outcome>();
  useEffect(() => {
    if (!large) return undefined;
    const steps = stepsBefore(before, after);
    let timer = setTimeout(function step() {
      try {
        const work = steps.shift();
        if (!work) { setLater({ before, after, affected: affectedBy(before, after) }); return; }
        work();
        // A pause, in which a key can be taken.
        timer = setTimeout(step);
      } catch (e) { setLater({ before, after, error: e instanceof Error ? e.message : String(e) }); }
    }, QUIET_MS);
    return () => clearTimeout(timer);
  }, [large, before, after]);
  return now ?? (later?.before === before && later.after === after ? later : undefined);
}

/** What a move to another revision does beyond the LRUs that move. */
export function AffectedBy({ before, after, title }: { before: InstanceDesign; after: InstanceDesign; title: string }) {
  const found = useAffected(before, after);
  return (
    <div className="inst-open">
      <h4>{title}</h4>
      {!found ? <p role="status">Working it out…</p> : found.affected ? <Kinds affected={found.affected} /> : <p role="status" className="error">It could not be worked out: {found.error}</p>}
    </div>
  );
}

function Kinds({ affected: a }: { affected: Affected }) {
  const r = a.requirements;
  const kinds: [string, string[]][] = [
    ['Routes', a.routes],
    ['Bus load', a.loads],
    ['Delays', a.delays.map((x) => `${x.signal}, ${x.message}, at ${x.receiver}: ${x.before} becomes ${x.after}`)],
    ['Flight software variables', a.mappings],
    ['Generated files', [
      ...a.headers.map((x) => `Header ${x}`),
      ...([['new', r.added], ['changed', r.changed], ['gone', r.removed]] as const).flatMap(([word, ids]) => (ids.length ? [`${plural(ids.length, 'requirement')} ${word}: ${ids.slice(0, 5).join(', ')}${ids.length > 5 ? ` and ${ids.length - 5} more` : ''}`] : [])),
    ]],
  ];
  const none = kinds.flatMap(([what, lines]) => (lines.length ? [] : [what]));
  return (
    <>
      {kinds.map(([what, lines]) => (lines.length > 0 && (
        <details key={what}>
          <summary>{what}: {lines.length}</summary>
          <ul className="edit-list">{lines.slice(0, MOST).map((x, i) => <li key={i}>{x}</li>)}</ul>
          {lines.length > MOST && <p className="muted">And {lines.length - MOST} more.</p>}
        </details>
      )))}
      {none.length > 0 && <p className="muted">No change: {none.join(', ')}.</p>}
    </>
  );
}
