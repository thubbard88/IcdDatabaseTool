import { useMemo, useState } from 'react';
import { written } from '../../lib/bindings/fill';
import { rowText } from '../../lib/bindings/rows';
import { refusedNames, suggestions, type Suggestions } from '../../lib/bindings/suggest';
import { plural } from '../../lib/routing';
import { useProject } from '../../model/store';
import { useShown, what, type FillOf } from './fillParts';

/** What of the suggestions is made: the chosen name of each row that is ticked and not refused. */
function picked(s: Suggestions, choice: Record<string, number>, off: Record<string, boolean>) {
  const rows = s.rows.map((x) => ({ ...x, at: x.candidates[choice[x.row.key]] ? choice[x.row.key] : 0 }));
  const chosen = rows.filter((x) => !off[x.row.key]).map((x) => x.candidates[x.at]);
  const refused = refusedNames(s, chosen);
  return { rows, refused, made: chosen.filter((x) => !refused.has(x.row.key)) };
}

/** Fill many, with suggestions: each with its reason. */
export function Suggest({ column, device, onDone }: FillOf) {
  const { project, update } = useProject();
  const s = useMemo(() => suggestions(project, column, device), [project, column, device]);
  const [choice, setChoice] = useState<Record<string, number>>({});
  const [off, setOff] = useState<Record<string, boolean>>({});
  const { rows, refused, made } = picked(s, choice, off);
  const box = useShown<HTMLElement>();
  const apply = () => {
    const { done } = written(project, column, made);
    update((p) => written(p, column, picked(suggestions(p, column, device), choice, off).made).project);
    onDone(`Made ${plural(done, 'variable')} of ${column.name} at ${device}. Undo takes ${done === 1 ? 'it' : 'them all'} back.`);
  };
  return (
    <section ref={box} tabIndex={-1} className="stack bd-csv" aria-label="Suggested bindings">
      <p role="status" style={{ margin: 0 }}>
        {rows.length ? `${plural(made.length, 'variable')} to make` : `No value of ${device} is without a name in ${column.name} that one can be proposed for`}
        {refused.size > 0 && `, ${plural(refused.size, 'name')} refused`}{s.none.length > 0 && `, ${s.none.length} without a suggestion`}. Nothing is changed yet.
      </p>
      {rows.length > 0 && (
        <div className="scroll-x bd-csv-list">
          <table className="t" aria-label="Suggested names">
            <thead><tr><th scope="col">Make</th><th scope="col">Signal</th><th scope="col">Name and why</th></tr></thead>
            <tbody>
              {rows.map(({ row, where, example, candidates, at }) => {
                const x = candidates[at];
                const called = rowText(row) + (where ? ` by ${where}` : '');
                const why = refused.get(row.key);
                return (
                  <tr key={row.key}>
                    <td><input type="checkbox" aria-label={`Make ${called}`} checked={!off[row.key]} onChange={(e) => setOff({ ...off, [row.key]: !e.target.checked })} /></td>
                    <th scope="row">{rowText(row)}{where && <div className="muted">{where}</div>}</th>
                    <td>
                      {candidates.length > 1
                        ? <select className="mono" aria-label={`Name for ${called}`} value={at} onChange={(e) => setChoice({ ...choice, [row.key]: Number(e.target.value) })}>{candidates.map((c, i) => <option key={c.path} value={i}>{c.path}</option>)}</select>
                        : <span className="mono">{x.path}</span>}
                      <div className="muted">{x.why}{what(x) && ` ${what(x)}.`}</div>
                      {example && <div className="muted">For example, {example}</div>}
                      {why && <div className="error">Refused: {why}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {s.none.length > 0 && <ul aria-label="Without a suggestion">{s.none.map((x, i) => <li key={i}>{x.what}: {x.why}</li>)}</ul>}
      <div className="row">
        <button type="button" className={'btn' + (made.length ? ' primary' : '')} disabled={!made.length} onClick={apply}>Apply {made.length ? plural(made.length, 'variable') : ''}</button>
        <button type="button" className="btn" onClick={() => onDone()}>Cancel</button>
      </div>
    </section>
  );
}
