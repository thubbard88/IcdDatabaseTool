import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { beginBus } from '../../lib/addBusSession';
import { kindColours } from '../../lib/busKinds';
import { kindWords, missingWords, overviewOf, pairId, sentWords, type Group, type Missing, type Overview as Seen, type Pair, type Way } from '../../lib/overview';
import { BOX_W, NAME_LINE, overviewDrawing, PAD, TEXT_LINE, type Drawing, type Line } from '../../lib/overviewDrawing';
import { redundancyOf } from '../../lib/redundancyFrames';
import { Go } from '../../lib/router';
import { busScreen, list, plural } from '../../lib/routing';
import { shade } from '../../lib/shade';
import { calledWithSource } from '../../lib/sources';
import { useView } from '../../lib/useView';
import { useProject } from '../../model/store';
import type { Bus, Message, Project } from '../../model/types';
import { Editing } from '../readOnly/Editing';
import { Level, Page, PageHead, Panel } from '../ui';
import './overview.css';

const LEDE = 'Which subsystems exchange messages, and by which kinds of bus. A line joins two subsystems, and its arrow points to the one that receives. Where it meets a box, the box says the kinds of bus.';
/** The drawing shrinks to fit down to this, where its text is still readable. Below it, it scrolls. */
const SMALLEST = 0.8;
/** Room for the list beside the drawing. With less, it stands above it. */
const BESIDE = 1100;
const SIDE = 324;
/** Buses named in a row, until the pair is opened. */
const SHOWN = 4;

type Choice = { group: string } | { pair: string } | undefined;

/** The whole aircraft on one screen: a box for each subsystem, a line for each two that exchange messages. `onOpen` draws the LRUs of one. */
export function Overview({ onOpen }: { onOpen: (subsystemId: string) => void }) {
  const { project, opening, source } = useProject();
  const o = useMemo(() => overviewOf(project), [project]);
  const [view, setView] = useView<{ chosen?: Choice }>('topology/overview', {});
  const [room, setRoom] = useState(0);
  const measure = useCallback((el: HTMLElement | null) => {
    if (!el) return undefined;
    setRoom(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(() => setRoom(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const beside = room === 0 || room >= BESIDE;
  const free = (room || 1236) - (beside ? SIDE : 0);
  const d = useMemo(() => overviewDrawing(o, free), [o, free]);
  const side = useRef<HTMLHeadingElement>(null);

  // What was chosen can be gone after an edit.
  const chosen = view.chosen;
  const group = chosen && 'group' in chosen ? o.groups.find((g) => g.id === chosen.group) : undefined;
  const pair = chosen && 'pair' in chosen ? o.pairs.find((x) => x.id === chosen.pair) : undefined;
  const inside = chosen && 'pair' in chosen && !pair ? o.groups.find((g) => pairId(g.id, g.id) === chosen.pair) : undefined;
  const choose = (next: Choice) => setView({ chosen: next });
  /** From the table, which is further down: the list is brought into view. */
  const show = (next: Choice) => { choose(next); requestAnimationFrame(() => { side.current?.focus({ preventScroll: true }); side.current?.scrollIntoView?.({ block: 'center' }); }); };
  const escape = (e: KeyboardEvent) => { if (e.key === 'Escape' && chosen) { e.preventDefault(); choose(undefined); } };

  return (
    <Page>
      <PageHead title="Topology" lede={LEDE}>
        <Editing><button type="button" className="btn primary" onClick={() => beginBus(project, { opening, folder: source.folder }, { screen: 'topology' })}>Add bus</button></Editing>
        <Go to="topology" target={{ show: 'drawing' }} className="btn">Every LRU and bus</Go>
      </PageHead>
      <div ref={measure} className={`ov${beside ? '' : ' narrow'}`} onKeyDown={escape}>
        <Blocks d={d} o={o} free={free} group={group ?? inside} pair={pair} choose={choose} onOpen={onOpen} />
        <aside className={`panel ov-side${chosen ? ' chosen' : ''}`} aria-label="What is chosen" style={beside ? { maxHeight: Math.max(420, Math.ceil(d.h)) } : undefined}>
          {group || inside ? <OfGroup key={(group ?? inside)!.id} o={o} group={(group ?? inside)!} heading={side} choose={choose} onOpen={onOpen} />
            : pair ? <OfPair key={pair.id} o={o} pair={pair} heading={side} choose={choose} />
              : <OfAll o={o} heading={side} choose={choose} />}
        </aside>
      </div>
      <Table o={o} chosen={pair?.id} show={show} />
    </Page>
  );
}

// ---------------------------------------------------------------------------
// The drawing

/** The colours of the kinds that carry something. */
function colours(p: Project, o: Seen): Map<string, string> {
  const sent = new Set(o.ways.flatMap((w) => w.kinds.map((k) => k.kind)));
  return new Map([...kindColours(p.buses)].flatMap(([kind, colour]) => (sent.has(kind) ? [[kind, shade(colour)] as const] : [])));
}
const colourOf = (of: Map<string, string>, x: Pair) => (x.state === 'missing' ? 'var(--error)' : x.state === 'wired' ? 'var(--muted)' : x.kinds.length === 1 ? of.get(x.kinds[0])! : 'var(--text)');

const pairWords = (x: Pair) => (x.state === 'wired' ? `${list(x.silent!.buses.map((b) => b.name))}, no message` : x.state === 'missing' ? 'Not delivered' : `${kindWords([x.ab, x.ba])}${x.missing.length ? `; ${missingWords(x.missing)} not delivered` : ''}`);

function Blocks({ d, o, free, group, pair, choose, onOpen }: { d: Drawing; o: Seen; free: number; group?: Group; pair?: Pair; choose: (c: Choice) => void; onOpen: (id: string) => void }) {
  const { project } = useProject();
  const [over, setOver] = useState<Choice>();
  const of = useMemo(() => colours(project, o), [project, o]);
  const uid = useId().replace(/:/g, '');
  const name = (id: string) => o.groups.find((g) => g.id === id)!.name;
  const at = over ?? (group ? { group: group.id } : pair ? { pair: pair.id } : undefined);
  const strong = (x: Pair) => !at || ('group' in at ? x.a === at.group || x.b === at.group : x.id === at.pair);
  const near = new Set(at ? d.lines.filter((l) => strong(l.pair)).flatMap((l) => [l.pair.a, l.pair.b]) : o.groups.map((g) => g.id));
  if (at && 'group' in at) near.add(at.group);
  const shown = at && 'pair' in at ? d.lines.find((l) => l.pair.id === at.pair) : undefined;
  const scale = Math.max(SMALLEST, Math.min(1, free / d.w));
  const head = (l: Line, i: 0 | 1) => (l.heads[i] ? `url(#${uid}-${[...of.keys()].indexOf(l.pair.kinds.length === 1 ? l.pair.kinds[0] : '')}${l.pair.state === 'missing' ? 'e' : ''})` : undefined);
  const marker = (id: string, colour: string) => (
    <marker key={id} id={`${uid}-${id}`} orient="auto-start-reverse" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="10" refX="9" refY="5"><path d="M0 0 L9 5 L0 10 Z" style={{ fill: colour }} /></marker>
  );
  // The strong lines last, so that no faint one crosses over them.
  const lines = [...d.lines].sort((a, b) => Number(strong(a.pair)) - Number(strong(b.pair)));
  return (
    <div className="ov-scroll" role="group" aria-label="Subsystems and what joins them" tabIndex={free < d.w * scale - 1 ? 0 : undefined}>
      <div style={{ width: Math.floor(d.w * scale), height: Math.ceil(d.h * scale) }}>
        <div className="ov-canvas" data-testid="overview-canvas" style={{ width: d.w, height: d.h, transform: scale < 1 ? `scale(${scale})` : undefined }} onClick={(e) => { if (e.target === e.currentTarget) choose(undefined); }}>
          <svg aria-hidden="true" width={d.w} height={d.h}>
            <defs>{[...of].map(([, colour], i) => marker(String(i), colour))}{marker('-1', 'var(--text)')}{marker('-1e', 'var(--error)')}</defs>
            {lines.map((l) => (
              <g
                key={l.pair.id} data-pair={`${name(l.pair.a)} / ${name(l.pair.b)}`} className={`ov-line ${at ? (strong(l.pair) ? 'strong' : 'faint') : ''}`}
                onClick={() => choose({ pair: l.pair.id })} onPointerEnter={() => setOver({ pair: l.pair.id })} onPointerLeave={() => setOver(undefined)}
              >
                <path className="hit" d={l.d} />
                <path
                  className="line" d={l.d} style={{ stroke: colourOf(of, l.pair) }} strokeDasharray={l.pair.state === 'missing' ? '10 4 2 4' : l.pair.state === 'wired' ? '2 5' : undefined}
                  markerStart={head(l, 0)} markerEnd={head(l, 1)}
                />
              </g>
            ))}
          </svg>
          {d.boxes.map((b) => (
            <button
              key={b.group.id} type="button" className={`ov-box ${at ? (near.has(b.group.id) ? 'near' : 'far') : ''}`} aria-pressed={group?.id === b.group.id}
              aria-label={`${b.group.name}, ${plural(b.group.lrus.length, 'LRU')}`} title={`${b.group.name}: ${list(b.group.lrus.map((x) => x.id))}`}
              style={{ left: b.x, top: b.y, width: BOX_W, height: b.h, padding: PAD - 1 }}
              onClick={(e) => { if (e.detail < 2) choose(group?.id === b.group.id ? undefined : { group: b.group.id }); }} onDoubleClick={() => onOpen(b.group.id)}
              onPointerEnter={() => setOver({ group: b.group.id })} onPointerLeave={() => setOver(undefined)}
            >
              {b.name.map((x, i) => <span key={i} className="name" style={{ lineHeight: `${NAME_LINE}px` }}>{x}</span>)}
              {b.lrus.map((x, i) => <span key={i} className="lrus" style={{ lineHeight: `${TEXT_LINE}px` }}>{x}</span>)}
              {b.missing && <span className="lrus error" style={{ lineHeight: `${TEXT_LINE}px` }}>! {b.missing} not delivered</span>}
              {b.ports.map((p, i) => {
                const own = d.lines.filter((l) => p.pairs.includes(l.pair.id));
                return <span key={i} className={`port ${p.side} ${at ? (own.some((l) => strong(l.pair)) ? 'strong' : 'faint') : ''}`} style={{ top: p.y - b.y - 8, color: colourOf(of, own[0].pair) }}>{p.words}</span>;
              })}
            </button>
          ))}
          {shown && <div className="ov-tip" style={{ left: Math.max(130, Math.min(d.w - 130, shown.at[0])), top: shown.at[1] }}>{pairWords(shown.pair)}</div>}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The list beside it

type Heading = { heading: React.RefObject<HTMLHeadingElement | null> };
const BusLink = ({ bus }: { bus: Bus }) => { const { project } = useProject(); return <><Go to={busScreen(project, bus.name)} param={bus.name}>{bus.name}</Go>{bus.draft && ' (provisional)'}</>; };
const MessageLinks = ({ messages }: { messages: Message[] }) => {
  const { project } = useProject();
  return <ul className="ov-msgs">{messages.map((m) => <li key={m.id}><Go to="messages" param={m.id}>{calledWithSource(project, m)}</Go></li>)}</ul>;
};
/** What does not arrive, each with a link to where it can be mended. */
function Lost({ of }: { of: Missing }) {
  return <>
    {of.messages.length > 0 && <MessageLinks messages={of.messages} />}
    {of.links.length > 0 && <ul className="ov-msgs">{of.links.map((bus) => <li key={bus}><Go to="discretes" param={bus}>{bus}</Go>, not wired at both ends</li>)}</ul>}
  </>;
}

function OfAll({ o, heading, choose }: { o: Seen; choose: (c: Choice) => void } & Heading) {
  const { project } = useProject();
  const of = useMemo(() => colours(project, o), [project, o]);
  const name = (id: string) => o.groups.find((g) => g.id === id)!.name;
  const silent = o.pairs.filter((x) => x.state === 'wired');
  return (
    <>
      <h2 ref={heading} tabIndex={-1}>Whole aircraft</h2>
      <p className="secondary">{plural(project.devices.length, 'LRU')} in {plural(o.groups.filter((g) => g.id).length, 'subsystem')}, {plural(project.buses.length, 'bus', 'buses')}.</p>
      <p>Choose a subsystem or a line to see its buses and messages.</p>
      <h3>Lines</h3>
      <ul className="ov-key">
        {[...of].sort(([a], [b]) => a.localeCompare(b)).map(([kind, colour]) => <li key={kind}><Sample colour={colour} />{kind}</li>)}
        {o.pairs.some((x) => x.kinds.length > 1) && <li><Sample colour="var(--text)" />Several kinds</li>}
        {o.pairs.some((x) => x.state === 'missing') && <li><Sample colour="var(--error)" dash="10 4 2 4" />Not delivered by any wiring</li>}
        {o.pairs.some((x) => x.state === 'wired' && x.drawn) && <li><Sample colour="var(--muted)" dash="2 5" />On one bus, no message</li>}
      </ul>
      {o.missing.length > 0 && <>
        <h3><Level level="Error" /> Not delivered</h3>
        <ul className="ov-rows">
          {o.missing.map((x) => <li key={`${x.from}/${x.to}`}>{name(x.from)} to {name(x.to)}: {missingWords([x])}<Lost of={x} /></li>)}
        </ul>
      </>}
      {silent.length > 0 && (
        <details>
          <summary>{plural(silent.length, 'pair')} on one bus without a message</summary>
          <ul className="ov-rows">
            {silent.map((x) => <li key={x.id}><button type="button" className="ov-link" onClick={() => choose({ pair: x.id })}>{name(x.a)} and {name(x.b)}</button></li>)}
          </ul>
        </details>
      )}
    </>
  );
}
const Sample = ({ colour, dash }: { colour: string; dash?: string }) => <svg aria-hidden="true" width="28" height="8"><path d="M0 4H28" style={{ stroke: colour }} strokeWidth="2" strokeDasharray={dash} /></svg>;

function OfGroup({ o, group, heading, choose, onOpen }: { o: Seen; group: Group; choose: (c: Choice) => void; onOpen: (id: string) => void } & Heading) {
  const others = (dir: 'from' | 'to') => o.ways.filter((w) => w[dir] === group.id && w.from !== w.to);
  const own = o.ways.find((w) => w.from === group.id && w.to === group.id);
  const missing = o.missing.filter((x) => x.from === group.id || x.to === group.id);
  const silent = o.pairs.filter((x) => x.state === 'wired' && (x.a === group.id || x.b === group.id));
  const name = (id: string) => o.groups.find((g) => g.id === id)!.name;
  const redundant = redundancyOf(group.lrus).filter((x) => x.members.length > 1);
  const row = (w: Way, other: string) => <WayRow key={other} way={w} name={<button type="button" className="ov-link" onClick={() => choose({ pair: pairId(group.id, other) })}>{name(other)}</button>} onAll={() => choose({ pair: pairId(group.id, other) })} />;
  const rows = (title: string, ways: Way[], end: 'from' | 'to') => (
    <>
      <h3>{title}</h3>
      {ways.length ? <ul className="ov-rows">{[...ways].sort((a, b) => name(a[end]).localeCompare(name(b[end]))).map((w) => row(w, w[end]))}</ul> : <p className="muted">No other subsystem.</p>}
    </>
  );
  return (
    <>
      <Head heading={heading} title={group.name} choose={choose} />
      <button type="button" className="btn primary" onClick={() => onOpen(group.id)}>{group.id ? `Open ${group.name}` : 'Open these LRUs'}</button>
      <p className="ov-lrus">{group.lrus.map((x, i) => <span key={x.uid ?? x.id}>{i ? ', ' : ''}<Go to="devices" param={x.id}>{x.id}</Go></span>)}</p>
      {redundant.length > 0 && <p>Redundant: {redundant.map((x) => `${list(x.members)} (${x.group})`).join('; ')}</p>}
      {rows('Sends to', others('from'), 'to')}
      {rows('Receives from', others('to'), 'from')}
      {own && <><h3>Between its own LRUs</h3><ul className="ov-rows"><WayRow way={own} /></ul></>}
      {missing.length > 0 && <>
        <h3><Level level="Error" /> Not delivered</h3>
        <ul className="ov-rows">{missing.map((x) => <li key={`${x.from}/${x.to}`}>{name(x.from)} to {name(x.to)}<Lost of={x} /></li>)}</ul>
      </>}
      {silent.length > 0 && <>
        <h3>On one bus, no message</h3>
        <ul className="ov-rows">{silent.map((x) => <li key={x.id}>{name(x.a === group.id ? x.b : x.a)}: {x.silent!.buses.map((b, i) => <span key={b.name}>{i ? ', ' : ''}<BusLink bus={b} /></span>)}</li>)}</ul>
      </>}
    </>
  );
}

function Head({ heading, title, choose }: { title: string; choose: (c: Choice) => void } & Heading) {
  return <div className="ov-head"><h2 ref={heading} tabIndex={-1}>{title}</h2><button type="button" className="btn" onClick={() => choose(undefined)}>Close</button></div>;
}

/** One way: how much, and on which buses of each kind. */
function WayRow({ way, name, onAll }: { way: Way; name?: ReactNode; onAll?: () => void }) {
  const buses = way.kinds.reduce((n, k) => n + k.on.length, 0);
  let left = onAll && buses > SHOWN + 1 ? SHOWN : buses;
  return (
    <li>
      {name}{name && ' '}<span className="secondary">{sentWords(way)}</span>
      {way.kinds.map((k) => {
        const on = k.on.slice(0, left);
        left -= on.length;
        return <div key={k.kind} className="ov-kind">{k.kind} × {k.on.length}{on.length > 0 && ': '}{on.map((x, i) => <span key={x.bus.name}>{i ? ', ' : ''}<BusLink bus={x.bus} /></span>)}</div>;
      })}
      {onAll && buses > SHOWN + 1 && <button type="button" className="ov-link" onClick={onAll}>All {buses} buses</button>}
    </li>
  );
}

function OfPair({ o, pair, heading, choose }: { o: Seen; pair: Pair; choose: (c: Choice) => void } & Heading) {
  const name = (id: string) => o.groups.find((g) => g.id === id)!.name;
  const link = (id: string) => <button type="button" className="ov-link" onClick={() => choose({ group: id })}>{name(id)}</button>;
  const way = (w: Way) => (
    <section key={w.from}>
      <h3>{link(w.from)} sends to {link(w.to)}</h3>
      <p className="secondary">{sentWords(w)} on {kindWords([w])}</p>
      <ul className="ov-rows">
        {w.kinds.flatMap((k) => k.on).map((x) => (
          <li key={x.bus.name}>
            <BusLink bus={x.bus} /> <span className="secondary">{x.bus.kind}</span>
            {x.messages.length > 0 && <MessageLinks messages={x.messages} />}
            {x.discretes > 0 && <div><Go to="discretes" param={x.bus.name}>{plural(x.discretes, 'discrete')}</Go></div>}
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <>
      <Head heading={heading} title={`${name(pair.a)} and ${name(pair.b)}`} choose={choose} />
      {pair.ab && way(pair.ab)}
      {pair.ba && way(pair.ba)}
      {pair.missing.map((x) => <section key={x.from}><h3><Level level="Error" /> Not delivered from {link(x.from)} to {link(x.to)}</h3><Lost of={x} /></section>)}
      {pair.silent && <p>Both are on {pair.silent.buses.map((b, i) => <span key={b.name}>{i ? ', ' : ''}<BusLink bus={b} /></span>)}, and no message passes between them.</p>}
    </>
  );
}

// ---------------------------------------------------------------------------
// The table

/** The same as a table: a row sends to a column. In it, everything can be reached by keyboard and read by a screen reader. */
function Table({ o, chosen, show }: { o: Seen; chosen?: string; show: (c: Choice) => void }) {
  const { project } = useProject();
  const way = useMemo(() => new Map(o.ways.map((w) => [JSON.stringify([w.from, w.to]), w])), [o]);
  const lost = useMemo(() => new Map(o.missing.map((m) => [JSON.stringify([m.from, m.to]), m])), [o]);
  const of = useMemo(() => colours(project, o), [project, o]);
  return (
    <Panel title="Who sends to whom" note="Each row sends to the columns. A cell says the kinds of bus.">
      <div className="scroll-x">
        <table className="ov-table">
          <thead><tr><th scope="col">Sends ↓ to →</th>{o.groups.map((g) => <th key={g.id} scope="col"><span>{g.name}</span></th>)}</tr></thead>
          <tbody>
            {o.groups.map((g) => (
              <tr key={g.id}>
                <th scope="row"><button type="button" className="ov-link" onClick={() => show({ group: g.id })}>{g.name}</button></th>
                {o.groups.map((to) => {
                  const k = JSON.stringify([g.id, to.id]);
                  const [w, m] = [way.get(k), lost.get(k)];
                  const words = [w && `${sentWords(w)} on ${kindWords([w])}`, m && `${missingWords([m])} not delivered`].filter(Boolean).join('; ');
                  return (
                    <td key={to.id} className={`${g === to ? 'own' : ''}${g !== to && chosen === pairId(g.id, to.id) ? ' chosen' : ''}`}>
                      {(w || m) && (
                        <button type="button" aria-label={`${g.name} to ${to.name}: ${words}`} title={words} onClick={() => show({ pair: pairId(g.id, to.id) })}>
                          {w?.kinds.map((x) => <span key={x.kind} style={{ color: of.get(x.kind) }}>{x.kind}</span>)}
                          {m && <span className="error">! Not delivered</span>}
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
