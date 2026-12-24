import type { Affected } from '../../lib/library/affected';
import { plural } from '../../lib/routing';

/** Lines shown of one kind. The rest are counted. */
const MOST = 100;

/** What a move to another revision does beyond the LRUs that move. */
export function AffectedBy({ affected: a, title }: { affected: Affected; title: string }) {
  const r = a.requirements;
  const kinds: [string, string[]][] = [
    ['Routes', a.routes],
    ['Bus load', a.loads],
    ['Delays', a.delays.map((x) => `${x.signal}, ${x.message}, at ${x.receiver}: ${x.before} becomes ${x.after}`)],
    ['Software variables', a.mappings],
    ['Generated files', [
      ...a.headers.map((x) => `Header ${x}`),
      ...([['new', r.added], ['changed', r.changed], ['gone', r.removed]] as const).flatMap(([word, ids]) => (ids.length ? [`${plural(ids.length, 'requirement')} ${word}: ${ids.slice(0, 5).join(', ')}${ids.length > 5 ? ` and ${ids.length - 5} more` : ''}`] : [])),
    ]],
  ];
  return (
    <div className="inst-open">
      <h4>{title}</h4>
      {kinds.map(([what, lines]) => (lines.length === 0 ? <p key={what} className="muted">{what}: no change</p> : (
        <details key={what}>
          <summary>{what}: {lines.length}</summary>
          <ul className="edit-list">{lines.slice(0, MOST).map((x, i) => <li key={i}>{x}</li>)}</ul>
          {lines.length > MOST && <p className="muted">And {lines.length - MOST} more.</p>}
        </details>
      )))}
    </div>
  );
}
