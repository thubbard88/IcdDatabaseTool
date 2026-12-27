import { useEffect, useRef, useState } from 'react';
import { fillFromWiring, installType, nextHardware, releasedPorts, routeChanges, saveType, typeImpact, withReason } from '../../../core/interfaces';
import { deviceById, list, plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import type { DeviceType } from '../../../core/model/types';
import { Go } from '../../lib/router';
import { Panel } from '../ui';
import { focusNewPort, PortTable, readType, rowOf } from './PortTable';
import { RouteChanges } from './RouteChanges';
import { useChanged, useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';

/** A type being edited. Kept on screen only, until it is applied. */
export interface TypeDraft {
  type: DeviceType;
  /** Device to make an installation of it, for a type defined from that device. */
  device?: string;
  /** Said above the form. */
  note?: string;
}

/** How many LRUs are named before the rest are counted. */
const NAMED = 4;

/** The editor of one type, on the page of an LRU. All of them are listed under Descriptions. */
export function OneTypePanel({ draft, onClose }: { draft: TypeDraft; onClose: () => void }) {
  const { project } = useProject();
  const before = project.deviceTypes?.find((t) => t.id === draft.type.id);
  const used = project.devices.filter((d) => d.typeId === draft.type.id).map((d) => d.id);
  const named = used.length > NAMED ? `${used.slice(0, NAMED).join(', ')} and ${used.length - NAMED} more` : list(used);
  return (
    <Panel title={before ? `LRU type (hardware): ${before.name}` : 'New LRU type (hardware)'} actions={<Go to="descriptions" style={{ fontSize: 13 }}>All LRU descriptions</Go>}>
      <p className="secondary" style={{ fontSize: 13 }}>
        An LRU type is the hardware: a part and its ports. What it sends and needs is in its description. {before ? `This describes the hardware, not one LRU. A change here reaches ${used.length ? `${plural(used.length, 'LRU')}: ${named}` : 'no LRU, as none is of this type'}.` : `This describes the hardware${draft.device ? ` of ${draft.device}. Other LRUs with the same hardware can use it later` : ''}.`}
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
  const [reason, setReason] = useState('');
  // The form opens below what was pressed, so take the focus, and with it the view, there.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.querySelector('input')?.focus(), []);
  const { type, problems } = readType(head, rows);
  const forDevice = draft.device ? deviceById(project, draft.device) : undefined;

  /** A part that no LRU has and none is being given: nothing is delivered differently, so there is nothing to preview. */
  const fresh = !before && !forDevice;
  const released = problems.length ? undefined : releasedPorts(project, type);
  const kept = released ? withReason(type, released, reason) : type;
  const result = (p: typeof project) => (forDevice ? installType(saveType(p, kept), forDevice.id, type.id) : saveType(p, kept));
  const impact = reviewing && !problems.length ? typeImpact(project, type) : undefined;
  const asNew = () => { const made = nextHardware(project, type); update((p) => saveType(p, made)); onApplied?.(made.id); onClose(); };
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
    <form ref={form} className="callout" aria-label={before ? `Edit ${before.name}` : 'New LRU type'} style={{ marginTop: 14 }} onSubmit={(e) => {
      e.preventDefault(); setTried(true);
      if (!fresh) setReviewing(!problems.length);
      else if (!problems.length) { update(result); onApplied?.(type.id); onClose(); }
    }}>
      {draft.note && <p className="secondary" style={{ marginBottom: 10 }}>{draft.note}</p>}
      <Editing><div className="row" style={{ alignItems: 'flex-end' }}>{field('Name', 'name')}{field('Manufacturer', 'manufacturer')}{field('Part number', 'partNumber')}{field('Revision', 'revision')}</div>
      <PortTable rows={rows} onRows={(next) => { setReviewing(false); setRows(next); }} /></Editing>
      {tried && problems.length > 0 && <div className="error" role="alert" style={{ marginTop: 8 }}>{problems.map((x) => <p key={x}>{x}</p>)}</div>}
      <div className="row" style={{ marginTop: 10 }}>
        <Editing><button type="button" className="btn" onClick={() => { setReviewing(false); setRows([...rows, rowOf({ id: '', protocol: '' }, false)]); focusNewPort(form.current); }}>Add port</button>
        {!fresh && <button type="button" className="btn" onClick={fill}>Fill blanks from current wiring</button>}
        <button type="submit" className="btn primary">{fresh ? 'Apply' : 'Preview changes'}</button></Editing>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
      {impact && (
        <div role="group" aria-label="Effect of the change" style={{ marginTop: 14, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          {released && (
            <div className="callout warn stack">
              <p><strong>{list(released.revisions)} {released.revisions.length === 1 ? 'is' : 'are'} released for this hardware.</strong> This changes {list(released.changes)}.</p>
              <Editing><div className="row" style={{ alignItems: 'flex-end' }}>
                <label className="field" style={{ flex: '1 1 260px' }}><span>Reason for the change</span><input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
                <button type="button" className="btn" onClick={asNew}>Make hardware revision {nextHardware(project, type).revision} instead</button>
              </div></Editing>
            </div>
          )}
          {impact.removed.length > 0 && <p className="warn">Removes {list(impact.removed)}.</p>}
          {impact.changed.length > 0 && <p>Changes {list(impact.changed)}.</p>}
          {forDevice && <p>{forDevice.id} will be of this type.</p>}
          {before && <p>{impact.installations.length ? `${plural(impact.installations.length, 'LRU')} affected:` : 'No LRU uses this type.'}</p>}
          <ul style={{ margin: '4px 0 8px', paddingLeft: 18 }}>
            {impact.installations.map((x) => <li key={x.device}><strong style={{ fontWeight: 600 }}>{x.device}</strong>: {x.notes.length ? x.notes.join(' ') : 'its wiring still fits.'}</li>)}
          </ul>
          <RouteChanges changes={forDevice ? routeChanges(project, result(project)) : impact.routes} />
          <Editing><button type="button" className="btn primary" style={{ marginTop: 10 }} disabled={!!released && !reason.trim()} onClick={() => { update(result); onApplied?.(type.id); onClose(); }}>
            {impact.installations.length ? `Apply to ${plural(impact.installations.length, 'LRU')}` : 'Apply'}
          </button></Editing>
        </div>
      )}
    </form>
  );
}
