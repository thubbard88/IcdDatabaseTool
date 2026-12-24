import { fieldOf, kindLabel, type ChangedItem } from '../lib/changes';
import { Id } from './ui';

const CHANGE_TONE = { added: 'ok', removed: 'error', modified: 'warn' } as const;

/** What differs between two versions of the design, one record to a line. */
export function ComparedItems({ items }: { items: ChangedItem[] }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="t" style={{ minWidth: 560 }}>
        <thead><tr><th scope="col" style={{ width: '40%' }}>Item</th><th scope="col" style={{ width: '18%' }}>Change</th><th scope="col">Fields</th></tr></thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.key}>
              <th scope="row"><div>{r.name}</div><div className="muted" style={{ fontWeight: 400 }}>{kindLabel(r.collection)} <Id>{r.label}</Id></div></th>
              <td><span className={CHANGE_TONE[r.kind]}>{r.kind}</span></td>
              <td>{r.changes.slice(0, 4).map(fieldOf).join(', ')}{r.changes.length > 4 ? ` and ${r.changes.length - 4} more` : ''}</td>
            </tr>
          ))}
          {!items.length && <tr><td colSpan={3} className="muted">No differences.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
