import type { KeyboardEvent } from 'react';
import { codeEntries } from '../../../core/frames';
import { entryOf, offsetText, rateText, scaleText, type FrameItem } from '../../../core/fieldDetails';
import { itemName, itemSignals } from '../../lib/frameSelection';
import { overlaps } from '../../../core/layout';
import { list, signalById } from '../../../core/routing';
import { shade } from '../../lib/shade';
import { useProject } from '../../model/store';
import type { Layout } from '../../../core/model/types';

const KIND = { signal: 'Signal', protocol: 'Protocol field', spare: 'Spare', unplaced: 'Signal' };
const Unknown = () => <span className="warn">Unknown</span>;

/** Every field and spare run in order of position: the same choices as the map, as text. */
export function FieldTable({ layout, items, selected, onSelect, label }: {
  layout?: Layout; items: FrameItem[]; selected?: string; onSelect: (x: FrameItem) => void; label: string;
}) {
  const { project: p } = useProject();
  const clashes = layout ? overlaps(layout) : [];
  const unit = layout?.unit ?? 'bit';

  const move = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const to = { ArrowUp: i - 1, ArrowDown: i + 1 }[e.key];
    if (to === undefined || !items[to]) return;
    e.preventDefault();
    onSelect(items[to]);
    e.currentTarget.closest('tbody')?.querySelectorAll<HTMLElement>('.frame-name')[to]?.focus();
  };

  const cells = (x: FrameItem) => {
    if (x.kind === 'spare') return { scale: 'Unassigned', offset: '—', rate: '—' };
    const ids = itemSignals(x);
    const signals = ids.map((id) => signalById(p, id));
    const rate = ids.length ? [...new Set(signals.map(rateText))] : ['—'];
    const required = rate.includes(undefined) ? undefined : rate.join(', ');
    // Several signals in one field have a scale each; the inspector shows them one at a time.
    if (ids.length > 1) return { scale: `${ids.length} signals`, offset: '—', rate: required };
    if (x.kind === 'unplaced') return { scale: undefined, offset: undefined, rate: required };
    const c = entryOf(layout, x, ids[0]);
    if (x.kind === 'protocol' && codeEntries(x.field).length === 0) return { scale: '—', offset: '—', rate: '—' };
    return { scale: scaleText(c, signals[0]), offset: offsetText(c, signals[0]), rate: required };
  };
  const problems = (x: FrameItem): string[] => {
    if (!layout || (x.kind !== 'signal' && x.kind !== 'protocol')) return [];
    const others = clashes.flatMap(([a, b]) => (a === x.field ? [b.name] : b === x.field ? [a.name] : []));
    return [
      ...(others.length ? [`Overlaps ${list(others)}`] : []),
      ...(x.start < 0 || x.start + x.len > layout.total ? ['Outside the frame'] : []),
    ];
  };

  return (
    <div role="group" aria-label={label} className="scroll-x frame-table">
      <table className="t">
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col" className="num">Start ({unit})</th>
            <th scope="col" className="num">Width ({unit}s)</th>
            <th scope="col">Scale</th>
            <th scope="col">Offset</th>
            <th scope="col">Required rate</th>
            <th scope="col">Kind</th>
          </tr>
        </thead>
        <tbody>
          {items.map((x, i) => {
            const c = cells(x);
            const on = x.key === selected;
            return (
              <tr key={x.key + i} className={on ? 'selected' : undefined} onClick={() => onSelect(x)}>
                <th scope="row">
                  <button type="button" className="frame-name" aria-pressed={on} onKeyDown={(e) => move(e, i)}>
                    <span aria-hidden="true" className={`frame-swatch ${x.kind}`} style={'field' in x ? { backgroundColor: shade(x.field.color) } : undefined} />
                    {itemName(p, x)}
                  </button>
                  {on && <span className="frame-state">Selected</span>}
                </th>
                {x.kind === 'unplaced'
                  ? <td colSpan={2} className="warn">Not placed</td>
                  : <><td className="num">{x.start + (layout?.origin ?? 0)}</td><td className="num">{x.len}</td></>}
                <td>{c.scale ?? <Unknown />}</td>
                <td>{c.offset ?? <Unknown />}</td>
                <td>{c.rate ?? <Unknown />}</td>
                <td>{KIND[x.kind]}{problems(x).map((t) => <div key={t} className="error">{t}</div>)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
