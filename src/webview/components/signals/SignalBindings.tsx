import type { Project, SignalBinding, SoftwareMapping } from '../../../core/model/types';
import { bindingsAt, signalBindingsOf } from '../../../core/bindings/bound';
import { columnsOf, type Column } from '../../../core/bindings/columns';
import { pathsByMessage, type SignalPath } from '../../../core/bindings/paths';
import { pathName } from '../../../core/pathWords';
import { Go } from '../../lib/router';
import { list, plural, publishersOf } from '../../../core/routing';
import type { SignalTrace } from '../../../core/signalCatalogue';
import { ownUnit } from '../../../core/softwareUnit';
import { deviceById, messageById } from '../../../core/lookup';
import { useProject } from '../../model/store';
import { Panel } from '../ui';
import './signalPage.css';

/** A name shown in a cell, and what stands below it. `loose` says it names no path, though there are several or somebody said so. */
interface Named { record: object; name: string; details: string; loose?: boolean }

/** One physical path of the signal at one LRU, or the LRU alone where no frame carries it. */
interface Row { key: string; use: SignalTrace['software'][number]; path?: SignalPath; /** How many paths this value has. */ of: number }

/** The paths of each use of the signal, as the message of the use brings it or takes it. */
function rowsOf(p: Project, trace: SignalTrace): Row[] {
  return trace.software.flatMap((use, i): Row[] => {
    const all = new Map(use.messages.flatMap((m) => pathsByMessage(p, use.device, trace.signal.id, m.id).filter((x) => x.messageId === m.id)).map((x) => [x.key, x]));
    const paths = [...all.values()];
    if (!paths.length) return [{ key: `none/${i}`, use, of: 0 }];
    return paths.map((path) => ({ key: path.key, use, path, of: paths.filter((x) => x.subscriptionId === path.subscriptionId).length }));
  });
}

const idsOf = (p: Project, device: string) => { const d = deviceById(p, device); return [device, d?.uid ?? d?.id]; };

/** The variable of the flight software, or the simulation name, of one row: what signalTrace says of its path. */
function mappingOf(p: Project, trace: SignalTrace, { use, path }: Row): SoftwareMapping | undefined {
  const own = path && trace.byPath.find((x) => x.device === use.device && x.subscriptionId === use.subscriptionId && x.path?.key === path.key);
  return own ? own.mapping : use.mapping;
}

function cellOf(p: Project, trace: SignalTrace, column: Column, row: Row): Named[] {
  const s = trace.signal;
  const { path, use, of } = row;
  if (column.key === 'fsw' || column.key === 'simulation') {
    const fsw = column.key === 'fsw';
    const named = (m: SoftwareMapping, loose: boolean): Named[] => {
      const name = (fsw ? m.variable : m.simulation) ?? '';
      return name ? [{ record: m, name, loose, details: fsw ? [m.type, ownUnit(s, m), m.requirement].filter(Boolean).join(', ') : '' }] : [];
    };
    const m = mappingOf(p, trace, row);
    const own = m ? named(m, m.frameId === undefined && of > 1) : [];
    if (own.length || !path) return own;
    // One that somebody marked as not assigned serves no path, and is shown where it could be for.
    return p.mappings.filter((x) => x.unassigned && x.signalId === s.id && idsOf(p, use.device).includes(x.device) && (x.subscriptionId === undefined || x.subscriptionId === path.subscriptionId))
      .flatMap((x) => named(x, true));
  }
  if (!path) return [];
  const named = (b: SignalBinding, loose: boolean): Named => ({ record: b, name: b.path, loose, details: [b.type, b.unit].filter(Boolean).join(', ') });
  const here = bindingsAt(p, column.target, path);
  if (here.length) return here.map((b) => named(b, b.frameId === undefined && of > 1));
  return signalBindingsOf(p)
    .filter((b) => b.target === column.target && (b.field === undefined || b.field === 'value') && b.frameId === undefined && b.signalId === s.id && b.device === path.device && b.subscriptionId === path.subscriptionId)
    .map((b) => named(b, b.unassigned !== undefined || of > 1));
}

/** The names that no row shows: those whose path is gone, or that no path takes. */
function unshown(p: Project, trace: SignalTrace, columns: Column[], shown: Set<object>) {
  const s = trace.signal;
  return columns.flatMap((column) => {
    const all: (SoftwareMapping | SignalBinding)[] = column.key === 'fsw' || column.key === 'simulation' ? p.mappings
      : signalBindingsOf(p).filter((b) => b.target === column.target && (b.field === undefined || b.field === 'value'));
    return all.filter((r) => r.signalId === s.id && !shown.has(r)).flatMap((r) => {
      const name = column.key === 'fsw' ? (r as SoftwareMapping).variable : column.key === 'simulation' ? (r as SoftwareMapping).simulation : (r as SignalBinding).path;
      const device = p.devices.find((d) => d.id === r.device || d.uid === r.device)?.id ?? r.device;
      return name ? [{ column, name, device, aside: r.frameId !== undefined }] : [];
    });
  });
}

/** Where the signal has a name at each LRU: one row for each physical path, and a column for each target. */
export function SignalBindings({ trace }: { trace: SignalTrace }) {
  const { project } = useProject();
  const s = trace.signal;
  const columns = columnsOf(project).filter((c) => c.shown(project));
  const rows = rowsOf(project, trace);
  const cells = new Map(rows.map((r) => [r.key, columns.map((c) => cellOf(project, trace, c, r))]));
  const shown = new Set([...cells.values()].flat(2).map((x) => x.record));
  const leftOver = unshown(project, trace, columns, shown);
  const paths = rows.filter((r) => r.path);
  const fsw = columns.findIndex((c) => c.key === 'fsw');
  const named = paths.filter((r) => cells.get(r.key)![fsw]?.length).length;
  /** Who sends what the row receives, where the LRU has the signal in more than one message. */
  const from = ({ use, path }: Row) => {
    const message = use.source === undefined && use.messages.length > 1 && path ? messageById(project, path.messageId) : undefined;
    return message ? list(publishersOf(project, message)) : use.source;
  };
  const linkTo = (device: string, messageId?: string) => ({ to: 'software' as const, param: `${device}~${s.id}`, target: messageId ? { message: messageId } : undefined });

  return (
    <Panel title="Signal bindings" note={paths.length ? `${named} of ${plural(paths.length, 'path')} with a software variable` : undefined}>
      <p className="secondary sp-intro">
        A signal binding is the name a program uses for this signal at one LRU: the variable in its flight software, or the name in a simulation or another software endpoint.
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
                const { device } = r.use;
                const sends = r.path ? r.path.subscriptionId === undefined : !r.use.roles.includes('Receives');
                const who = !sends && from(r);
                return (
                  <tr key={r.key}>
                    <th scope="row">
                      <Go to="devices" param={device}>{device}</Go>
                      <div className="muted">{sends ? 'Sends' : 'Receives'}{who ? ` from ${who}` : ''}</div>
                    </th>
                    <td>{r.path ? <span className="mono whole">{pathName(project, { frameId: r.path.frameId })}</span> : <span className="warn">No frame carries it</span>}</td>
                    <td>{sends ? <span className="muted">Sent, not received</span> : r.path?.portName ?? <span className="muted">—</span>}</td>
                    {columns.map((column, i) => {
                      const found = cells.get(r.key)![i];
                      const link = linkTo(device, r.path?.messageId);
                      const unset = column.key === 'fsw' ? 'Not mapped' : 'Not set';
                      return (
                        <td key={column.key}>
                          {found.length === 0 && (
                            <Go {...link} className={column.needed ? 'warn' : 'muted'} aria-label={`${column.name} for ${s.name} at ${device}: ${unset.toLowerCase()}. Open Signal bindings`}>{unset}</Go>
                          )}
                          {found.map((x, n) => (
                            <div key={n}>
                              <Go {...link} title={`Open ${device} signal bindings at ${s.name}`}><span className="mono">{x.name}</span></Go>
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
