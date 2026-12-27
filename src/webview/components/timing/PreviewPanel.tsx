import { useEffect, useRef } from 'react';
import type { Preview } from '../../../core/timingCandidate';
import { Go } from '../../lib/router';
import { Panel } from '../ui';
import { AffectedTable } from './CompareTable';
import { Editing } from '../readOnly/Editing';

/** What Apply would change, before it changes anything. */
export function PreviewPanel({ preview, stale, onApply, onRecalculate, onCancel }: { preview: Preview; stale: boolean; onApply: () => void; onRecalculate: () => void; onCancel: () => void }) {
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => top.current?.focus(), []);
  const { changes, lrus, signals, loads, sharing, affected, blocking, cautions } = preview;
  return (
    <Panel title="Preview of changes" note="Nothing has been changed yet">
      <div className="tl-preview" ref={top} tabIndex={-1} role="group" aria-label="Preview of changes">
        {stale && (
          <div className="callout warn" role="alert">
            The project has changed since this preview was calculated, so it cannot be applied. Recalculate it to see the effect on the project as it is now.
          </div>
        )}
        <div className="scroll-x">
          <table className="t" aria-label="Changed records" style={{ minWidth: 480 }}>
            <thead><tr><th scope="col">Record</th><th scope="col">Value</th><th scope="col">Now</th><th scope="col">Proposed</th></tr></thead>
            <tbody>{changes.map((c) => <tr key={c.record + c.field}><th scope="row">{c.record}</th><td>{c.field}</td><td>{c.before}</td><td>{c.after}</td></tr>)}</tbody>
          </table>
        </div>
        <p className="tl-note"><strong>LRUs affected:</strong> {lrus.join(', ')}</p>
        <p className="tl-note"><strong>Signals affected:</strong> {signals.join(', ')}</p>
        <p className="tl-note"><strong>Bus load:</strong> {loads.length ? loads.map((l) => `${l.bus} ${l.before} to ${l.after}, ceiling ${l.ceiling}`).join('; ') : 'No change'}</p>
        {sharing.length > 0 && (
          <div>
            <h3>Other messages that share this receiver setting</h3>
            <ul className="tl-list">
              {sharing.map((m) => <li key={m.messageId}><Go to="messages" param={m.messageId}>{m.name}</Go>{m.buses.length ? ` on ${m.buses.join(', ')}` : ', not reached on any bus'}: {m.signals.join(', ') || 'no signals'}</li>)}
            </ul>
          </div>
        )}
        {blocking.length > 0 && (
          <div className="callout error">
            <strong>This candidate cannot be applied</strong>
            <ul className="tl-list">{blocking.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        )}
        {cautions.length > 0 && (
          <div className="callout warn">
            <strong>To weigh before applying</strong>
            <ul className="tl-list">{cautions.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        )}
        {affected.length > 0 && <div><h3>Paths affected</h3><AffectedTable rows={affected} caption="Paths affected by the preview" /></div>}
        <div className="row">
          <Editing><button type="button" className="btn primary" disabled={stale || blocking.length > 0} onClick={onApply}>Apply</button></Editing>
          {stale && <button type="button" className="btn" onClick={onRecalculate}>Recalculate</button>}
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <span className="muted" style={{ fontSize: 13 }}>Applies as one edit. One Undo takes it back, and nothing is saved until you press Save.</span>
        </div>
      </div>
    </Panel>
  );
}
