import { useState } from 'react';
import { runsText } from '../../lib/bindings/configurations';
import { useProject } from '../../model/store';
import { ConfigurationEditor } from './ConfigurationEditor';
import { useConfiguration } from './useConfiguration';

/** In the head of Signal bindings: which configuration the page shows, what the LRU runs as in it, and the editor. */
export function ConfigurationPicker({ device }: { device: string }) {
  const { project } = useProject();
  const [chosen, choose] = useConfiguration();
  const [editing, setEditing] = useState(false);
  const lru = project.devices.find((d) => d.id === device);
  return (
    <div className="bd-config">
      <div className="row">
        <label className="field">
          <span>Configuration</span>
          <select value={chosen?.id ?? ''} onChange={(e) => choose(e.target.value)}>
            <option value="">None chosen</option>
            {(project.configurations ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <button type="button" className="btn" aria-haspopup="dialog" onClick={() => setEditing(true)}>Edit configurations</button>
      </div>
      <p role="status" className="muted">
        {!chosen ? 'Choose or make a configuration' : lru ? runsText(project, chosen, { id: lru.uid ?? lru.id, name: lru.id }) : ''}
      </p>
      {editing && <ConfigurationEditor onClose={() => setEditing(false)} />}
    </div>
  );
}
