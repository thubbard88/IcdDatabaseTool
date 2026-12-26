import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { ScreenProps } from '../App';
import { rowProps, useRows } from '../components/inspector/rows';
import { Overview } from '../components/topology/Overview';
import { FlowPanel } from '../components/topology/FlowPanel';
import { RolesPanel } from '../components/topology/RolesPanel';
import '../components/topology/topology.css';
import { Page, PageHead } from '../components/ui';
import { useInstances } from '../model/instances';
import { useProject } from '../model/store';
import { calledWithSource } from '../lib/sources';
import { useView } from '../lib/useView';
import { beginBus } from '../lib/addBusSession';
import { boundsWith, curveD, flowLines, flowsOf, isOpen, type Flow } from '../lib/flows';
import { membersOf } from '../lib/instances/families';
import { messagesAt } from '../lib/lookup';
import { barsApart } from '../lib/barRows';
import { boundsAround, FRAME_PAD, sideBySide } from '../lib/redundancyFrames';
import { hasOverview, NO_SCOPE, startsWithOverview } from '../lib/overview';
import { Go, navigate, select } from '../lib/router';
import { busByName, busScreen, deviceById, devicesOn, list, messageById, plural, publishersOf, roleOf, subscribersOf } from '../lib/routing';
import { shade, tint } from '../lib/shade';
import { BAR_H, CARD_H, CARD_W, dropLabel, LABEL_H, lineD, linkLabel, topology, type BusEntry } from '../lib/topology';
import { Editing } from '../components/readOnly/Editing';

const LEDE = 'How the LRUs are wired. Bars are shared buses; arrows are single-transmitter links. Choosing a publisher or a receiver wires nothing: until wiring delivers the message, it shows here as a dashed line of its own.';
const NOTE = 'Select an LRU or bus to see its properties. Its name opens its page. A dashed line lists its messages below.';
/** The drawing shrinks to fit the panel down to this, where its text is still readable. Below it, it scrolls. */
const SMALLEST = 0.75;

/** What is drawn. */
const DEFAULT_VIEW = { hidden: new Set() as ReadonlySet<string>, onlyConnected: false, showFlows: true };

const selectedRing: CSSProperties = { outline: '2px solid var(--text)', outlineOffset: 3 };

function describe(e: BusEntry): string {
  if (e.shape === 'link' && e.from && e.to) return `${e.kind}. Link from ${e.from} to ${e.to}.`;
  const draft = e.draft ? ' Draft.' : '';
  if (!e.devices.length) return `${e.kind}.${draft} No LRUs attached.`;
  return `${e.kind}.${draft} ${e.shape === 'bar' ? 'Shared by' : 'Attached to'} ${list(e.devices)}.`;
}

/** Width there is for the drawing. 0 until it is measured. */
function useRoom(): [number, (el: HTMLElement | null) => (() => void) | undefined] {
  const [room, setRoom] = useState(0);
  const measure = useCallback((el: HTMLElement | null) => {
    if (!el) return undefined;
    setRoom(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(() => setRoom(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [room, measure];
}

/** The overview by subsystem, or the drawing of every LRU and bus. An address that names a record is about the drawing. */
export function Topology(props: ScreenProps) {
  const { project } = useProject();
  const { show, ...named } = props.target ?? {};
  const drawing = props.param !== undefined || Object.keys(named).length > 0 || (show ? show !== 'overview' : !startsWithOverview(project));
  return drawing ? <Drawing {...props} />
    : <Overview onOpen={(subsystem) => navigate('topology', undefined, { scope: subsystem || NO_SCOPE }, true)} />;
}

function Drawing({ param, target }: ScreenProps) {
  const { project, opening, source } = useProject();
  const [view, setView] = useView('topology', DEFAULT_VIEW);
  const { hidden, onlyConnected, showFlows } = view;
  // The choice of buses is one line while all of them are shown and both checkboxes are as usual. Once it was used it stays open, so that nothing moves away.
  const [choosing, setChoosing] = useState(false);
  const setHidden = (next: ReadonlySet<string>) => { setChoosing(true); setView({ ...view, hidden: next }); };
  const setShowFlows = (next: boolean) => { setChoosing(true); setView({ ...view, showFlows: next }); };
  /** The dashed line whose messages are listed. */
  const [pair, setPair] = useState<{ from: string; to: string }>();
  const flowHeading = useRef<HTMLSpanElement>(null);
  const [room, measure] = useRoom();
  const setOnlyConnected = (next: boolean) => { setChoosing(true); setView({ ...view, onlyConnected: next }); };

  const all = project.buses.map((x) => x.name);
  const visible = useMemo(() => new Set(project.buses.map((x) => x.name).filter((name) => !hidden.has(name))), [project, hidden]);
  const protocols = [...new Set(project.buses.map((x) => x.protocol))];
  const toggle = (names: string[], show: boolean) => {
    const next = new Set(hidden);
    for (const name of names) show ? next.delete(name) : next.add(name);
    setHidden(next);
  };
  // A drawing that is filtered says so: the box stays open while any of its choices is not the usual one.
  const filtered = hidden.size > 0 || onlyConnected !== DEFAULT_VIEW.onlyConnected || showFlows !== DEFAULT_VIEW.showFlows;
  const choosable = choosing || filtered;
  const { design } = useInstances();
  const members = useMemo(() => membersOf(design), [design]);
  const { project: placed, frames } = useMemo(() => barsApart(sideBySide(project, design)), [project, design]);
  // A choice in the drawing draws the page again, and changes nothing of what is worked out here.
  const g = useMemo(() => topology(placed, { buses: visible, onlyConnected }), [placed, visible, onlyConnected]);

  // A link from Routing names a message, and only that one is then shown.
  const message = param !== undefined && !deviceById(project, param) && !busByName(project, param) ? messageById(project, param) : undefined;
  const unknown = param !== undefined && !message && !deviceById(project, param) && !busByName(project, param);
  const flows = useMemo(() => flowsOf(project), [project]);
  const open = useMemo(() => flows.filter(isOpen), [flows]);
  const about = useMemo(() => message && flows.filter((f) => f.message.id === message.id), [message, flows]);
  const carrying = new Set(about?.flatMap((f) => f.buses));
  // Room is kept for every line, so that nothing moves when they are switched on and off.
  const b = useMemo(() => boundsAround(boundsWith(g.bounds, flowLines(topology(placed), flows)), frames), [g, placed, frames, flows]);
  const marked = (f: Flow) => !!target && (!!target.publisher || !!target.receiver) && (!target.message || target.message === f.message.id) && (!target.publisher || f.publisher === target.publisher) && (!target.receiver || f.receiver === target.receiver);
  useEffect(() => { setPair(undefined); }, [param, target]);
  useEffect(() => { if (pair) flowHeading.current?.focus(); }, [pair]);
  // The page can be about one message, device or bus, and another of them be selected in it.
  const chosen = target?.device ?? target?.bus ?? (target?.message ? undefined : param);
  /** What the selected LRU reads of messages that several LRUs send. Each source is a delivery of its own. */
  const sources = useMemo(() => flows.filter((f) => f.receiver === chosen && members.has(f.message.id)), [flows, chosen, members]);
  const lit = new Set(sources.flatMap((f) => f.buses.flatMap((bus) => [dropLabel(f.publisher, bus), dropLabel(f.receiver, bus), linkLabel(f.publisher, f.receiver, bus)])));
  const lines = useMemo(() => flowLines(g, about ?? (showFlows ? flows : sources)), [g, about, showFlows, flows, sources]);
  const recordOf = (name: string) => deviceById(project, name)?.uid ?? busByName(project, name)?.id ?? name;
  const selected = chosen === undefined || message?.id === chosen ? undefined : recordOf(chosen);
  const { list: picks, tab } = useRows({
    screen: 'topology', selected, places: [...g.boxes.map((x) => x.bus), ...g.cards.map((c) => c.id), ...g.labels.map((l) => l.bus)].map((name) => [recordOf(name), recordOf(name)] as const),
    onSelect: (id) => select(id === undefined ? undefined : project.devices.some((d) => (d.uid ?? d.id) === id) ? { device: id } : { bus: id }, !!message),
  });
  const pick = (name: string) => { const id = recordOf(name); return { ...rowProps(id, id, id === selected, id === tab), className: 'topo-pick' }; };
  const picked = pair && lines.find((l) => l.from === pair.from && l.to === pair.to);
  const drawn = useMemo(() => project.devices.filter((d) => g.cards.some((c) => c.id === d.id)), [project, g]);
  const roles = (id: string) => {
    const n = (role: 'P' | 'S') => messagesAt(project, id).filter((m) => roleOf(project, m.id, id) === role).length;
    return `Publishes ${n('P')}, receiver of ${n('S')}`;
  };

  const scale = room ? Math.max(SMALLEST, Math.min(1, room / b.w)) : 1;
  const wider = room > 0 && b.w * scale > room + 1;
  const ringed = (bus: string) => chosen === bus || carrying.has(bus);
  const uid = useId().replace(/:/g, '');
  const arrowColors = [...new Set(g.lines.filter((l) => l.arrow).map((l) => l.color))];
  const markerId = (color: string) => `${uid}-arrow-${arrowColors.indexOf(color)}`;
  const at = (x: number, y: number): CSSProperties => ({ position: 'absolute', left: x - b.x, top: y - b.y });

  return (
    <Page>
      <PageHead title="LRU connectivity" lede={LEDE}>
        <Editing><button type="button" className="btn primary" onClick={() => beginBus(project, { opening, folder: source.folder }, { screen: 'topology', ...(param ? { param } : {}) })}>Add bus</button></Editing>
        {hasOverview(project) && <Go to="topology" target={{ show: 'overview' }} className="btn">Whole aircraft by subsystem</Go>}
        <Go to="routing" style={{ fontSize: 14 }}>Roles on Routing</Go>
        <Go to="messages" style={{ fontSize: 14 }}>Open message editor</Go>
      </PageHead>

      {unknown && <p className="callout warn" role="alert">{param} is not an LRU, bus or message in this project. The whole drawing is shown.</p>}
      {message && (
        <div className="callout row" role="group" aria-label="Message shown" style={{ justifyContent: 'space-between' }}>
          <span>
            Showing <b>{message.name}</b>, published by {list(publishersOf(project, message)) || 'nobody'}; receivers: {list(subscribersOf(project, message)) || 'none'}.
            {carrying.size > 0 && ` ${list([...carrying])}, outlined, ${carrying.size === 1 ? 'delivers' : 'deliver'} it.`}
            {about!.some(isOpen) && ' A dashed line is a route that no wiring delivers yet.'}
          </span>
          <Go to="topology" target={{ show: 'drawing' }} className="btn">Show every message</Go>
        </div>
      )}

      <section className="panel" aria-label="Buses shown">
        <div className="panel-head" style={choosable ? undefined : { marginBottom: 0, alignItems: 'center', justifyContent: 'flex-start' }}>
          {choosable && <h2>Buses shown</h2>}
          <span className="note" role="status">{visible.size} of {plural(all.length, 'bus', 'buses')} shown, {plural(g.cards.length, 'LRU')}</span>
          <div className="row">
            {choosable && <>
                <button type="button" className="btn" onClick={() => setHidden(new Set())} disabled={hidden.size === 0}>Show all</button>
                <button type="button" className="btn" onClick={() => setHidden(new Set(all))} disabled={visible.size === 0}>Hide all</button>
              </>}
              {!filtered && <button type="button" className="btn" aria-expanded={choosable} onClick={() => setChoosing(!choosable)}>Change</button>}
            </div>
          </div>
          {choosable && <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px 32px' }}>
            {protocols.map((protocol) => {
              const names = project.buses.filter((x) => x.protocol === protocol).map((x) => x.name);
              const on = names.filter((name) => visible.has(name)).length;
              return (
                <fieldset key={protocol} style={{ border: 0, margin: 0, padding: 0, minWidth: 180 }}>
                  <legend style={{ padding: 0, marginBottom: 6 }}>
                    <label className="topo-check" style={{ fontWeight: 600 }}>
                      <input
                        type="checkbox"
                        checked={on === names.length}
                        ref={(el) => { if (el) el.indeterminate = on > 0 && on < names.length; }}
                        onChange={(e) => toggle(names, e.target.checked)}
                      />
                      All {protocol}
                    </label>
                  </legend>
                  {project.buses.filter((x) => x.protocol === protocol).map((bus) => (
                    <label key={bus.name} className="topo-check" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0 4px 20px', fontSize: 13 }}>
                      <input type="checkbox" checked={visible.has(bus.name)} onChange={(e) => toggle([bus.name], e.target.checked)} />
                      <span className="dot" style={{ background: shade(bus.color) }} aria-hidden="true" />
                      <span>{bus.name}</span>
                      <span className="muted">{plural(devicesOn(project, bus.name).length, 'LRU')}{bus.draft ? ', provisional' : ''}</span>
                    </label>
                  ))}
                </fieldset>
              );
            })}
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 13 }}>
            <input type="checkbox" checked={onlyConnected} onChange={(e) => setOnlyConnected(e.target.checked)} />
            Hide LRUs that are on none of the buses shown
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, fontSize: 13 }}>
            <input type="checkbox" checked={!!message || showFlows} disabled={!!message} onChange={(e) => { setShowFlows(e.target.checked); setPair(undefined); }} />
            Show messages that no wiring delivers yet ({plural(open.length, 'route')})
          </label>
        </>}
      </section>

      {project.devices.length + all.length > 0 && <>
      <div className="topo-key secondary">
        <span><svg aria-hidden="true" width="36" height="8"><path d="M0 4H36" stroke="var(--text-2)" strokeWidth="2" /></svg>Wiring, in the colour of its bus</span>
        <span><svg aria-hidden="true" width="36" height="8"><path d="M0 4H36" stroke="var(--error)" strokeWidth="2" strokeDasharray="10 4 2 4" /></svg>Has its roles, not delivered by any wiring</span>
        {wider && <span className="warn">The drawing is wider than this panel. Scroll it sideways to see the rest.</span>}
      </div>
      <div ref={measure} data-scroll="topology" className={`topo-scroll${wider ? ' wider' : ''}`} role="region" aria-label="Connectivity diagram, scrolls horizontally" tabIndex={0}>
        <div style={{ width: Math.floor(b.w * scale), height: Math.ceil(b.h * scale), overflow: 'hidden' }}>
        <div data-testid="topology-canvas" {...picks} style={{ position: 'relative', width: b.w, height: b.h, fontSize: 16, ...(scale < 1 ? { transform: `scale(${scale})`, transformOrigin: '0 0' } : {}) }}>
          <svg
            aria-hidden="true"
            width={b.w}
            height={b.h}
            viewBox={`${b.x} ${b.y} ${b.w} ${b.h}`}
            style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', fill: 'none', strokeWidth: 2 }}
          >
            <defs>
              {arrowColors.map((c) => (
                <marker key={c} id={markerId(c)} orient="auto" markerWidth="5" markerHeight="5" refX="2" refY="2" overflow="visible">
                  <path d="M0 0 L4 2 L0 4 Z" fill={shade(c)} stroke="none" />
                </marker>
              ))}
            </defs>
            {g.lines.map((l, i) => (
              <path
                key={i}
                data-bus={l.bus}
                d={lineD(l)}
                strokeWidth={l.label && lit.has(l.label) ? 5 : undefined}
                stroke={shade(l.color)}
                strokeLinecap={l.dashed ? undefined : 'round'}
                strokeLinejoin="round"
                strokeDasharray={l.dashed ? '6 5' : undefined}
                markerEnd={l.arrow ? `url(#${markerId(l.color)})` : undefined}
              />
            ))}
          </svg>

          {frames.map((f) => f.members.some((x) => g.cards.some((c) => c.id === x)) && (
            <div key={f.group} aria-hidden="true" className="topo-group" style={{ ...at(f.x, f.y), width: f.w, height: f.h, padding: `4px ${FRAME_PAD}px` }}>{f.group}</div>
          ))}

          {lines.length > 0 && (
            <svg
              aria-hidden="true" width={b.w} height={b.h} viewBox={`${b.x} ${b.y} ${b.w} ${b.h}`}
              style={{ position: 'absolute', left: 0, top: 0, fill: 'none', strokeWidth: 2, pointerEvents: 'none' }}
            >
              <defs>
                <marker id={`${uid}-flow`} orient="auto" markerWidth="5" markerHeight="5" refX="2" refY="2" overflow="visible"><path d="M0 0 L4 2 L0 4 Z" style={{ fill: 'var(--error)' }} stroke="none" /></marker>
              </defs>
              {lines.map((l) => (
                <path
                  key={`${l.from}/${l.to}`} data-flow={`${l.from} to ${l.to}`} d={curveD(l.curve)} strokeDasharray="10 4 2 4"
                  style={{ stroke: 'var(--error)', strokeWidth: l === picked || l.flows.some((f) => sources.includes(f)) ? 4 : 2 }} markerEnd={`url(#${uid}-flow)`}
                />
              ))}
            </svg>
          )}

          {g.boxes.map((x) => (
            <div
              key={x.bus} {...pick(x.bus)} aria-label={x.bus} role="group"
              style={{
                ...at(x.x, x.y), width: x.w, height: BAR_H, boxSizing: 'border-box', padding: '0 16px',
                display: 'flex', alignItems: 'center', background: tint(x.fill),
                border: `1px ${x.kind === 'stub' ? 'dashed' : 'solid'} ${shade(x.color)}`, borderRadius: 4, fontSize: 14,
                ...(ringed(x.bus) ? selectedRing : {}),
              }}
            >
              <span>
                <Go to={busScreen(project, x.bus)} param={x.bus} aria-current={chosen === x.bus ? 'true' : undefined} style={{ color: 'inherit', fontWeight: 700 }}>{x.bus}</Go>
                {' · '}{x.summary}
              </span>
            </div>
          ))}

          {g.cards.map((c) => (
            <div
              key={c.id} {...pick(c.id)} aria-label={c.id} role="group"
              style={{
                ...at(c.x, c.y), width: CARD_W, height: CARD_H, boxSizing: 'border-box', padding: 8,
                display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center',
                background: 'var(--panel)', border: '1px solid var(--edge)', borderRadius: 6,
                color: 'var(--text)',
                ...(chosen === c.id ? selectedRing : {}),
              }}
            >
              <span><Go to="devices" param={c.id} aria-current={chosen === c.id ? 'true' : undefined} style={{ color: 'inherit', fontWeight: 700 }}>{c.id}</Go><br /><span style={{ fontSize: 14, color: 'var(--text-2)' }}>{c.title}</span><br /><span style={{ fontSize: 12, color: 'var(--muted)' }}>{roles(c.id)}</span></span>
            </div>
          ))}

          {g.labels.map((l) => (
            <div
              key={l.bus} {...pick(l.bus)} aria-label={l.bus} role="group"
              style={{
                ...at(l.x, l.y), width: l.w, textAlign: 'center', fontSize: 13, lineHeight: `${LABEL_H}px`,
                color: shade(l.color), background: 'var(--ground)', ...(ringed(l.bus) ? selectedRing : {}),
              }}
            >
              <Go to={busScreen(project, l.bus)} param={l.bus} aria-current={chosen === l.bus ? 'true' : undefined} style={{ color: 'inherit', textDecoration: 'none' }}>{l.text}</Go>
            </div>
          ))}

          {lines.map((l) => (
            <button
              key={`${l.from}/${l.to}`} type="button" className="topo-flow" aria-pressed={l === picked}
              aria-label={`${l.from} to ${l.to}: ${list(l.flows.map((f) => calledWithSource(project, f.message)))} not delivered`} title={list(l.flows.map((f) => calledWithSource(project, f.message)))}
              style={{ left: l.label.x - b.x, top: l.label.y - b.y, width: l.label.w, height: l.label.h }}
              onClick={() => setPair(l === picked ? undefined : { from: l.from, to: l.to })}
            >
              {l.flows.length} not delivered
            </button>
          ))}
        </div>
        </div>
      </div>

      {sources.length > 0 && (
        <p className="callout" role="status">
          {chosen} reads {list([...new Set(sources.map((f) => members.get(f.message.id)!.family))].map((family) =>
            `${family.name} from ${list(sources.filter((f) => members.get(f.message.id)!.family === family).map((f) => `${f.publisher} ${isOpen(f) ? '(not delivered)' : `(on ${list(f.buses)})`}`))}`))}.
        </p>
      )}
      <p style={{ fontSize: 13, lineHeight: '20px', color: 'var(--muted)', margin: 0 }}>{NOTE}</p></>}

      {project.messages.length > 0 && project.devices.length > 0 && (
        <>
          <FlowPanel
            project={project} all={flows} headingRef={flowHeading} marked={marked}
            title={picked ? `Not delivered from ${picked.from} to ${picked.to}` : message ? `Routes of ${calledWithSource(project, message)}` : 'Not delivered yet'}
            flows={picked ? picked.flows : about ?? open}
            empty={message ? 'It needs a publisher and a receiver before there is a route.' : flows.length ? 'Wiring delivers every message to all its receivers.' : 'No message has both a publisher and a receiver yet.'}
            onSelect={(f) => select({ message: f.message.id, publisher: f.publisher, receiver: f.receiver })}
            onAll={picked ? () => setPair(undefined) : undefined}
          />
          <RolesPanel project={project} devices={drawn} buses={project.buses.filter((x) => visible.has(x.name))} flows={flows} selected={chosen} />
        </>
      )}

      {/* For a screen reader. The same links are in the drawing, so Tab does not stop here, where nobody sees it. */}
      <section className="sr-only" aria-labelledby={`${uid}-alt`}>
        <h2 id={`${uid}-alt`}>Buses and attached LRUs</h2>
        <ul data-testid="topology-text">
          {g.entries.map((e) => (
            <li key={e.bus}><Go to={busScreen(project, e.bus)} param={e.bus} tabIndex={-1}>{e.bus}</Go>: {describe(e)}</li>
          ))}
          {frames.map((f) => <li key={`group ${f.group}`}>Redundancy group {f.group}: {list(f.members)}.</li>)}
          {lines.map((l) => <li key={`${l.from}/${l.to}`}>{l.from} to {l.to}: {list(l.flows.map((f) => calledWithSource(project, f.message)))}, not delivered by any wiring.</li>)}
        </ul>
      </section>
    </Page>
  );
}
