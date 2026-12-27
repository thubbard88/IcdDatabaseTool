import { runsText } from '../../../core/bindings/configurations';
import { useProject } from '../../model/store';
import { ConfigurationEditor } from './ConfigurationEditor';
import { useConfiguration } from './useConfiguration';
import { Editing } from '../readOnly/Editing';

/** In the head of Signal bindings, and on End to end: which configuration the page shows, what the LRU runs as in it, and the editor. */
export function ConfigurationPicker({ device, editing, onEditing }: {
  /** Says what this LRU runs as. Without it, nothing is said once one is chosen. */
  device?: string;
  /** Without `onEditing`, configurations are only chosen here. */
  editing?: boolean; onEditing?: (open: boolean) => void;
}) {
  const { project } = useProject();
  const [chosen, choose] = useConfiguration();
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
        {onEditing && <Editing><button type="button" className="btn" aria-haspopup="dialog" onClick={() => onEditing(true)}>Edit configurations</button></Editing>}
      </div>
      <p role="status" className="muted">
        {!chosen ? 'Choose or make a configuration' : lru ? runsText(project, chosen, { id: lru.uid ?? lru.id, name: lru.id }) : ''}
      </p>
      {editing && <Editing><ConfigurationEditor onClose={() => onEditing?.(false)} /></Editing>}
    </div>
  );
}
