import { useEffect, useId, useRef, useState } from 'react';
import { quickTitle } from '../../lib/addWords';
import { addDevice, deviceNameProblem } from '../../../core/deviceEdit';
import { plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import { Panel } from '../ui';
import { useChanged, useUnapplied } from '../Unapplied';
import { applied } from '../../lib/openEdits';
import { Editing } from '../readOnly/Editing';

/** Asks for the name of a new device and what hardware it is. */
export function NewDevice({ onCreated, onCancel }: { onCreated: (id: string) => void; onCancel: () => void }) {
  const { project, update } = useProject();
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [typeId, setTypeId] = useState('');
  // The problem is shown from the first attempt on, so that an empty form does not open with an error.
  const [tried, setTried] = useState(false);
  useUnapplied('device', quickTitle('an LRU'), useChanged([name, title, typeId]));
  const box = useRef<HTMLInputElement>(null);
  const uid = useId();
  useEffect(() => box.current?.focus(), []);
  const types = project.deviceTypes ?? [];
  const type = types.find((t) => t.id === typeId);
  const problem = deviceNameProblem(project, name);
  const shown = tried || name.trim() ? problem : undefined;
  return (
    <Panel title={quickTitle('an LRU')}>
      <form
        className="stack" aria-label={quickTitle('an LRU')} noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (problem) {
            setTried(true);
            box.current?.focus();
            return;
          }
          update((p) => addDevice(p, name, title, typeId || undefined));
          applied('device');
          onCreated(name.trim());
        }}
        onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onCancel(); }}
      >
        <Editing><div className="row" style={{ alignItems: 'flex-start', gap: 14 }}>
          <div className="field" style={{ flex: '1 1 180px' }}>
            <label className="field">
              <span>Name</span>
              <input ref={box} type="text" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!shown} aria-describedby={uid} />
            </label>
            <span id={uid} className={shown ? 'error' : 'muted'} style={{ fontSize: 13 }}>{shown ?? 'For example ADC-2. IDs of requirements keep this first name if you rename it later.'}</span>
          </div>
          <label className="field" style={{ flex: '1 1 180px' }}>
            <span>Title</span>
            <input type="text" autoComplete="off" placeholder="Air data computer" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="field" style={{ flex: '1 1 180px', minWidth: 0 }}>
            <span>LRU type</span>
            <select value={typeId} onChange={(e) => setTypeId(e.target.value)}>
              <option value="">None</option>
              {types.map((t) => <option key={t.id} value={t.id}>{t.name}{t.revision ? `, revision ${t.revision}` : ''}</option>)}
            </select>
          </label>
        </div></Editing>
        <p className="secondary" style={{ fontSize: 13 }}>
          {type ? `It gets the ${plural(type.ports.length, 'port')} of ${type.name}, none of them wired yet.`
            : types.length ? 'Without a type it starts with no ports, and what it can connect to is unknown.'
              : 'No part is described yet, so it starts with no ports. Better describe the LRU first, under Descriptions, and install it from there.'}
        </p>
        <div className="row">
          <Editing><button type="submit" className="btn primary">Create LRU</button></Editing>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </Panel>
  );
}
