import { Fragment, useMemo, useRef, useState, type ReactNode } from 'react';
import { timedPaths, type AnalogDelay } from '../../lib/analogDelay';
import { isAnalogDelay } from '../../lib/delayView';
import { worstFirst, type ReceiverDelay } from '../../lib/endToEndDelay';
import { setRolesAt } from '../../lib/instances/roles';
import { receiverOnPage } from '../../lib/editPlaces';
import { evaluateRoute, previewConnection, requiredOf, STATUS_MEANING, type Connection, type RoutePath } from '../../lib/interfaces';
import { causeOf, type RouteCause } from '../../lib/routeCause';
import { portLabel, rateText, type Endpoint } from '../../lib/ports';
import type { Inspected } from '../../lib/routeTarget';
import { Go, currentRoute } from '../../lib/router';
import { realizationText } from '../../lib/sources';
import { receiversOf } from '../../lib/connections';
import { carrierBuses, deviceById, list, messageById, plural, publishersOf, realizationsOf, roleOf, subscribersOf } from '../../lib/routing';
import { analogOf, pathsOf, untimedOf } from '../../lib/shared';
import { calledWithSource } from '../../lib/sources';
import { delayText, marginText } from '../../lib/timing';
import { useInstances } from '../../model/instances';
import { useProject } from '../../model/store';
import type { Project } from '../../model/types';
import { channelTarget } from '../analog/AnalogDelayDetail';
import { useEdit } from '../instances/SharedGate';
import { ConfirmRole } from '../routing/EditBar';
import { KeyValue } from '../ui';
import { RouteChanges, StatusBadge } from './RouteChanges';
import { useReadOnly } from '../readOnly/Editing';

const FIRST = 5;
const small = { fontSize: 13, lineHeight: 1.5 } as const;

/** To where a port is defined and wired. One that only the LRU type lists is found under its device. */
const PortLink = ({ port }: { port: Endpoint }) => <Go to="devices" param={port.index === undefined ? port.device : portLabel(port)}>Port {portLabel(port)}</Go>;

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={{ ...small, marginTop: 14 }}>
      <h3 style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>{title}</h3>
      {children}
    </section>
  );
}

const Lines = ({ items }: { items: ReactNode[] }) => (
  <ul style={{ margin: 0, paddingLeft: 18 }}>{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
);

export function RouteInspector({ at, notes, editable, locked, onSelect }: {
  at: Inspected;
  /** Whether a proposed connection can be applied, or only looked at. */
  editable: boolean;
  /** Where to go to apply it, when it cannot be. */
  locked: string;
  notes: string[];
  onSelect: (at: Inspected) => void;
}) {
  const { project } = useProject();
  const { design } = useInstances();
  const message = messageById(project, at.messageId);
  if (!message) return null;
  const role = at.device ? roleOf(project, message.id, at.device) : '';
  return (
    <section aria-labelledby="route-inspector">
      <h2 id="route-inspector" tabIndex={-1} style={{ marginBottom: 8 }}>{calledWithSource(project, message)}{at.device ? ` at ${at.device}` : ''}</h2>
      {notes.map((n) => <p key={n} className="callout warn" style={{ marginBottom: 8 }}>{n}</p>)}
      <p className="row" style={{ ...small, marginBottom: 10 }}>
        <Go to="messages" param={message.id}>Open the message</Go>
        {currentRoute().screen === 'topology'
          ? <Go to="routing" target={{ message: message.id, ...(at.device ? { device: at.device } : {}) }}>Show on Routing</Go>
          : <Go to="topology" param={message.id} target={role === 'S' ? { receiver: at.device } : role === 'P' ? { publisher: at.device } : undefined}>Show on Topology</Go>}
        {at.device && <Go to="devices" param={at.device}>Ports of {at.device}</Go>}
      </p>
      {role === 'S'
        ? <Subscription key={`${message.id}/${at.device}`} messageId={message.id} receiver={at.device!} editable={editable} locked={locked} />
        : (
          <>
            {at.device && role === '' && <p className="secondary" style={small}>{at.device} has no role in this message. {receiverOnPage(project, design, message.id, at.device) ? `It is made a receiver on Receives of ${at.device}. Another role is set in the matrix, under Edit.` : 'Set one in the matrix, under Edit.'}</p>}
            <Sending project={project} at={at} onSelect={onSelect} />
          </>
        )}
    </section>
  );
}

/** A publisher's side, or the whole message: what it goes out on and how each subscriber fares. */
function Sending({ project, at, onSelect }: { project: Project; at: Inspected; onSelect: (at: Inspected) => void }) {
  const m = messageById(project, at.messageId)!;
  const real = realizationsOf(project, m.id);
  const pubs = publishersOf(project, m);
  const subs = subscribersOf(project, m);
  return (
    <>
      <KeyValue rows={[['Publisher', pubs.length ? list(pubs) : 'None chosen'], ...(at.device && pubs.includes(at.device) ? [['Sent on', list(carrierBuses(project, m.id, at.device)) || 'No bus'] as [string, string]] : [])]} />
      {pubs.length > 1 && (
        <p className="warn" style={{ ...small, marginTop: 8 }}>
          It needs exactly one publisher. Set the others to None on Routing, under Edit: {pubs.map((d, i) => <Fragment key={d}>{i > 0 && ', '}<Go to="routing" target={{ message: m.id, device: d }}>{d}</Go></Fragment>)}.
        </p>
      )}
      <Part title="Buses it is on">
        {real.length ? <Lines items={real.map((r) => {
          const to = receiversOf(project, r);
          return (
            <span aria-current={r.id === at.realization ? 'true' : undefined} style={r.id === at.realization ? { fontWeight: 600 } : undefined}>
              <Go to="messages" param={m.id} target={{ realization: r.id }}>{realizationText(project, r)}</Go> <span className="mono muted">{r.id}</span>, {to.length ? `received by ${list(to)}` : 'received by nobody'}{r.id === at.realization ? ' (the one linked to)' : ''}
            </span>
          );
        })} /> : <p className="muted">Not assigned to any bus yet.</p>}
      </Part>
      <Part title="Receivers">
        {subs.length ? (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {subs.map((d) => (
              <li key={d} className="row">
                <button type="button" className="btn" style={{ minHeight: 28, padding: '2px 10px' }} onClick={() => onSelect({ messageId: m.id, device: d })}>{d}</button>
                <StatusBadge status={evaluateRoute(project, m.id, d).status} />
              </li>
            ))}
          </ul>
        ) : <p className="muted">No LRU is a receiver of it.</p>}
      </Part>
    </>
  );
}

/** Rate and delay on one path. Kept apart from connectivity: a late message is still delivered. */
function PathTiming({ project, path }: { project: Project; path: RoutePath }) {
  const on = project.realizations.filter((r) => path.realizationIds.includes(r.id));
  const rates = [...new Set(on.flatMap((r) => r.frames.map((f) => f.rateHz)))];
  const analog = on.some((r) => r.channels?.length);
  const mine = <T extends { receiver: string }>(paths: { realization: { id: string }; results: T[] }[]) => paths.filter((t) => path.realizationIds.includes(t.realization.id)).flatMap((t) => t.results.filter((r) => r.receiver === path.to.device));
  const timed: (ReceiverDelay | AnalogDelay)[] = [...mine(pathsOf(project)), ...mine(timedPaths(analogOf(project)))];
  const worst = timed.reduce<(typeof timed)[number] | undefined>((a, r) => (!a || worstFirst(r, a) < 0 ? r : a), undefined);
  const open = untimedOf(project).find((x) => path.realizationIds.includes(x.realization.id))?.reason;
  const text = !worst ? (open ? `delay not worked out: ${open}` : 'no specified delay, so its delay is not worked out')
    : worst.status === 'overloaded' ? 'no limit can be put on the delay'
      : worst.status === 'incomplete' && !worst.late ? `delay not complete: ${worst.missing.join(', ')}`
        : worst.limitMs === undefined ? `slowest delay ${delayText(worst)}` : `tightest end-to-end margin ${marginText(worst)}`;
  return (
    <div className="secondary">
      {analog && !rates.length ? 'Carried as an analog signal' : `Sent at ${rates.length ? `${rates.join(', ')} Hz` : 'no rate'}`}; <span className={worst?.late ? 'error' : undefined}>{text}</span>.{' '}
      {worst && (isAnalogDelay(worst) ? <Go to="analog" param={worst.item.bus.name} target={channelTarget(worst)}>Analog I/O</Go> : <Go to="timing" param={worst.path.signal.id} target={{ realization: worst.path.realization.id, frame: worst.path.frame.id, signal: worst.path.signal.id, receiver: path.to.device }}>Timing</Go>)}
    </div>
  );
}

function Subscription({ messageId, receiver, editable, locked }: { messageId: string; receiver: string; editable: boolean; locked: string }) {
  const { project } = useProject();
  const edit = useEdit();
  const e = useMemo(() => evaluateRoute(project, messageId, receiver), [project, messageId, receiver]);
  const need = requiredOf(project, messageId);
  const cause = useMemo(() => causeOf(project, messageId, receiver), [project, messageId, receiver]);
  // What the hardware can do is not what is missing: a port is, or room for one.
  const plain = !!cause && (cause.attach.length > 0 || !!cause.full);
  const [picked, setPicked] = useState<string>();
  const [all, setAll] = useState(false);
  const keyOf = (c: Connection) => `${portLabel(c.from)} to ${portLabel(c.to)} over ${c.bus}`;
  const chosen = e.connections.find((c) => keyOf(c) === picked);
  const shown = all ? e.connections : e.connections.slice(0, FIRST);
  const undefinedParts = e.unknown.length > 0 && (
    <Part title="Not defined">
      {plain && <p className="muted">This does not stand in the way, and defining it does not deliver the message.</p>}
      <Lines items={e.unknown} />
      <div className="row" style={{ marginTop: 4 }}>{[...new Set([...e.publishers, receiver])].map((d) => <Go key={d} to="devices" param={d}>Open the ports of {d}</Go>)}</div>
    </Part>
  );
  return (
    <>
      {cause && <Cause cause={cause} messageId={messageId} receiver={receiver} editable={editable} locked={locked} />}
      <div className="row"><StatusBadge status={e.status} />{e.status === 'Realized' && !e.confirmed && <span className="warn" style={small}>Capabilities not confirmed</span>}</div>
      <p className="secondary" style={{ ...small, margin: '8px 0' }}>{plain ? 'Nothing delivers it yet.' : STATUS_MEANING[e.status]}</p>
      <KeyValue rows={[
        ['Publisher', e.publishers.length ? list(e.publishers) : 'None chosen'],
        ['Receiver', receiver],
        ['Required rate', need.rateHz ? `${need.rateHz} Hz` : 'None stated'],
        ['Shortest specified delay', need.latencyMs !== undefined ? `${need.latencyMs} ms` : 'None stated'],
        ...(need.endToEndMs !== undefined ? [['Tightest end-to-end limit', `${need.endToEndMs} ms`] as [string, string]] : []),
        ['Paths', String(e.paths.length)],
      ]} />

      {e.paths.length > 0 && (
        <Part title="Assigned paths">
          <Lines items={e.paths.map((x) => (
            <>
              {portLabel(x.from)} → {x.bus} → {portLabel(x.to)}, as {list(x.realizationIds)}
              <PathTiming project={project} path={x} />
            </>
          ))} />
          {e.paths.length > 1 && (
            <p className="secondary" style={{ marginTop: 6 }}>
              {e.shared.length ? `Shared by more than one path: ${e.shared.join(', ')}.` : 'Nothing modelled is shared.'} Different bus names alone do not show that paths are independent.
            </p>
          )}
        </Part>
      )}
      {e.missing.length > 0 && !(plain && e.status === 'Unknown') && <Part title="Missing steps"><Lines items={e.missing} /></Part>}
      {!plain && undefinedParts}
      {e.spare.length > 0 && <Part title="Compatible unused ports"><Lines items={e.spare.map((x) => `${portLabel(x)}, ${x.type!.protocol}`)} /></Part>}

      {e.connections.length > 0 && (
        <Part title={e.paths.length ? 'Other possible connections' : 'Possible connections'}>
          <p className="muted">Proposals only. Nothing is wired or assigned until you apply one.</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
            {shown.map((c) => (
              <button key={keyOf(c)} type="button" className="chip" style={{ textAlign: 'left' }} aria-pressed={c === chosen} onClick={() => setPicked(c === chosen ? undefined : keyOf(c))}>
                {portLabel(c.from)} → {portLabel(c.to)} over {c.newBus ? `new bus ${c.bus}` : c.bus}
              </button>
            ))}
            {shown.length < e.connections.length && <button type="button" className="btn" onClick={() => setAll(true)}>Show all {e.connections.length}</button>}
          </div>
          {chosen && <ConnectionPreview key={picked} connection={chosen} editable={editable} locked={locked} onDone={() => setPicked(undefined)} apply={(assign) => edit((p) => previewConnection(p, chosen, assign).project, () => setPicked(undefined))} />}
        </Part>
      )}
      {e.rejected.length > 0 && (
        <Part title={e.paths.length || e.connections.length ? 'Rejected options' : 'Why no bus fits'}>
          <Lines items={e.rejected.map((x) => <><strong style={{ fontWeight: 500 }}>{x.option}</strong>: {x.reason} {x.ports.map((port, i) => <Fragment key={portLabel(port)}>{i > 0 && ' · '}<PortLink port={port} /></Fragment>)}</>)} />
        </Part>
      )}
      {plain && undefinedParts}
    </>
  );
}

/** Why it is not delivered, as Checks says it, and what mends that. */
function Cause({ cause, messageId, receiver, editable, locked }: { cause: RouteCause; messageId: string; receiver: string; editable: boolean; locked: string }) {
  const readOnly = useReadOnly();
  const { project } = useProject();
  const { design, run } = useInstances();
  const onPage = receiverOnPage(project, design, messageId, receiver);
  const [asking, setAsking] = useState(false);
  const [why, setWhy] = useState<string>();
  const button = useRef<HTMLButtonElement>(null);
  const remove = () => {
    const [problem] = run((d) => setRolesAt(d, [{ messageId, device: deviceById(project, receiver)?.uid ?? receiver }], '')).problems;
    if (problem) { setAsking(false); setWhy(problem); } else document.getElementById('route-inspector')?.focus();
  };
  const cancel = () => { setAsking(false); setTimeout(() => button.current?.focus()); };
  return (
    <div className="callout" style={{ ...small, marginBottom: 12, borderColor: 'var(--error)' }}>
      <p className="error">{cause.text}</p>
      {cause.full && <p style={{ marginTop: 6 }}>{cause.full.type.name}, its LRU type, has no free port for {list(cause.full.buses)}. <Go to="devices" param={receiver} target={{ type: cause.full.type.id }}>Edit the ports in type {cause.full.type.name}</Go></p>}
      <div className="row" style={{ marginTop: 8 }}>
        {cause.attach.map(({ bus, port }) => <Go key={bus} className="btn" to="buses" param={bus} target={{ device: receiver, port }}>Attach {receiver} to {bus}</Go>)}
        {onPage ? <Go className="btn" to="devices" param={receiver} target={{ show: 'receives' }} comeBack={{ label: `the route to ${receiver}` }}>Remove it on {receiver} › Receives</Go> : (
          <>
            <button ref={button} type="button" className="btn" disabled={!editable || !!readOnly} title={readOnly} aria-expanded={asking} onClick={() => { setWhy(undefined); setAsking(!asking); }}>Remove this subscription</button>
            {!editable && <span className="muted">{locked}</span>}
          </>
        )}
      </div>
      {why && <p className="error" role="alert" style={{ marginTop: 6 }}>{why}</p>}
      {asking && editable && <ConfirmRole project={project} cell={{ messageId, device: receiver }} role="" onApply={remove} onCancel={cancel} />}
    </div>
  );
}

function ConnectionPreview({ connection: c, editable, locked, apply, onDone }: { connection: Connection; editable: boolean; locked: string; apply: (assign: boolean) => void; onDone: () => void }) {
  const { project } = useProject();
  const [assign, setAssign] = useState(true);
  const preview = useMemo(() => previewConnection(project, c, assign), [project, c, assign]);
  const assigns = c.steps.some((s) => s.startsWith('Assign'));
  const wiring = [c.from, c.to].filter((x) => !x.bus);
  const nothing = preview.project === project;
  return (
    <div className="callout" role="group" aria-label="Preview of the connection" style={{ marginTop: 8 }}>
      <Lines items={[
        ...(c.newBus ? [`New bus ${c.bus}, ${c.newBus.protocol}${c.newBus.bitRate ? ` at ${rateText(c.newBus.bitRate)}` : ''}, marked provisional.`] : []),
        ...wiring.map((x) => `${portLabel(x)} is wired to ${c.bus}.`),
        ...(preview.assignment?.realizations.map((r) => `${r.realization.id} is added on ${c.bus} with ${plural(r.frames.length, 'frame')}. Bus load goes from ${r.load.beforeText} to ${r.load.afterText}.`) ?? []),
      ]} />
      {assigns && (
        <label className="row" style={{ marginTop: 6 }}>
          <input type="checkbox" checked={assign} onChange={(ev) => setAssign(ev.target.checked)} /> Also assign the message to {c.bus}
        </label>
      )}
      {preview.blocked && <p className="warn">{preview.blocked}</p>}
      {preview.assignment?.warnings.map((w) => <p key={w} className="warn">{w}</p>)}
      <div style={{ marginTop: 6 }}><RouteChanges changes={preview.changes} /></div>
      <div className="row" style={{ marginTop: 8 }}>
        <button type="button" className="btn primary" disabled={nothing || !editable} title={editable ? undefined : locked} onClick={() => apply(assign)}>Apply</button>
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
        {!editable && <span className="muted">{locked}</span>}
      </div>
    </div>
  );
}
