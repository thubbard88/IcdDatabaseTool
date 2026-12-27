import { useEffect, useMemo, useRef } from 'react';
import { readCsv } from '../../../core/bindings/csv';
import { signalById } from '../../../core/lookup';
import { useProject } from '../../model/store';

const SHOWN = 200;
const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** What a CSV file would do, before it does it. Read again from the project as it is now, so that it never goes stale. */
export function CsvPreview({ device, only, name, text, onDone }: { device: string; only?: string; name: string; text: string; onDone: (said?: string) => void }) {
  const { project, update } = useProject();
  const read = useMemo(() => readCsv(project, device, text, only), [project, device, text, only]);
  const { changes, refused } = read;
  // A row of an earlier file can change two targets, and is listed for each.
  const rows = new Set(changes.map((c) => c.row)).size;
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: 'nearest' });
    box.current?.focus();
  }, [text]);
  const apply = () => {
    update((p) => readCsv(p, device, text, only).project);
    onDone(`Applied ${count(rows, 'changed row')} of ${name}${refused.length ? `, ${refused.length} refused` : ''}. Save to keep them.`);
  };
  return (
    <section ref={box} tabIndex={-1} className="stack bd-csv" aria-label="CSV import preview">
      <p role="status">
        <b>{name}</b>: {changes.length ? `${count(rows, 'row')} would change something` : 'nothing would change'}
        {refused.length > 0 && `, ${count(refused.length, 'row')} cannot be applied`}. Nothing is changed yet.
      </p>
      {read.note && <p>{read.note}</p>}
      {refused.length > 0 && (
        <div className="scroll-x bd-csv-list">
          <table className="t" aria-label="Rows that cannot be applied">
            <thead><tr><th scope="col">Row</th><th scope="col">Why</th></tr></thead>
            <tbody>{refused.slice(0, SHOWN).map((r) => <tr key={r.row}><th scope="row">{r.row}</th><td className="error">{r.why}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      {changes.length > 0 && (
        <div className="scroll-x bd-csv-list">
          <table className="t" aria-label="Changes of the file">
            <thead><tr><th scope="col">Row</th><th scope="col">LRU</th><th scope="col">Signal</th><th scope="col">Path</th><th scope="col">Endpoint</th><th scope="col">Change</th></tr></thead>
            <tbody>
              {changes.slice(0, SHOWN).map((c) => (
                <tr key={`${c.row} ${c.target}`}>
                  <th scope="row">{c.row}</th>
                  <td>{c.lru}</td>
                  <td>{signalById(project, c.signalId)?.name ?? c.signalId}{c.source && <span className="muted"> from {c.source}</span>}</td>
                  <td>{c.where}</td>
                  <td>{c.target}</td>
                  <td>{c.fields.map((f) => <div key={f.field}>{f.field}: <span className="mono">{f.was || 'empty'}</span> → <span className="mono">{f.now || 'empty'}</span></div>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {Math.max(changes.length, refused.length) > SHOWN && <p className="muted">The first {SHOWN} of each are listed.</p>}
      <div className="row">
        <button type="button" className={'btn' + (changes.length ? ' primary' : '')} disabled={!changes.length} onClick={apply}>Apply {changes.length ? count(rows, 'row') : ''}</button>
        <button type="button" className="btn" onClick={() => onDone()}>Cancel</button>
      </div>
    </section>
  );
}
