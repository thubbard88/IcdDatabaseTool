import type { Project, SignalBinding, SoftwareMapping, Signal } from '../../model/types';
import { signalBindingsOf } from '../../lib/bindings/bound';
import { columnsOf, type Column } from '../../lib/bindings/columns';
import { pathsOfLru, placeRecords, type NameRecord, type SignalPath, type ValuePaths } from '../../lib/bindings/paths';
import { pathName } from '../../lib/pathWords';
import { Go } from '../../lib/router';
import { list, plural, publishersOf } from '../../lib/routing';
import type { SignalTrace } from '../../lib/signalCatalogue';
import { ownUnit } from '../../lib/softwareUnit';
import { messageById } from '../../lib/lookup';
import { useProject } from '../../model/store';
import { Panel } from '../ui';
import './signalPage.css';

/** A name that a record has for this signal, and what stands below it. */
interface Named { record: NameRecord; name: string; details: string; loose?: boolean }

/** The records that a column reads, and the name and details each one gives. */
function recordsOf(p: Project, column: Column, signal: Signal) {
  if (column.key === 'fsw' || column.key === 'simulation') {
    const fsw = column.key === 'fsw';
    return {
      all: p.mappings as readonly NameRecord[],
      read: (r: NameRecord) => {
        const m = r as SoftwareMapping;
        return { name: (fsw ? m.variable : m.simulation) ?? '', details: fsw ? [m.type, ownUnit(signal, m), m.requirement].filter(Boolean).join(', ') : '' };
      },
      mine: (_: NameRecord) => true,
    };
  }
  return {
    all: signalBindingsOf(p) as readonly NameRecord[],
    read: (r: NameRecord) => { const b = r as SignalBinding; return { name: b.path, details: [b.type, b.unit].filter(Boolean).join(', ') }; },
    mine: (r: NameRecord) => { const b = r as SignalBinding; return b.target === column.target && (b.field === undefined || b.field === 'value'); },
  };
}

interface Row { key: string; device: string; value: ValuePaths['value']; path?: SignalPath }

/**
 * The names of one column, by row, and those that no row shows. A name at a path is shown there. One that says no path
 * serves every path it could be for, and says that it is not assigned.
 */
function cellsOfColumn(p: Project, column: Column, signal: Signal, rows: Row[]) {
  const { all, read, mine } = recordsOf(p, column, signal);
  const placed = placeRecords(p, all);
  const isOurs = (r: NameRecord) => r.signalId === signal.id && mine(r) && !!read(r).name;
  const shown = new Set<NameRecord>();
  const cells = new Map(rows.map((row) => {
    const forRow = (r: NameRecord) => (r.device === row.value.lru || r.device === row.value.device.id) && isOurs(r);
    let found: Named[] = [];
    if (row.path) {
      found = (placed.on.get(row.path.key) ?? []).filter(forRow).map((record) => ({ record, ...read(record) }));
      if (!found.length) {
        found = placed.off.filter(({ record, place }) => forRow(record) && (place.at === 'several' || place.at === 'unassigned') && place.choices.some((c) => c.key === row.path!.key))
          .map(({ record }) => ({ record, ...read(record), loose: true }));
      }
    } else {
      // A value that no frame carries has no path to assign a name to.
      found = placed.off.filter(({ record }) => forRow(record) && record.frameId === undefined && (record.subscriptionId === undefined || record.subscriptionId === row.value.subscription))
        .map(({ record }) => ({ record, ...read(record) }));
    }
    found.forEach((x) => shown.add(x.record));
    return [row.key, found];
  }));
  const left = [...[...placed.on.values()].flat(), ...placed.off.map((x) => x.record)].filter((r) => isOurs(r) && !shown.has(r))
    .map((record) => ({ record, name: read(record).name, aside: record.frameId !== undefined }));
  return { cells, left };
}

/** Where the signal has a name at each LRU: one row for each physical path, and a column for each target. */
export function SignalBindings({ trace }: { trace: SignalTrace }) {
  const { project } = useProject();
  const s = trace.signal;
  const columns = columnsOf(project).filter((c) => c.shown(project));
  const devices = [...new Set(trace.software.map((u) => u.device))];
  const rows: Row[] = devices.flatMap((device) => pathsOfLru(project, device).filter((v) => v.value.signal.id === s.id).flatMap(({ value, paths }): Row[] =>
    (paths.length ? paths.map((path) => ({ key: path.key, device, value, path })) : [{ key: value.key, device, value }])));
  const byColumn = columns.map((c) => ({ column: c, ...cellsOfColumn(project, c, s, rows) }));
  const fsw = byColumn.find((x) => x.column.key === 'fsw');
  const named = rows.filter((r) => r.path && fsw?.cells.get(r.key)?.length).length;
  const paths = rows.filter((r) => r.path).length;
  const several = (r: Row) => r.value.subscription !== undefined && rows.some((x) => x !== r && x.device === r.device && x.value.key !== r.value.key);
  const from = (r: Row) => {
    const message = r.path && messageById(project, r.path.messageId);
    return message ? list(publishersOf(project, message)) : '';
  };
  const linkTo = (device: string, messageId?: string) => ({ to: 'software' as const, param: `${device}~${s.id}`, target: messageId ? { message: messageId } : undefined });
  const leftOver = byColumn.flatMap(({ column, left }) => left.map((x) => ({ column, ...x, device: project.devices.find((d) => d.id === x.record.device || d.uid === x.record.device)?.id ?? x.record.device })));

  return (
    <Panel title="Signal bindings" note={paths ? `${named} of ${plural(paths, 'path')} with a software variable` : undefined}>
      <p className="secondary sp-intro">
        A signal binding is the name a program uses for this signal at one LRU: the variable in its flight software, or the name in a simulation or another target.
        Each row is one physical path of the signal. The names are set on Signal bindings, which each one below opens.
      </p>
      {rows.length === 0 ? <p className="muted">No LRU sends or receives this signal yet. Route its message to an LRU first.</p> : (
        <div className="scroll-x" tabIndex={0} role="region" aria-label="Signal bindings by path">
          <table className="t" style={{ minWidth: 360 + columns.length * 170 }}>
            <thead>
              <tr>
                <th scope="col">LRU</th><th scope="col">Bus and frame</th><th scope="col">Port where received</th>
                {columns.map((c) => <th key={c.key} scope="col">{c.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const sends = r.value.subscription === undefined;
                const who = several(r) && from(r);
                return (
                  <tr key={r.key}>
                    <th scope="row">
                      <Go to="devices" param={r.device}>{r.device}</Go>
                      <div className="muted">{sends ? 'Sends' : 'Receives'}{who ? ` from ${who}` : ''}</div>
                    </th>
                    <td>{r.path ? <span className="mono">{pathName(project, { frameId: r.path.frameId })}</span> : <span className="warn">No frame carries it</span>}</td>
                    <td>{sends ? <span className="muted">Sent, not received</span> : r.path?.portName ?? <span className="muted">—</span>}</td>
                    {byColumn.map(({ column, cells }) => {
                      const found = cells.get(r.key)!;
                      const link = linkTo(r.device, r.path?.messageId);
                      const unset = column.key === 'fsw' ? 'Not mapped' : 'Not set';
                      return (
                        <td key={column.key}>
                          {found.length === 0 && (
                            <Go {...link} className={column.needed ? 'warn' : 'muted'} aria-label={`${column.name} for ${s.name} at ${r.device}: ${unset.toLowerCase()}. Open Signal bindings`}>{unset}</Go>
                          )}
                          {found.map((x, i) => (
                            <div key={i}>
                              <Go {...link} title={`Open ${r.device} signal bindings at ${s.name}`}><span className="mono">{x.name}</span></Go>
                              {x.details && <div className="muted">{x.details}</div>}
                              {x.loose && <div className="warn">Not assigned to a path</div>}
                            </div>
                          ))}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {leftOver.length > 0 && (
        <ul className="sp-left">
          {leftOver.map((x, i) => (
            <li key={i}>
              <Go {...linkTo(x.device)}><span className="mono">{x.name}</span></Go> ({x.column.name}, {x.device}): {x.aside ? 'set aside, as its path is gone' : 'not assigned to a path'}.
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
