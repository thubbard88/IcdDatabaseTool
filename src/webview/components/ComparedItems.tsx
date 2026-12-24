import { labelOf } from '../lib/changeLines';
import { kindLabel, shownId, showValue, type ChangedItem, type ChangedRow } from '../lib/changes';
import { Id } from './ui';

const said = (r: ChangedRow) => (!r.shared ? labelOf(r) : r.before === undefined || r.after === undefined ? `${r.field}: ${showValue(r.before ?? r.after)}` : `${r.field}: ${showValue(r.before)} becomes ${showValue(r.after)}`);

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
              <th scope="row"><div>{r.name}</div><div className="muted" style={{ fontWeight: 400 }}>{kindLabel(r.collection)}{shownId(r) && <> <Id>{shownId(r)}</Id></>}</div></th>
              <td><span className={CHANGE_TONE[r.kind]}>{r.kind}</span></td>
              <td>{r.rows.slice(0, 4).map(said).join(r.rows.some((x) => x.shared) ? '; ' : ', ')}{r.rows.length > 4 ? ` and ${r.rows.length - 4} more` : ''}</td>
            </tr>
          ))}
          {!items.length && <tr><td colSpan={3} className="muted">No differences.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
