import { channelsOf } from '../../../core/analogPolicy';
import { codeSpan } from '../../../core/encoding';
import { frameAddress, frameName, frameWord, placeOf } from '../../../core/frames';
import { busByName, signalById } from '../../../core/lookup';
import type { ReceiveRow } from '../../../core/receives';
import { Go } from '../../lib/router';
import type { Project, Realization } from '../../../core/model/types';

/** Where a signal is on one path, and how often it comes: "bits 0–15, frame 0x18F" and "50 Hz". */
function places(p: Project, r: Realization, id: string, onChange?: boolean): { where: string; rate: string }[] {
  if (channelsOf(p, r).some((c) => c.signalId === id)) return [{ where: `a channel of ${r.bus}`, rate: 'continuous' }];
  const bus = busByName(p, r.bus);
  return r.frames.flatMap((f) => {
    const at = placeOf(f.layout, id);
    if (!at) return [];
    const [{ start, width }] = [codeSpan(f.layout!, at.field, at.code ?? { name: '', value: '', raw: '' })];
    const bits = width > 1 ? `bits ${start}–${start + width - 1}` : `bit ${start}`;
    const frame = frameName(bus, f) || `${frameWord(bus)} ${frameAddress(bus, f) ?? ''}`.trim();
    return [{ where: r.frames.length > 1 ? `${bits}, ${frame}` : bits, rate: onChange ? 'on change' : f.rateHz > 0 ? `${f.rateHz} Hz` : 'not stated' }];
  });
}

/** The signals that a message brings over one path. */
export function BroughtSignals({ project, row }: { project: Project; row: ReceiveRow }) {
  return (
    <table className="t" role="table" aria-label={`Signals of ${row.name}${row.bus ? ` on ${row.bus}` : ''}`}>
      <thead role="rowgroup"><tr role="row">{['Signal', 'Type, unit, limit', 'Where it is', 'Sent at'].map((h) => <th key={h} scope="col" role="columnheader">{h}</th>)}</tr></thead>
      <tbody role="rowgroup">
        {[...new Set(row.message.signalIds)].map((id) => {
          const s = signalById(project, id);
          const at = row.realization ? places(project, row.realization, id, s?.onChange) : [];
          return (
            <tr key={id} role="row">
              <th scope="row" role="rowheader"><Go to="signals" param={id}>{s?.name ?? id}</Go></th>
              <td role="cell" data-label="Type, unit, limit">{s ? [s.type, s.unit, s.endToEndMs === undefined ? undefined : `${s.endToEndMs} ms`].filter(Boolean).join(' · ') || <span className="warn">Not stated</span> : <span className="error">Does not exist</span>}</td>
              <td role="cell" data-label="Where it is">{at.length ? at.map((x, i) => <div key={i}>{x.where}</div>) : <span className="warn">No bits</span>}</td>
              <td role="cell" data-label="Sent at">{at.length ? at.map((x, i) => <div key={i}>{x.rate}</div>) : <span className="muted">Not sent</span>}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
