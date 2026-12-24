import { useEffect, useRef } from 'react';
import { deviceUses, removeDevice } from '../../lib/deviceEdit';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';

/** Asks before a device is deleted, or says what still refers to it. */
export function DeleteDevice({ id, onDeleted, onCancel }: { id: string; onDeleted: () => void; onCancel: () => void }) {
  const { project, update } = useProject();
  const keep = useRef<HTMLButtonElement>(null);
  // The safe answer has the focus, so Enter pressed once too often deletes nothing.
  useEffect(() => keep.current?.focus(), []);
  const uses = deviceUses(project, id);
  return (
    <div
      className="callout warn stack" role="alertdialog" aria-labelledby="device-delete-title" aria-describedby="device-delete-text"
      onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
    >
      <h2 id="device-delete-title">{uses.length ? `${id} cannot be deleted yet` : `Delete ${id}?`}</h2>
      <div id="device-delete-text">
        {uses.length === 0 ? <p>Nothing refers to it. Its identity, power, sampling, unwired ports and empty connectors go with it.</p> : (
          <>
            <p>These still refer to it. Change them first:</p>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              {uses.map((u) => <li key={u.text}><Go to={u.screen} param={u.param}>{u.text}</Go></li>)}
            </ul>
          </>
        )}
      </div>
      <div className="row">
        {uses.length === 0 && <button type="button" className="btn danger" onClick={() => { update((p) => removeDevice(p, id)); onDeleted(); }}>Confirm delete</button>}
        <button ref={keep} type="button" className="btn" onClick={onCancel}>{uses.length ? 'Close' : 'Keep it'}</button>
      </div>
    </div>
  );
}
