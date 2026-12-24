import { labelOf } from '../lib/changeLines';
import { kindLabel, shownId, showValue, type ChangedItem, type ChangedRow } from '../lib/changes';
import { idsOf, ITEM_TONE, kindOfItem } from '../lib/replacedSignals';
import { Id } from './ui';
import './narrowRows.css';

const said = (r: ChangedRow) => (!r.shared ? labelOf(r) : r.before === undefined || r.after === undefined ? `${r.field}: ${showValue(r.before ?? r.after)}` : `${r.field}: ${showValue(r.before)} becomes ${showValue(r.after)}`);

/** What differs between two versions of the design, one record to a line. */
export function ComparedItems({ items }: { items: ChangedItem[] }) {
  return (
    <div className="nr">
      <table className="t" role="table">
        <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader" style={{ width: '40%' }}>Item</th><th scope="col" role="columnheader" style={{ width: '18%' }}>Change</th><th scope="col" role="columnheader">Fields</th></tr></thead>
        <tbody role="rowgroup">
          {items.map((r) => (
            <tr role="row" key={r.key}>
              <th scope="row" role="rowheader" className="nr-name"><div>{r.name}</div><div className="muted" style={{ fontWeight: 400 }}>{kindLabel(r.collection)}{shownId(r) && <> <Id>{idsOf(r)}</Id></>}</div></th>
              <td role="cell" className="nr-state"><span className={ITEM_TONE[kindOfItem(r)]}>{kindOfItem(r)}</span></td>
              <td role="cell" className="nr-text">{r.rows.slice(0, 4).map(said).join(r.rows.some((x) => x.shared) ? '; ' : ', ')}{r.rows.length > 4 ? ` and ${r.rows.length - 4} more` : ''}</td>
            </tr>
          ))}
          {!items.length && <tr role="row"><td role="cell" colSpan={3} className="muted">No differences.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
