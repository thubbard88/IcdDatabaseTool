import { chainOf, type LibraryPackage } from '../../../core/library/package';
import { list, plural } from '../../../core/routing';

/** Names shown in one group. The rest are counted. */
const MOST = 200;

/** The revision a package is for, and everything it depends on, before it is compared row by row. */
export function PackageScope({ pack }: { pack: LibraryPackage }) {
  const { content: c } = pack;
  const revisions = c.interfaces.flatMap((x) => x.revisions);
  const main = revisions.find((r) => r.id === pack.package.interface);
  const from = main ? chainOf(revisions, main.id).slice(0, -1).map((r) => r.label) : [];
  const groups: [one: string, many: string, ids: string[]][] = [
    ['message definition revision', 'message definition revisions', c.definitions.flatMap((x) => x.revisions.map((r) => r.id))],
    ['signal', 'signals', c.signals.map((s) => s.id)],
    ['LRU type', 'LRU types', c.deviceTypes.map((t) => t.id)],
    ['bus type', 'bus types', c.busTypes.map((t) => t.name)],
    ['earlier revision of the description', 'earlier revisions of the description', revisions.map((r) => r.id)],
  ];
  const known = new Set(groups.flatMap(([, , ids]) => ids));
  groups.push(['record that is not in the file', 'records that are not in the file', pack.dependencies.map((x) => x.id).filter((id) => !known.has(id))]);
  return (
    <div>
      {main && <p>Revision {main.label} of {main.name}, released {main.released.date || 'on a date the file does not give'}{from.length ? `, made from ${list(from)}` : ''}. It sends {main.outputs.length ? plural(main.outputs.length, 'message') : 'no message'} and {main.inputs.length ? `has ${plural(main.inputs.length, 'need')}` : 'needs nothing'}.</p>}
      {pack.dependencies.length === 0 ? <p className="muted">It depends on nothing else.</p> : (
        <div role="group" aria-label="What it depends on">
          <p>It depends on, and brings along:</p>
          {groups.map(([one, many, ids]) => {
            const mine = pack.dependencies.filter((x) => ids.includes(x.id));
            return mine.length > 0 && (
              <details key={one}>
                <summary>{plural(mine.length, one, many)}</summary>
                <ul className="as-list" style={{ overflowWrap: 'anywhere' }}>{mine.slice(0, MOST).map((x) => <li key={x.id}>{x.name}</li>)}{mine.length > MOST && <li>And {mine.length - MOST} more.</li>}</ul>
              </details>
            );
          })}
        </div>
      )}
    </div>
  );
}
