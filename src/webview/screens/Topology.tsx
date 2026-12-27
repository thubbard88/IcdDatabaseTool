import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import { rowProps, useRows } from '../components/inspector/rows';
import { Overview } from '../components/topology/Overview';
import { FlowPanel } from '../components/topology/FlowPanel';
import { LaneDrawing, LaneKey } from '../components/topology/LaneDrawing';
import { PlacedDrawing } from '../components/topology/PlacedDrawing';
import { RolesPanel } from '../components/topology/RolesPanel';
import { ScopeBar } from '../components/topology/ScopeBar';
import '../components/topology/topology.css';
import { Page, PageHead } from '../components/ui';
import { useInstances } from '../model/instances';
import { useProject } from '../model/store';
import { calledWithSource } from '../../core/sources';
import { useView } from '../lib/useView';
import { kindColours } from '../lib/busKinds';
import { beginBus } from '../lib/addBusSession';
import { boundsWith, flowLines, flowsOf, isOpen, type Flow } from '../../core/flows';
import { membersOf } from '../../core/instances/families';
import { entriesOf, isLarge, laneDrawing, litBy, MOST_PAIRS, pairsOf, partOf, partOfMessage, type Pair, type Part, type Scope } from '../lib/lanes';
import { arranged, isReadable } from '../lib/arrange';
import { barsApart } from '../lib/barRows';
import { boundsAround, redundancyOf, sideBySide } from '../lib/redundancyFrames';
import { hasOverview, NO_SCOPE, NO_SUBSYSTEM, startsWithOverview } from '../../core/overview';
import { focusTitle } from '../lib/content';
import { byLink, fromLink, Go, navigate, select } from '../lib/router';
import { busByName, busScreen, deviceById, list, messageById, publishersOf, subscribersOf } from '../../core/routing';
import { dropLabel, linkLabel, topology, type BusEntry } from '../../core/topology';
import { Editing } from '../components/readOnly/Editing';

const LEDE = 'How the LRUs are wired. Choosing a publisher or a receiver wires nothing: until wiring delivers the message, it shows here as a dashed line of its own.';
const NOTE = 'Select an LRU or bus to see its properties and what it is joined to. Its name opens its page. A dashed line lists its messages below.';
/** The drawing shrinks to fit the panel down to this, where its text is still readable. Below it, it scrolls. */
const SMALLEST = 0.75;

const NO_GROUP = { id: NO_SUBSYSTEM, name: 'the LRUs without a subsystem' };

/** What is drawn. */
const DEFAULT_VIEW = { hidden: new Set() as ReadonlySet<string>, showFlows: true };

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
  // From the overview to a part and back is one screen to the page around it, which moves the focus only between screens.
  const place = `${drawing} ${named.subsystem} ${named.near}`;
  useEffect(() => { if (fromLink()) focusTitle(); }, [place]);
  return drawing ? <Drawing {...props} />
    : <Overview onOpen={(subsystem) => navigate('topology', undefined, { subsystem: subsystem || NO_SCOPE }, true)} />;
}

function Drawing({ param, target }: ScreenProps) {
  const { project, opening, source } = useProject();
  // A part that is gone is not swapped for another one: the whole drawing is shown, with a line that says so.
  const near = target?.near === undefined ? undefined : deviceById(project, target.near)?.id;
  const subsystem = near !== undefined ? undefined : project.subsystems.find((s) => s.id === target?.subsystem) ?? (target?.subsystem === NO_SCOPE ? NO_GROUP : undefined);
  const scope = useMemo((): Scope => (near !== undefined ? { near } : subsystem ? { subsystem: subsystem.id } : {}), [near, subsystem]);
  const scoped = near !== undefined || !!subsystem;
  // Each part has a choice of buses of its own, so a link to one never finds its lines hidden by what was hidden elsewhere.
  const [view, setView] = useView(near !== undefined ? `topology/near/${target!.near}` : subsystem ? `topology/of/${subsystem.id}` : 'topology', DEFAULT_VIEW);
  const { hidden, showFlows } = view;
  const [choosing, setChoosing] = useState(false);
  /** The dashed line whose messages are listed. */
  const [pair, setPair] = useState<Pick<Pair, 'from' | 'to'>>();
  const flowHeading = useRef<HTMLSpanElement>(null);
  const [room, measure] = useRoom();

  // A link from Routing names a message, and only that one is then shown.
  const message = param !== undefined && !deviceById(project, param) && !busByName(project, param) ? messageById(project, param) : undefined;
  const unknown = param !== undefined && !message && !deviceById(project, param) && !busByName(project, param) ? `${param} is not an LRU, bus or message`
    : target?.near !== undefined && near === undefined ? `${target.near} is not an LRU` : target?.subsystem !== undefined && target.near === undefined && !subsystem ? `${target.subsystem} is not a subsystem` : undefined;
  const flows = useMemo(() => flowsOf(project), [project]);
  const open = useMemo(() => flows.filter(isOpen), [flows]);
  const about = useMemo(() => message && flows.filter((f) => f.message.id === message.id), [message, flows]);
  const carrying = new Set(about?.flatMap((f) => f.buses));

  const kinds = kindColours(project.buses);
  const large = isLarge(project);
  /** A choice of buses, a part, or a large project: only what is shown is laid out, close together. */
  const compact = scoped || large || hidden.size > 0;
  const part = useMemo((): Part => {
    // In a large project, one message is shown with its own LRUs and buses and nothing else.
    if (about?.length && large && !scoped) return partOfMessage(project, about, hidden);
    return partOf(project, flows, scope, hidden);
  }, [project, flows, scope, scoped, hidden, about, large]);
  const inPart = useMemo(() => (scoped ? partOf(project, flows, scope, new Set()).buses : new Set(project.buses.map((b) => b.name))), [project, flows, scope, scoped]);

  const { design } = useInstances();
  const members = useMemo(() => membersOf(design), [design]);
  const pairs = useMemo(() => pairsOf(about ?? (showFlows ? open : []), part.devices), [about, showFlows, open, part]);
  const lanes = useMemo(() => (compact ? laneDrawing(project, part, pairs.length > MOST_PAIRS ? [] : pairs, room) : undefined), [compact, project, part, pairs, room]);
  const places = useMemo(() => (compact ? undefined : barsApart(sideBySide(project, design))), [compact, project, design]);
  // A choice in the drawing draws the page again, and changes nothing of what is worked out here.
  const placed = useMemo(() => {
    if (!places) return undefined;
    const own = topology(places.project);
    // The places that the project keeps, where they can be read and fit into the panel.
    const at = isReadable(own) && !(room && own.bounds.w * SMALLEST > room) ? undefined : arranged(project, room);
    const { g, frames, captions } = at ?? { g: own, frames: places.frames, captions: [] };
    // Room is kept for every line, so that nothing moves when they are switched on and off.
    return { g, frames, captions, b: boundsAround(boundsWith(g.bounds, flowLines(g, flows)), frames) };
  }, [places, flows, project, room]);

  const marked = (f: Flow) => !!target && (!!target.publisher || !!target.receiver) && (!target.message || target.message === f.message.id) && (!target.publisher || f.publisher === target.publisher) && (!target.receiver || f.receiver === target.receiver);
  useEffect(() => { setPair(undefined); }, [param, target]);
  useEffect(() => { if (pair) flowHeading.current?.focus(); }, [pair]);
  // The page can be about one message, device or bus, and another of them be selected in it.
  const chosen = target?.device ?? target?.bus ?? (target?.message ? undefined : param);
  const chosenDevice = chosen === undefined ? undefined : deviceById(project, chosen)?.id;
  const chosenBus = chosen === undefined || chosenDevice ? undefined : busByName(project, chosen)?.name;
  const lit = useMemo(() => litBy(project, flows, { device: chosenDevice, bus: chosenBus, message: message?.id }), [project, flows, chosenDevice, chosenBus, message]);
  /** What the selected LRU reads of messages that several LRUs send. Each source is a delivery of its own. */
  const sources = useMemo(() => flows.filter((f) => f.receiver === chosen && members.has(f.message.id)), [flows, chosen, members]);
  const sent = new Set(sources.flatMap((f) => f.buses.flatMap((bus) => [dropLabel(f.publisher, bus), dropLabel(f.receiver, bus), linkLabel(f.publisher, f.receiver, bus)])));
  const curves = useMemo(() => (placed ? flowLines(placed.g, about ?? (showFlows ? flows : sources)) : []), [placed, about, showFlows, flows, sources]);

  const recordOf = (name: string) => deviceById(project, name)?.uid ?? busByName(project, name)?.id ?? name;
  const selected = chosen === undefined || message?.id === chosen ? undefined : recordOf(chosen);
  const drawnNames = lanes ? [...lanes.lanes.map((x) => x.bus), ...lanes.rows.map((x) => x.id)] : [...placed!.g.boxes.map((x) => x.bus), ...placed!.g.cards.map((c) => c.id), ...placed!.g.labels.map((l) => l.bus)];
  const { list: picks, tab } = useRows({
    screen: 'topology', selected, places: drawnNames.map((name) => [recordOf(name), recordOf(name)] as const),
    onSelect: (id) => select(id === undefined ? undefined : project.devices.some((d) => (d.uid ?? d.id) === id) ? { device: id } : { bus: id }, !!message),
  });
  const pick = (name: string) => { const id = recordOf(name); return { ...rowProps(id, id, id === selected, id === tab), className: 'topo-pick' }; };
  const picked = pair && [...(lanes ? pairs : curves)].find((l) => l.from === pair.from && l.to === pair.to);
  const onPair = (l: Pick<Pair, 'from' | 'to'>) => setPair(pair?.from === l.from && pair.to === l.to ? undefined : { from: l.from, to: l.to });
  /** As in the frames of the drawing. In the compact one, those that are apart or not drawn are named below it. */
  const redundant = useMemo(() => (lanes ? redundancyOf(project.devices).filter((x) => x.members.length > 1 && x.members.some((id) => part.devices.has(id))) : placed!.frames), [lanes, placed, project, part]);
  const apart = lanes ? redundant.filter((x) => lanes.frames.filter((f) => f.group === x.group).length > 1 || x.members.some((id) => !part.devices.has(id))) : [];
  const drawn = useMemo(() => project.devices.filter((d) => part.devices.has(d.id)), [project, part]);

  // A link to an LRU or a bus brings it into the middle of the screen, once the width of the drawing is known. What was hidden is shown for it.
  const canvas = useRef<HTMLDivElement>(null);
  const measured = room > 0;
  useEffect(() => {
    if (!byLink() || selected === undefined) return;
    const box = [...canvas.current?.querySelectorAll<HTMLElement>('[data-record]') ?? []].find((x) => x.dataset.record === selected);
    if (box) box.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    else if (hidden.size) setView({ ...view, hidden: new Set() });
    // Only when a link was followed, and not for each choice of buses after it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [param, target, measured, hidden.size === 0]);

  const { w, h } = lanes ?? placed!.b;
  const scale = room ? Math.max(SMALLEST, Math.min(1, room / w)) : 1;
  const wider = room > 0 && w * scale > room + 1;
  const ringed = (bus: string) => chosenBus === bus || carrying.has(bus);
  const uid = useId().replace(/:/g, '');

  return (
    <Page>
      <PageHead title="Topology" lede={LEDE}>
        <Editing><button type="button" className="btn primary" onClick={() => beginBus(project, { opening, folder: source.folder }, { screen: 'topology', ...(param ? { param } : {}) })}>Add bus</button></Editing>
        {hasOverview(project) ? <Go to="topology" target={{ show: 'overview' }} className="btn">Whole aircraft by subsystem</Go> : scoped && <Go to="topology" className="btn">Whole aircraft</Go>}
        <Go to="routing" style={{ fontSize: 14 }}>Roles on Routing</Go>
        <Go to="messages" style={{ fontSize: 14 }}>Open message editor</Go>
      </PageHead>

      {unknown && <p className="callout warn" role="alert">{unknown} in this project. The whole drawing is shown.</p>}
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

      <ScopeBar
        project={project} colourOf={(b) => (compact ? kinds.get(b.protocol) : undefined) ?? b.color} scope={scope} part={part} buses={project.buses.filter((b) => inPart.has(b.name))} open={choosing} onOpen={setChoosing}
        hidden={hidden} onHidden={(next) => setView({ ...view, hidden: next })}
        flows={{ shown: !!message || showFlows, locked: !!message, count: open.length, onShown: (next) => { setView({ ...view, showFlows: next }); setPair(undefined); } }}
      />

      {project.devices.length + project.buses.length > 0 && <>
      <div className="topo-key secondary">
        {lanes ? <LaneKey redundant={lanes.frames.length > 0} /> : <span><svg aria-hidden="true" width="36" height="8"><path d="M0 4H36" stroke="var(--text-2)" strokeWidth="2" /></svg>Wiring, in the colour of its bus</span>}
        {(!lanes || pairs.length > 0) && <span><svg aria-hidden="true" width="36" height="8"><path d="M0 4H36" stroke="var(--error)" strokeWidth="2" strokeDasharray="10 4 2 4" /></svg>Has its roles, not delivered by any wiring</span>}
        {wider && <span className="warn">The drawing is wider than this panel. Scroll it sideways to see the rest.</span>}
      </div>
      {lanes && pairs.length > MOST_PAIRS && <p className="warn" style={{ margin: 0, fontSize: 13 }}>Messages between {pairs.length} pairs of LRUs are not delivered by any wiring. They are listed below and not drawn.</p>}
      {part.devices.size === 0 && <p className="secondary">Nothing is shown. Choose a bus above.</p>}
      <div ref={measure} data-scroll="topology" className={`topo-scroll${wider ? ' wider' : ''}`} role="region" aria-label="Topology drawing, scrolls horizontally" tabIndex={0}>
        <div style={{ width: Math.floor(w * scale), height: Math.ceil(h * scale), overflow: 'hidden' }}>
        <div ref={canvas} data-testid="topology-canvas" className="topo-canvas" {...picks} style={{ position: 'relative', width: w, height: h, fontSize: 16, ...(scale < 1 ? { transform: `scale(${scale})`, transformOrigin: '0 0' } : {}) }}>
          {lanes
            ? <LaneDrawing g={lanes} lit={lit} chosen={chosenDevice ?? chosenBus} ringed={ringed} pick={pick} onBus={(bus) => select({ bus: recordOf(bus) }, !!message)} picked={picked} onPair={onPair} near={near} />
            : <PlacedDrawing {...placed!} lines={curves} lit={lit} sent={sent} sources={sources} chosen={chosenDevice ?? chosenBus} ringed={ringed} pick={pick} picked={picked as (typeof curves)[number] | undefined} onPair={onPair} />}
        </div>
        </div>
      </div>

      {sources.length > 0 && (
        <div className="callout" role="status">
          {/* Only these: what a single LRU sends is in the Properties panel. */}
          <h2>Messages {chosen} reads that several LRUs send</h2>
          <ul className="topo-roles">
            {[...new Set(sources.map((f) => members.get(f.message.id)!.family))].map((family) => (
              <li key={family.name}>{family.name} from {list(sources.filter((f) => members.get(f.message.id)!.family === family).map((f) => `${f.publisher} ${isOpen(f) ? '(not delivered)' : `(on ${list(f.buses)})`}`))}</li>
            ))}
          </ul>
        </div>
      )}
      <p style={{ fontSize: 13, lineHeight: '20px', color: 'var(--muted)', margin: 0 }}>
        {part.silent.length > 0 && <>Not drawn, although they are on the buses shown: {list(part.silent)}. {scoped ? `Nothing goes over these between them and ${near ?? subsystem!.name}.` : 'They do not take this message from them.'} </>}
        {apart.length > 0 && <>Redundant as well: {apart.map((x) => `${list(x.members)} (${x.group})`).join('; ')}. </>}
        {NOTE}
      </p></>}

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
          <RolesPanel project={project} devices={drawn} buses={project.buses.filter((x) => part.buses.has(x.name))} flows={flows} selected={chosen} />
        </>
      )}

      {/* For a screen reader. The same links are in the drawing, so Tab does not stop here, where nobody sees it. */}
      <section className="sr-only" aria-labelledby={`${uid}-alt`}>
        <h2 id={`${uid}-alt`}>Buses and attached LRUs</h2>
        <ul data-testid="topology-text">
          {(lanes ? entriesOf(project, part.buses) : placed!.g.entries).map((e) => (
            <li key={e.bus}><Go to={busScreen(project, e.bus)} param={e.bus} tabIndex={-1}>{e.bus}</Go>: {describe(e)}</li>
          ))}
          {redundant.map((f) => <li key={`group ${f.group}`}>Redundancy group {f.group}: {list(f.members)}.</li>)}
          {(lanes ? pairs : curves).map((l) => <li key={`${l.from}/${l.to}`}>{l.from} to {l.to}: {list(l.flows.map((f) => calledWithSource(project, f.message)))}, not delivered by any wiring.</li>)}
        </ul>
      </section>
    </Page>
  );
}
