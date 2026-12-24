import { useEffect, useRef, useState } from 'react';
import { deleteType, fillFromWiring, installType, nextTypeId, parseRates, ratesText, routeChanges, saveType, typeImpact, typeProblems } from '../../lib/interfaces';
import { deviceById, list, plural } from '../../lib/routing';
import { useProject } from '../../model/store';
import type { DeviceType, PortType, Protocol } from '../../model/types';
import { Panel } from '../ui';
import { RouteChanges } from './RouteChanges';

/** A type being edited. Kept on screen only, until it is applied. */
export interface TypeDraft {
  type: DeviceType;
  /** Device to make an installation of it, for a type defined from that device. */
  device?: string;
  /** Said above the form. */
  note?: string;
}

export function TypePanel({ draft, onDraft }: { draft: TypeDraft | undefined; onDraft: (d: TypeDraft | undefined) => void }) {
  const { project, update } = useProject();
  const types = project.deviceTypes ?? [];
  const copy = (t: DeviceType) => onDraft({ type: { ...t, id: nextTypeId(project), revision: '' }, note: `A copy of ${t.name}. Give it its own revision. No device uses it until you choose it for one.` });
  return (
    <Panel title="LRU types" note="Hardware, defined once and installed as often as needed" actions={<button type="button" className="btn" onClick={() => onDraft({ type: { id: nextTypeId(project), name: '', ports: [] } })}>New type</button>}>
      {types.length === 0 && !draft && <p className="muted" style={{ fontSize: 13 }}>No types yet. Define one from a device’s ports, or start a new one.</p>}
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
                    <td>{t.partNumber || 'Not set'}</td><td>{t.revision || 'Not set'}</td><td>{t.ports.length}</td><td>{list(used) || 'None'}</td>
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
      {draft && <TypeEditor key={draft.type.id} draft={draft} onClose={() => onDraft(undefined)} />}
    </Panel>
  );
}

const PROTOCOLS: Protocol[] = ['CAN', 'ARINC 429', 'Ethernet', 'RS-422', 'Discrete', 'Analog'];
const DIRECTIONS = ['Transmit', 'Receive', 'Bidirectional'] as const;

/** A port as typed: rates and capacity are text until they can be read. */
interface Row {
  key: number;
  /** The ID of a port that is already stored cannot change: installations refer to it. */
  stored: boolean;
  port: PortType;
  rates: string;
  capacity: string;
}
let nextKey = 0;
const rowOf = (port: PortType, stored: boolean): Row => ({ key: ++nextKey, stored, port, rates: ratesText(port.rates), capacity: port.capacity === undefined ? '' : String(port.capacity) });

/** Leaves out what is blank, so that not defined is stored as absent. */
function clean<T extends object>(x: T): T {
  return Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined && v !== '')) as T;
}

function read(head: DeviceType, rows: Row[]): { type: DeviceType; problems: string[] } {
  const problems: string[] = [];
  const ports = rows.map(({ port, rates, capacity }) => {
    const parsed = parseRates(rates);
    if (!parsed) problems.push(`${port.id || 'A port'}: rates not understood. Write them like 125, 250, 500 kbit/s or High, low.`);
    const most = capacity.trim() ? Number(capacity) : undefined;
    if (most !== undefined && !(Number.isInteger(most) && most > 0)) problems.push(`${port.id || 'A port'}: most messages must be a whole number above zero.`);
    const { rates: _r, capacity: _c, ...rest } = port;
    return clean<PortType>({ ...rest, id: port.id.trim(), ...(parsed?.length ? { rates: parsed } : {}), ...(most !== undefined ? { capacity: most } : {}) });
  });
  const type = { ...clean({ ...head, name: head.name.trim() }), name: head.name.trim(), ports };
  return { type, problems: [...typeProblems(type), ...problems] };
}

function TypeEditor({ draft, onClose }: { draft: TypeDraft; onClose: () => void }) {
  const { project, update } = useProject();
  const before = project.deviceTypes?.find((t) => t.id === draft.type.id);
  const [head, setHead] = useState(draft.type);
  const [rows, setRows] = useState(() => draft.type.ports.map((x) => rowOf(x, !!before)));
  const [reviewing, setReviewing] = useState(false);
  const [tried, setTried] = useState(false);
  // The form opens below what was pressed, so take the focus, and with it the view, there.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.querySelector('input')?.focus(), []);
  const { type, problems } = read(head, rows);
  const setRow = (key: number, change: (r: Row) => Row) => { setReviewing(false); setRows(rows.map((r) => (r.key === key ? change(r) : r))); };
  const setPort = (key: number, part: Partial<PortType>) => setRow(key, (r) => ({ ...r, port: { ...r.port, ...part } }));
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
      <div className="scroll-x" style={{ marginTop: 12 }}>
        <table className="t" aria-label="Ports of the type" style={{ minWidth: 1240 }}>
          <thead><tr>
            <th scope="col">Port ID</th><th scope="col">Protocol</th><th scope="col">Variant</th><th scope="col">Direction</th><th scope="col">Supported rates</th>
            <th scope="col">Electrical</th><th scope="col">Connector pins</th><th scope="col">Most messages</th><th scope="col">Shared resource</th><th scope="col">Remove</th>
          </tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const name = r.port.id || `port ${i + 1}`;
              const text = (label: string, key: 'variant' | 'electrical' | 'connectorPins' | 'resource') => (
                <td><input style={{ width: '100%' }} aria-label={`${label} of ${name}`} value={r.port[key] ?? ''} onChange={(e) => setPort(r.key, { [key]: e.target.value })} /></td>
              );
              return (
                <tr key={r.key}>
                  <td>{r.stored ? <span className="mono">{r.port.id}</span> : <input style={{ width: 110 }} aria-label={`ID of port ${i + 1}`} value={r.port.id} onChange={(e) => setPort(r.key, { id: e.target.value })} />}</td>
                  <td><select aria-label={`Protocol of ${name}`} value={r.port.protocol} onChange={(e) => setPort(r.key, { protocol: e.target.value as Protocol })}>{PROTOCOLS.map((x) => <option key={x}>{x}</option>)}</select></td>
                  {text('Variant', 'variant')}
                  <td>
                    <select aria-label={`Direction of ${name}`} value={r.port.direction ?? ''} onChange={(e) => setPort(r.key, { direction: (e.target.value || undefined) as PortType['direction'] })}>
                      <option value="">Not defined</option>{DIRECTIONS.map((x) => <option key={x}>{x}</option>)}
                    </select>
                  </td>
                  <td><input style={{ width: 200 }} aria-label={`Supported rates of ${name}`} placeholder="Not defined" value={r.rates} onChange={(e) => setRow(r.key, (x) => ({ ...x, rates: e.target.value }))} /></td>
                  {text('Electrical', 'electrical')}
                  {text('Connector pins', 'connectorPins')}
                  <td><input style={{ width: 80 }} inputMode="numeric" aria-label={`Most messages of ${name}`} placeholder="No limit" value={r.capacity} onChange={(e) => setRow(r.key, (x) => ({ ...x, capacity: e.target.value }))} /></td>
                  {text('Shared resource', 'resource')}
                  <td><button type="button" className="btn" aria-label={`Remove ${name} from the type`} onClick={() => { setReviewing(false); setRows(rows.filter((x) => x !== r)); }}>Remove</button></td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={10} className="muted">No ports yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ marginTop: 8 }}>Leave blank what is not known. It is then shown as not defined, never as impossible. Ports naming the same shared resource cannot be used together.</p>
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
          {forDevice && <p>{forDevice.id} becomes an installation of this type.</p>}
          {before && <p>{impact.installations.length ? `${plural(impact.installations.length, 'installation')} affected:` : 'No device uses this type.'}</p>}
          <ul style={{ margin: '4px 0 8px', paddingLeft: 18 }}>
            {impact.installations.map((x) => <li key={x.device}><strong style={{ fontWeight: 600 }}>{x.device}</strong>: {x.notes.length ? x.notes.join(' ') : 'its wiring still fits.'}</li>)}
          </ul>
          <RouteChanges changes={forDevice ? routeChanges(project, result(project)) : impact.routes} />
          <button type="button" className="btn primary" style={{ marginTop: 10 }} onClick={() => { update(result); onClose(); }}>
            {impact.installations.length ? `Apply to ${plural(impact.installations.length, 'installation')}` : 'Apply'}
          </button>
        </div>
      )}
    </form>
  );
}
