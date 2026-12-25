import { useEffect, useRef, useState } from 'react';
import { deleteType, fillFromWiring, installType, nextTypeId, routeChanges, saveType, typeImpact } from '../../lib/interfaces';
import { deviceById, list, plural } from '../../lib/routing';
import { useProject } from '../../model/store';
import type { DeviceType } from '../../model/types';
import { Go } from '../../lib/router';
import { leaving } from '../../lib/openEdits';
import { Panel } from '../ui';
import { PortTable, readType, rowOf } from './PortTable';
import { RouteChanges } from './RouteChanges';
import { useChanged, useUnapplied } from '../Unapplied';

/** A type being edited. Kept on screen only, until it is applied. */
export interface TypeDraft {
  type: DeviceType;
  /** Device to make an installation of it, for a type defined from that device. */
  device?: string;
  /** Said above the form. */
  note?: string;
}

/** Installations named in a row. */
const NAMED = 8;

export function TypePanel({ draft, onDraft: put }: { draft: TypeDraft | undefined; onDraft: (d: TypeDraft | undefined) => void }) {
  const { project, update } = useProject();
  const types = project.deviceTypes ?? [];
  /** Another draft takes the place of the one that is open. */
  const onDraft = (d: TypeDraft) => { if (d.type.id !== draft?.type.id) leaving(() => put(d), 'type'); };
  const copy = (t: DeviceType) => onDraft({ type: { ...t, id: nextTypeId(project), revision: '' }, note: `A copy of ${t.name}. Give it its own revision. No LRU uses it until you choose it for one.` });
  return (
    <Panel title="LRU types" note="Hardware, defined once and installed as often as needed" actions={<button type="button" className="btn" onClick={() => onDraft({ type: { id: nextTypeId(project), name: '', ports: [] } })}>New LRU type</button>}>
      <p className="secondary" style={{ fontSize: 13, marginBottom: 12, maxWidth: 760 }}>An LRU type describes a kind of hardware and what its ports can do, once for every LRU of that type: it is not a connection between LRUs.</p>
      {types.length === 0 && !draft && <p className="muted" style={{ fontSize: 13 }}>No types yet. Define one from an LRU’s ports, or start a new one.</p>}
      {types.length > 0 && (
        <div className="scroll-x">
          <table className="t" aria-label="LRU types" style={{ minWidth: 640 }}>
            <thead><tr><th scope="col">Type</th><th scope="col">Part number</th><th scope="col">Revision</th><th scope="col">Ports</th><th scope="col">Installed as</th><th scope="col">Actions</th></tr></thead>
            <tbody>
              {types.map((t) => {
                const used = project.devices.filter((d) => d.typeId === t.id).map((d) => d.id);
                return (
                  <tr key={t.id}>
                    <th scope="row">{t.name}<div className="mono muted">{t.id}</div></th>
                    <td>{t.partNumber || 'Not set'}</td><td>{t.revision || 'Not set'}</td><td>{t.ports.length}</td><td>{used.length > NAMED ? `${used.slice(0, NAMED).join(', ')} and ${used.length - NAMED} more` : list(used) || 'None'}</td>
                    <td>
                      <div className="row">
                        <button type="button" className="btn" aria-label={`Edit ${t.name}`} onClick={() => onDraft({ type: t })}>Edit</button>
                        <button type="button" className="btn" aria-label={`Copy ${t.name}`} onClick={() => copy(t)}>Copy</button>
                        {!used.length && <button type="button" className="btn danger" aria-label={`Delete ${t.name}`} onClick={() => update((p) => deleteType(p, t.id))}>Delete</button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {draft && <TypeEditor key={draft.type.id} draft={draft} onClose={() => put(undefined)} />}
    </Panel>
  );
}

/** The editor of one type, on the page of an LRU. The list of all types is on the Device catalogue. */
export function OneTypePanel({ draft, onClose }: { draft: TypeDraft; onClose: () => void }) {
  const { project } = useProject();
  const before = project.deviceTypes?.find((t) => t.id === draft.type.id);
  const used = project.devices.filter((d) => d.typeId === draft.type.id).map((d) => d.id);
  const named = used.length > NAMED ? `${used.slice(0, NAMED).join(', ')} and ${used.length - NAMED} more` : list(used);
  return (
    <Panel title={before ? `LRU type (hardware): ${before.name}` : 'New LRU type (hardware)'} actions={<Go to="devices" target={{ show: 'types' }} style={{ fontSize: 13 }}>All LRU types</Go>}>
      <p className="secondary" style={{ fontSize: 13 }}>
        {before ? `This describes the hardware, not one LRU. A change here reaches ${used.length ? `${plural(used.length, 'LRU')}: ${named}` : 'no LRU, as none is of this type'}.` : `This describes the hardware${draft.device ? ` of ${draft.device}. Other LRUs with the same hardware can use it later` : ''}.`}
      </p>
      <TypeEditor key={draft.type.id} draft={draft} onClose={onClose} />
    </Panel>
  );
}

export function TypeEditor({ draft, onClose, onApplied }: { draft: TypeDraft; onClose: () => void; /** Told the type that was applied, before the form closes. */ onApplied?: (id: string) => void }) {
  const { project, update } = useProject();
  const before = project.deviceTypes?.find((t) => t.id === draft.type.id);
  const [head, setHead] = useState(draft.type);
  const [rows, setRows] = useState(() => draft.type.ports.map((x) => rowOf(x, !!before)));
  useUnapplied('type', before ? `Edit ${before.name}` : 'New LRU type', useChanged([head, rows]));
  const [reviewing, setReviewing] = useState(false);
  const [tried, setTried] = useState(false);
  // The form opens below what was pressed, so take the focus, and with it the view, there.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.querySelector('input')?.focus(), []);
  const { type, problems } = readType(head, rows);
  const forDevice = draft.device ? deviceById(project, draft.device) : undefined;

  const result = (p: typeof project) => (forDevice ? installType(saveType(p, type), forDevice.id, type.id) : saveType(p, type));
  const impact = reviewing && !problems.length ? typeImpact(project, type) : undefined;
  const fill = () => {
    if (problems.length) return setTried(true);
    setReviewing(false);
    const filled = fillFromWiring(project, type, forDevice ? [forDevice] : []);
    setRows(rows.map((r, i) => ({ ...rowOf(filled.ports[i], r.stored), key: r.key })));
  };
  const field = (label: string, key: 'name' | 'manufacturer' | 'partNumber' | 'revision') => (
    <label className="field"><span>{label}</span><input value={head[key] ?? ''} onChange={(e) => { setReviewing(false); setHead({ ...head, [key]: e.target.value }); }} /></label>
  );

  return (
    <form ref={form} className="callout" aria-label={before ? `Edit ${before.name}` : 'New LRU type'} style={{ marginTop: 14 }} onSubmit={(e) => { e.preventDefault(); setTried(true); setReviewing(!problems.length); }}>
      {draft.note && <p className="secondary" style={{ marginBottom: 10 }}>{draft.note}</p>}
      <div className="row" style={{ alignItems: 'flex-end' }}>{field('Name', 'name')}{field('Manufacturer', 'manufacturer')}{field('Part number', 'partNumber')}{field('Revision', 'revision')}</div>
      <PortTable rows={rows} onRows={(next) => { setReviewing(false); setRows(next); }} />
      {tried && problems.length > 0 && <div className="error" role="alert" style={{ marginTop: 8 }}>{problems.map((x) => <p key={x}>{x}</p>)}</div>}
      <div className="row" style={{ marginTop: 10 }}>
        <button type="button" className="btn" onClick={() => { setReviewing(false); setRows([...rows, rowOf({ id: '', protocol: 'CAN' }, false)]); }}>Add port</button>
        <button type="button" className="btn" onClick={fill}>Fill blanks from current wiring</button>
        <button type="submit" className="btn primary">Preview changes</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
      {impact && (
        <div role="group" aria-label="Effect of the change" style={{ marginTop: 14, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          {impact.removed.length > 0 && <p className="warn">Removes {list(impact.removed)}.</p>}
          {impact.changed.length > 0 && <p>Changes {list(impact.changed)}.</p>}
          {forDevice && <p>{forDevice.id} will be of this type.</p>}
          {before && <p>{impact.installations.length ? `${plural(impact.installations.length, 'LRU')} affected:` : 'No LRU uses this type.'}</p>}
          <ul style={{ margin: '4px 0 8px', paddingLeft: 18 }}>
            {impact.installations.map((x) => <li key={x.device}><strong style={{ fontWeight: 600 }}>{x.device}</strong>: {x.notes.length ? x.notes.join(' ') : 'its wiring still fits.'}</li>)}
          </ul>
          <RouteChanges changes={forDevice ? routeChanges(project, result(project)) : impact.routes} />
          <button type="button" className="btn primary" style={{ marginTop: 10 }} onClick={() => { update(result); onApplied?.(type.id); onClose(); }}>
            {impact.installations.length ? `Apply to ${plural(impact.installations.length, 'LRU')}` : 'Apply'}
          </button>
        </div>
      )}
    </form>
  );
}
