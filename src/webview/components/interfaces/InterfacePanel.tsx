import { useId, useMemo, useRef, useState } from 'react';
import { installType, matchPort, ratesText, removePort, routeChanges, wirePort } from '../../lib/interfaces';
import { connectorFor } from '../../lib/pins';
import { busVariant, directionOf, endpointsOf, gaps, protocolOf, typeOf, wiringFaults, type Endpoint } from '../../lib/ports';
import { Go, type Target } from '../../lib/router';
import { busByName, busScreen, list, plural, trafficOn } from '../../lib/routing';
import { carriesFrames, portFits } from '../../lib/protocols';
import { leaving } from '../../lib/openEdits';
import { useNamesAfterEdit } from '../bindings/BindingEffect';
import { useProject } from '../../model/store';
import type { Device, Project } from '../../model/types';
import { Panel } from '../ui';
import { useArrival } from '../useArrival';
import { AddPort, RemovePort, RenamePort } from './PortEdits';
import { RouteChanges } from './RouteChanges';
import { Owner } from '../installed/Owner';
import { Editing } from '../readOnly/Editing';

function carries(p: Project, id: string, bus: string): string {
  const link = p.discreteLinks.find((l) => l.bus === bus && (l.from === id || l.to === id));
  if (link) return `${plural(link.discretes.length, 'discrete')} ${link.from === id ? 'to' : 'from'} ${link.from === id ? link.to : link.from}`;
  const t = trafficOn(p, id, bus);
  return plural(t.published.length + t.subscribed.length, 'message');
}

/** The ports of one installation: what its type says they can do, and what this one is wired to. */
export function InterfacePanel({ device, port, target, owned = false, onDefine, onEdit }: { device: Device; /** Name of the port a link was about. */ port?: string; /** It is installed from a description, so each column says who owns it. */ owned?: boolean; target?: Target; onDefine: () => void; onEdit: (typeId: string) => void }) {
  const { project, update } = useProject();
  const help = useId();
  const [refused, setRefused] = useState('');
  const [names, watchNames] = useNamesAfterEdit(project);
  const define = useArrival<HTMLButtonElement>(target, target?.show === 'ports');
  const linked = target?.port ?? port;
  const portRow = useArrival<HTMLTableRowElement>(target, target?.port !== undefined);
  const [choosing, setChoosing] = useState<string>();
  const type = typeOf(project, device);
  const ends = endpointsOf(project, device);
  const free = type?.ports.filter((x) => !device.ports.some((port) => port.portId === x.id)) ?? [];
  const next = useMemo(() => (choosing === undefined ? undefined : installType(project, device.id, choosing || undefined)), [project, device.id, choosing]);
  /** The form that is open below the table, and the button that opened it. */
  const [asking, setAsking] = useState<{ what: 'add' } | { what: 'rename' | 'remove'; index: number }>();
  const [said, setSaid] = useState('');
  const from = useRef<HTMLElement | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  const ask = (next: typeof asking) => {
    const opener = document.activeElement as HTMLElement | null;
    leaving(() => { from.current = opener; setSaid(''); setAsking(next); }, 'port');
  };
  const done = (text?: string) => {
    setAsking(undefined);
    setSaid(text ?? '');
    // The button of a port that was removed went with it.
    setTimeout(() => (from.current?.isConnected ? from.current : add.current)?.focus());
  };
  const asked = asking && 'index' in asking ? ends.find((e) => e.index === asking.index) : undefined;
  const changes = useMemo(() => (next ? routeChanges(project, next) : []), [project, next]);

  const wire = (e: Endpoint, bus: string) => {
    const faults = bus ? wiringFaults(project, e, bus) : [];
    setRefused(faults.length ? `${e.name} was not wired to ${bus}. ${faults.join(' ')}` : '');
    if (faults.length) return;
    watchNames();
    update((p) => wirePort(p, e, bus));
  };

  return (
    <Panel title={`${device.id} · ports`} note={type ? [type.name, type.partNumber, type.revision && `revision ${type.revision}`].filter(Boolean).join(', ') : 'Capabilities not defined'}>
      <Editing><div className="row" style={{ alignItems: 'flex-end', marginBottom: 6 }}>
        <label className="field">
          <span>LRU type</span>
          <select aria-describedby={help} value={choosing ?? type?.id ?? (device.typeId === undefined ? '' : device.typeId)} onChange={(e) => setChoosing(e.target.value === (type?.id ?? '') ? undefined : e.target.value)}>
            <option value="">None</option>
            {device.typeId !== undefined && !type && <option value={device.typeId}>{device.typeId} (does not exist)</option>}
            {(project.deviceTypes ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}{t.revision ? `, revision ${t.revision}` : ''}</option>)}
          </select>
        </label>
        {type ? <button ref={define} type="button" className="btn" onClick={() => onEdit(type.id)}>Edit this type</button> : <button ref={define} type="button" className="btn" onClick={onDefine}>Define a type from these ports</button>}
      </div></Editing>
      <p id={help} className="muted" style={{ fontSize: 13, marginBottom: 12 }}>The kind of hardware {device.id} is, which says what its ports can do. <Go to="descriptions">All LRU descriptions</Go></p>
      {!type && (
        <p className="secondary" style={{ fontSize: 13, marginBottom: 12 }}>
          {device.typeId === undefined ? `${device.id} has no LRU type, so what its ports can do is unknown.` : `${device.id} refers to LRU type ${device.typeId}, which does not exist.`} Routes it already has still count, marked as not confirmed.
        </p>
      )}
      {next && (
        <div className="callout" role="group" aria-label="Preview of the LRU type" style={{ marginBottom: 12 }}>
          <p style={{ marginBottom: 6 }}>{choosing ? `Make ${device.id} of the type ${project.deviceTypes?.find((t) => t.id === choosing)?.name}. Its wiring stays, and ports with the same name are matched.` : `Remove the LRU type from ${device.id}. Its wiring stays.`}</p>
          <RouteChanges changes={changes} />
          <div className="row" style={{ marginTop: 8 }}>
            <Editing><button type="button" className="btn primary" onClick={() => { watchNames(); update((p) => installType(p, device.id, choosing || undefined)); setChoosing(undefined); }}>Apply</button></Editing>
            <button type="button" className="btn" onClick={() => setChoosing(undefined)}>Cancel</button>
          </div>
        </div>
      )}
      {target?.port !== undefined && !ends.some((e) => e.name === target.port) && <p className="callout warn" role="status">{device.id} has no port {target.port}.</p>}
      <Editing><div className="scroll-x">
        <table className="t ports" aria-label={`Interfaces of ${device.id}`} style={{ minWidth: 500 }}>
          <thead>
            <tr>
              <th scope="col">Port{owned && <Owner by="inherited" />}</th><th scope="col">Protocol, direction, rates{owned && <Owner by="inherited" />}</th>
              <th scope="col">Wired to{owned && <Owner by="installation" />}</th><th scope="col">Connector{owned && <Owner by="installation" />}</th><th scope="col">Carries</th><th scope="col" style={{ width: '26%' }}>{owned ? 'State' : 'Definition'}</th>
            </tr>
          </thead>
          <tbody>
            {ends.map((e) => {
              const protocol = protocolOf(project, e);
              const conn = connectorFor(project, device.id, e.bus);
              const faults = e.bus ? wiringFaults(project, e, e.bus) : [];
              const open = gaps(e, busVariant(busByName(project, e.bus)));
              const direction = directionOf(e);
              const none = <span className="muted">Not defined</span>;
              // Buses of another protocol are left out, except the one it is on.
              const buses = project.buses.filter((b) => !protocol || portFits(b.protocol, e.type ?? { protocol }) || b.name === e.bus);
              return (
                <tr key={e.index ?? `type-${e.portId}`} {...(e.name === linked ? { ref: portRow, className: 'selected', tabIndex: -1 } : {})}>
                  <th scope="row">{e.name}{e.portId && e.portId !== e.name && <div className="mono muted">{e.portId}</div>}{owned && !e.type && <div><Owner by="installation" /></div>}</th>
                  <td>{protocol ?? none}{e.type?.variant && <div className="muted">{e.type.variant}</div>}
                    <div>{direction ?? <span className="muted">Direction not defined</span>}</div>
                    {e.type?.rates?.length ? <div>{ratesText(e.type.rates)}</div> : !(protocol && !carriesFrames({ protocol })) && <div className="muted">Rates not defined</div>}
                  </td>
                  <td>
                    <select aria-label={`Bus for ${e.name}`} value={e.bus} disabled={e.missing && !e.bus} style={{ maxWidth: 130 }} onChange={(ev) => wire(e, ev.target.value)}>
                      <option value="">Unconnected</option>
                      {e.bus && !buses.some((b) => b.name === e.bus) && <option value={e.bus}>{e.bus} (does not exist)</option>}
                      {buses.map((b) => <option key={b.name} value={b.name} disabled={e.missing && b.name !== e.bus}>{b.name}{b.name !== e.bus && wiringFaults(project, e, b.name).length ? ' (not possible)' : ''}</option>)}
                    </select>
                    {e.bus && <div><Go to={busScreen(project, e.bus)} param={e.bus} aria-label={`Open ${e.bus}`}>{busByName(project, e.bus)?.kind ?? e.bus}</Go></div>}
                  </td>
                  <td>{conn ? <Go to="connectors" param={device.id}>{conn}</Go> : e.bus ? <span className="warn">Not set</span> : <span className="muted">None</span>}</td>
                  <td>{e.bus ? carries(project, device.id, e.bus) : <span className="muted">Nothing</span>}</td>
                  <td style={{ overflowWrap: 'break-word' }}>
                    {owned && !e.bus && <div className="warn">Unconnected</div>}
                    {owned && e.bus && !faults.length && <div className="ok">Connected</div>}
                    {faults.length > 0 && <div className="error">{faults.join(' ')}</div>}
                    {e.missing ? <div className="error">Not in the LRU type. Match it to another port or remove it.</div>
                      : !e.type && type ? <div className="warn">Not matched to a port of the LRU type.</div>
                        : open.length ? <div className="warn">Not defined: {list(open)}</div> : !owned && !faults.length && <span className="ok">Confirmed</span>}
                    {!e.type && (
                      <div className="row" style={{ marginTop: 4 }}>
                        {type && free.length > 0 && (
                          <select aria-label={`Match ${e.name} to`} value="" onChange={(ev) => { watchNames(); update((p) => matchPort(p, e, ev.target.value)); }}>
                            <option value="">Match to…</option>
                            {free.map((x) => <option key={x.id}>{x.id}</option>)}
                          </select>
                        )}
                        <button type="button" className="btn" style={{ minHeight: 28, padding: '2px 10px' }} aria-label={`Rename ${e.name}`} onClick={() => { if (asking?.what !== 'rename' || asking.index !== e.index) ask({ what: 'rename', index: e.index! }); }}>Rename</button>
                        <button type="button" className="btn" style={{ minHeight: 28, padding: '2px 10px' }} aria-label={`Remove ${e.name}`} onClick={() => (e.bus ? ask({ what: 'remove', index: e.index! }) : update((p) => removePort(p, e)))}>Remove</button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
            {!ends.length && <tr><td colSpan={6} className="muted">{type ? `${type.name} has no ports yet.` : 'No ports yet. Press Add port, or give it an LRU type that has ports.'}</td></tr>}
          </tbody>
        </table>
      </div>
      {type ? <p className="secondary" style={{ fontSize: 13, marginTop: 10 }}>These are the ports of LRU type {type.name}. To add, rename or remove one: <button type="button" className="sig-link" onClick={() => onEdit(type.id)}>Edit the ports in type {type.name}</button>.</p>
        : <div className="row" style={{ marginTop: 10 }}><button ref={add} type="button" className="btn" aria-expanded={asking?.what === 'add'} onClick={() => (asking?.what === 'add' ? leaving(done, 'port') : ask({ what: 'add' }))}>Add port</button></div>}</Editing>
      {asking?.what === 'add' && !type && <AddPort device={device} onDone={done} />}
      {asked && asking?.what === 'rename' && <RenamePort key={asked.index} end={asked} onDone={done} />}
      {asked && asking?.what === 'remove' && <RemovePort key={asked.index} end={asked} onDone={done} />}
      <p role="status" className={said ? 'ok' : 'sr-only'} style={{ fontSize: 13, marginTop: said ? 8 : 0 }}>{said}</p>
      {names}
      {refused && <p className="callout error" role="alert" style={{ marginTop: 10 }}>{refused}</p>}
    </Panel>
  );
}
