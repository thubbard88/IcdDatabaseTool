import { Fragment, useState, type ReactNode } from 'react';
import { busLoad } from '../../../core/busLoad';
import { unconnected } from '../../../core/connect';
import { connectorFor } from '../../../core/pins';
import { endpointsOf, portLabel, wiringFaults } from '../../../core/ports';
import { carriesFrames, isKnownProtocol } from '../../../core/protocols';
import { Go } from '../../lib/router';
import { busScreen, plural } from '../../../core/routing';
import { senderProblems } from '../../../core/schedule';
import { useProject } from '../../model/store';
import { doubted, loadTone } from '../LoadFigure';
import { Editing } from '../readOnly/Editing';
import { Panel } from '../ui';
import './connections.css';

/** Unconnected ports named, until all are asked for. */
const SHOWN = 12;

/** One row for each bus, and one for the ports on none. The settings of a bus that was chosen stand under its row, and Add connection stands above. */
export function AllConnections({ selected, onPick, adding, onAdd, detail }: { selected?: string; onPick: (bus: string) => void; adding: boolean; onAdd: () => void; /** Of the selected bus. */ detail?: ReactNode }) {
  const { project } = useProject();
  const [all, setAll] = useState(false);
  const ends = project.devices.flatMap((d) => endpointsOf(project, d));
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const kinds = [...new Set(project.buses.map((b) => b.protocol))].sort();
  // Found by its name, its kind, or the ports on it.
  const found = new Set(project.buses.filter((b) => (!kind || b.protocol === kind) && matches([b.name, b.kind, ...ends.filter((e) => e.bus === b.name).map(portLabel)].join(' '))));
  // The bus that is open stays in the list, with its settings, whatever is searched for.
  const buses = project.buses.filter((b) => found.has(b) || b.name === selected);
  const narrowed = words.length > 0 || kind !== '';
  // A port on no bus is of no kind of bus.
  const open = kind ? [] : unconnected(project).map(portLabel).filter(matches);
  return (
    <Panel
      title="All connections" note="one row for each bus"
      actions={<Editing><button type="button" className="btn" title="Join two ports, or a port and a bus, and see first whether they agree" aria-expanded={adding} onClick={onAdd}>Add connection</button></Editing>}
    >
      <div className="row conn-find">
        <label className="field"><span>Search buses</span><input type="search" value={search} placeholder="Bus, LRU or port" onChange={(e) => setSearch(e.target.value)} /></label>
        <label className="field"><span>Kind of bus</span><select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All kinds</option>{kinds.map((k) => <option key={k}>{k}</option>)}</select></label>
        <span className="muted" role="status">{narrowed ? `${found.size} of ${plural(project.buses.length, 'bus', 'buses')}` : ''}</span>
      </div>
      <div className="scroll-x" role="group" aria-label="Buses">
        <table className="t" style={{ minWidth: 640 }}>
          <thead><tr><th scope="col" style={{ width: '24%' }}>Bus</th><th scope="col" style={{ width: '34%' }}>Ports on it</th><th scope="col" style={{ width: '24%' }}>Ports agree</th><th scope="col">Pins</th></tr></thead>
          <tbody>
            {buses.map((b, i) => {
              const on = ends.filter((e) => e.bus === b.name);
              const faults = [...new Set(on.flatMap((e) => wiringFaults(project, e, b.name)))];
              const unpinned = on.filter((e) => !connectorFor(project, e.device, b.name));
              const load = carriesFrames(b) ? busLoad(project, b) : undefined;
              const none = <span className="muted">No ports</span>;
              return (
                <Fragment key={`${i} ${b.id}`}>
                <tr className={b.name === selected ? 'selected' : undefined}>
                  <th scope="row">
                    {load ? (
                      <button type="button" className="bus-pick" aria-pressed={b.name === selected} onClick={() => onPick(b.name)}>
                        <b>{b.name}</b>
                        <span className="secondary">{b.kind}{b.draft ? ' · provisional' : ''}{isKnownProtocol(b.protocol) ? '' : ' · unknown type'}</span>
                        <span className={'mono ' + doubted(loadTone(b, load), senderProblems(project, b).length > 0)}>{load.text}</span>
                      </button>
                    ) : <><Go to={busScreen(project, b.name)} param={b.name}>{b.name}</Go><div className="secondary">{b.kind}</div></>}
                  </th>
                  <td>{on.length ? on.map((e, n) => <Fragment key={portLabel(e)}>{n ? ', ' : ''}<span className="whole">{portLabel(e)}</span></Fragment>) : none}</td>
                  <td>{!on.length ? none : faults.length ? <span className="error">No. {faults.join(' ')}</span>
                    : on.some((e) => !e.type) ? <span className="warn">Not stated for every port</span> : <span className="ok">Yes</span>}</td>
                  <td>{!on.length ? none : unpinned.length
                    ? <span className="warn">Not entered: {unpinned.map((e, n) => <span key={portLabel(e)}>{n ? ', ' : ''}<Go to="connectors" param={e.device}>{portLabel(e)}</Go></span>)}</span>
                    : 'All entered'}</td>
                </tr>
                {detail && b.name === selected && <tr className="bus-under"><td colSpan={4}>{detail}</td></tr>}
                </Fragment>
              );
            })}
            {open.length > 0 && (
              <tr>
                <th scope="row">Unconnected</th>
                <td colSpan={3}>
                  {(all ? open : open.slice(0, SHOWN)).join(', ')}
                  {open.length > SHOWN && <> <button type="button" className="btn" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${open.length} unconnected ports`}</button></>}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
