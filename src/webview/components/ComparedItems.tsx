import { labelOf, linesOf } from '../../core/changeLines';
import type { NameOf } from '../../core/fieldWords';
import { kindLabel, shownId, showValue, type ChangedItem, type ChangedRow } from '../../core/changes';
import { idsOf, ITEM_TONE, kindOfItem } from '../../core/replacedSignals';
import { Id } from './ui';
import './narrowRows.css';

const said = (r: ChangedRow) => (!r.shared ? labelOf(r) : r.before === undefined || r.after === undefined ? `${r.field}: ${showValue(r.before ?? r.after)}` : `${r.field}: ${showValue(r.before)} becomes ${showValue(r.after)}`);

/** A record that a row holds as a whole has its fields by name, before and after, in the words of the Changes screen. */
const isRecord = (r: ChangedRow) => !!r.shared && [r.before, r.after].some((v) => typeof v === 'object' && v !== null);
const fields = (r: ChangedRow, nameOf?: NameOf) => linesOf(r, nameOf).map((l) => [l.label, ...(['before', 'after'] as const).map((side) => {
  const text = l[side] ?? '(none)';
  return `${side === 'before' ? 'Before' : 'After'}:${text.includes('\n') ? '\n' : ' '}${text}`;
})].join('\n')).join('\n');

function RowsSaid({ rows, nameOf }: { rows: ChangedRow[]; nameOf?: NameOf }) {
  const shown = rows.slice(0, 4);
  const more = rows.length > 4 ? ` and ${rows.length - 4} more` : '';
  if (!rows.some(isRecord)) return <>{shown.map(said).join(rows.some((x) => x.shared) ? '; ' : ', ')}{more}</>;
  return <>{shown.map((r) => <div key={r.key} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{isRecord(r) ? fields(r, nameOf) : said(r)}</div>)}{more}</>;
}

/** What differs between two versions of the design, one record to a line. */
export function ComparedItems({ items, nameOf }: { items: ChangedItem[]; /** What IDs in the fields are called. */ nameOf?: NameOf }) {
  return (
    <div className="nr">
      <table className="t" role="table">
        <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader" style={{ width: '40%' }}>Item</th><th scope="col" role="columnheader" style={{ width: '18%' }}>Change</th><th scope="col" role="columnheader">Fields</th></tr></thead>
        <tbody role="rowgroup">
          {items.map((r) => (
            <tr role="row" key={r.key}>
              <th scope="row" role="rowheader" className="nr-name"><div>{r.name}</div><div className="muted" style={{ fontWeight: 400 }}>{kindLabel(r.collection)}{shownId(r) && <> <Id>{idsOf(r)}</Id></>}</div></th>
              <td role="cell" className="nr-state"><span className={ITEM_TONE[kindOfItem(r)]}>{kindOfItem(r)}</span></td>
              <td role="cell" className="nr-text"><RowsSaid rows={r.rows} nameOf={nameOf} /></td>
            </tr>
          ))}
          {!items.length && <tr role="row"><td role="cell" colSpan={3} className="muted">No differences.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
