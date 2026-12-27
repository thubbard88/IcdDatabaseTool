import { HowTo } from '../components/HowTo';
import { readChanges } from '../../core/readChanges';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { ScreenProps } from '../App';
import { focusHere } from '../components/useArrival';
import { applyAssignment, emptyRealization, openBuses, proposeAssignment, type Proposal, type ProposedRealization } from '../../core/autoAssign';
import { transmit } from '../../core/designEdits';
import { expectedText } from '../../core/expected/carriers';
import { fillNote } from '../lib/fillNote';
import { frameItems, itemSignals, resolveSelection, type Wanted } from '../lib/frameSelection';
import type { FrameItem } from '../../core/fieldDetails';
import { findMessages } from '../lib/messageSearch';
import { useForgetOther } from '../lib/review';
import { LruLinks } from '../components/catalogue/LruLinks';
import { byLink, Go, href, navigate, currentRoute } from '../lib/router';
import type { Target } from '../../core/places';
import { selectSignal } from '../lib/selection';
import { busByName, carrierBuses, list, messageById, plural, publishersOf, realizationsOf, roleOf, signalById } from '../../core/routing';
import { delayText, outcomeTone } from '../../core/timing';
import { FieldInspector } from '../components/frame/FieldInspector';
import { FrameSettings } from '../components/frame/FrameSettings';
import { FrameHeader, FrameView } from '../components/frame/FrameView';
import { jumpTo } from '../lib/jump';
import { FrameAddress } from '../components/FrameAddress';
import { RequirementLinks } from '../components/RequirementLinks';
import { RemoveRealization, type Removing } from '../components/RemoveRealization';
import { SoftwareTrace } from '../components/SoftwareTrace';
import { StudioTabs } from '../components/StudioTabs';
import { SignalValues } from '../components/values/SignalValues';
import { SignalTable } from '../components/values/SignalTable';
import { AddMessage } from '../components/addMessage/AddMessage';
import { ADD_MESSAGE } from '../lib/addMessageSession';
import { SendPage } from '../components/between/SendPage';
import { UpgradeLrus } from '../components/upgradeLrus/UpgradeLrus';
import { UPGRADE_LRUS } from '../lib/upgradeLrusSession';
import { SEND_MESSAGE } from '../lib/between/choices';
import { MessageTools, type SharedAs } from '../components/logical/MessageTools';
import { pendingOf } from '../../core/shared';
import { ChannelTable } from '../components/analog/ChannelTable';
import { frameWord, frameLabel, frameSignals, layoutSignals, rateNote, realizationTitle } from '../../core/frames';
import { addressWords, carriesChannels, payloadRule, screenOf, valueOf } from '../../core/protocols';
import { capital } from '../../core/protocols/read';
import { useInstances } from '../model/instances';
import { useView } from '../lib/useView';
import { useProject } from '../model/store';
import { DefinitionPage } from '../components/instances/DefinitionPage';
import { useEdit } from '../components/instances/SharedGate';
import { Problems } from '../components/instances/Revisions';
import { isShared } from '../../core/instances/sharedChange';
import { transmit as send } from '../../core/instances/installations';
import { waysToSend } from '../../core/instances/sendAs';
import { entriesOf, sharedDefinition, type Entry } from '../../core/instances/tree';
import type { InstanceView } from '../lib/instances/view';
import { calledWithSource } from '../../core/sources';
import { deviceName } from '../../core/instances/values';
import type { Message, Project, Realization, Signal } from '../../core/model/types';
import './messages/messages.css';
import { useChanged, useUnapplied } from '../components/Unapplied';
import { leaving } from '../lib/openEdits';
import { Editing } from '../components/readOnly/Editing';
import { useDone } from '../components/useDone';

const addressOf = (t?: Target) => href('messages', undefined, t);
const hz = (n: number) => `${n} Hz`;
const ms = (n: number) => `${n} ms`;

function messageSignals(p: Project, m: Message): Signal[] {
  return m.signalIds.flatMap((id) => {
    const s = signalById(p, id);
    return s ? [s] : [];
  });
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="var(--muted)" strokeWidth="1.5">
      <path d={open ? 'M2 3.5 5 6.5 8 3.5' : 'M3.5 2 6.5 5 3.5 8'} />
    </svg>
  );
}

function Sidebar({ view, selected, onPick }: { view: InstanceView; /** Entry.id */ selected?: string; onPick: (entry: Entry) => void }) {
  const { project: p } = useProject();
  // Folding the tree is a view preference, not an edit: it starts from the project's default and is not saved.
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const toggle = (id: string) => setFolded((f) => ({ ...f, [id]: !(f[id] ?? !!p.subsystems.find((s) => s.id === id)?.collapsed) }));
  const [search, onSearch] = useView('messages/search', '');
  const box = useRef<HTMLInputElement>(null);
  const searching = search.trim() !== '';
  const nameOf = (x: Entry) => { const m = x.definition ? undefined : messageById(p, x.id); return m ? calledWithSource(p, m) : x.name; };
  const expectedOf = (x: Entry) => { const revision = view.design.definitions.find((y) => y.id === x.definition)?.revisions[0]; return revision && expectedText(view.design, revision.id); };
  const all = useMemo(() => entriesOf(p.messages, view.design), [p.messages, view.design]);
  const hits = new Set(searching ? findMessages(p, search).map((m) => m.id) : []);
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  // One that nobody sends is in no message, so it is found by its own name and ID.
  const found = searching ? all.filter((x) => x.messages.some((id) => hits.has(id)) || (x.definition && words.every((w) => `${x.name} ${x.id}`.toLowerCase().includes(w)))) : all;
  return (
    <nav className="msg-side" aria-label="Project tree">
      <div className="msg-grp">LRUs</div>
      <div className="msg-some fills">
        {p.devices.map((d) => (
          <Go key={d.id} to="devices" param={d.id} className="msg-tree">
            {d.id} <span className="muted">{d.title}</span>
          </Go>
        ))}
      </div>
      <div className="msg-grp">Logical messages</div>
      <div className="msg-search">
        <input ref={box} type="search" aria-label="Search messages" value={search} placeholder="Message, ID, bus, LRU or signal" onChange={(e) => onSearch(e.target.value)} />
        {/* The button goes once the box is empty, so the keyboard moves back to the box. */}
        {search !== '' && <button type="button" className="msg-btn" onClick={() => { onSearch(''); box.current?.focus(); }}>Clear search</button>}
      </div>
      <p aria-live="polite" className={searching ? 'msg-found' : 'sr-only'}>
        {!searching ? '' : found.length ? `${found.length} of ${plural(all.length, 'message')} found` : `No message matches “${search.trim()}”.`}
      </p>
      {searching && !found.length && <button type="button" className="msg-btn msg-all" onClick={() => onSearch('')}>Show all messages</button>}
      {p.subsystems.map((s) => {
        const msgs = found.filter((m) => m.subsystemId === s.id);
        if (searching && !msgs.length) return null;
        // A folded group would hide what was found, so a search shows every group open.
        const open = searching || !(folded[s.id] ?? !!s.collapsed);
        return (
          <div key={s.id}>
            {searching ? <div className="msg-tree sub">{s.name}</div> : (
              <button type="button" className="msg-tree sub" aria-expanded={open} onClick={() => toggle(s.id)}>
                <Chevron open={open} />
                <span style={{ flex: 1 }}>{s.name}</span>
                <span className="muted" style={{ fontWeight: 400 }}>{msgs.length}</span>
              </button>
            )}
            {open &&
              msgs.map((m) => (
                <button key={m.id} type="button" className="msg-tree leaf" aria-current={m.id === selected ? 'true' : undefined} onClick={() => onPick(m)}>
                  {nameOf(m)}{m.definition && <span className="muted"> · {expectedOf(m) ?? plural(m.messages.length, 'LRU')}</span>}
                </button>
              ))}
          </div>
        );
      })}
      <div className="msg-grp">Buses</div>
      {p.buses.map((b) => (
        <Go key={b.name} to={screenOf(b.protocol)} param={b.name} className="msg-tree">
          {b.name} <span className="muted">{b.kind}{b.draft ? ' · provisional' : ''}</span>
        </Go>
      ))}
    </nav>
  );
}

/** One proposed realization: why this bus, its frames, a layout preview, load and delay. */
function ProposedCard({ pr }: { pr: ProposedRealization }) {
  const { project } = useProject();
  const r = pr.realization;
  const [frameIx, setFrameIx] = useState(0);
  const [sel, setSel] = useState<{ key: string; signal?: string }>();
  const { frame } = pr.frames[Math.min(frameIx, pr.frames.length - 1)];
  const items = frameItems(frame.layout);
  const item = items.find((x) => x.key === sel?.key);
  const signals = item ? itemSignals(item) : [];
  const late = pr.margins.filter((m) => m.late);
  const slow = pr.margins.filter((m) => m.slow);
  const limited = pr.margins.filter((m) => m.limitMs !== undefined);
  return (
    <section className="msg-prop" aria-label={`Proposed ${frameWord(busByName(project, r.bus))}s on ${r.bus}`}>
      <h3>
        {r.bus} <span className="mono muted">{r.id}</span> {pr.replaces.length ? <span className="badge warn">Replaces</span> : <span className="badge ok">New</span>}
      </h3>
      <p className="secondary">{pr.reason}</p>
      <div className="mono secondary">{r.title}</div>
      {r.rateNote && <p>{r.rateNote}</p>}
      <div className="scroll-x">
        <table className="t">
          <caption className="sr-only">Frames on {r.bus}</caption>
          <thead>
            <tr>
              <th scope="col">{r.frames.some((f) => /^[0-7]{3}$/.test(f.label ?? '')) ? 'Label' : 'Frame'}</th>
              <th scope="col">Rate</th>
              <th scope="col">Payload</th>
              <th scope="col">Bits used / spare</th>
              <th scope="col">Signals</th>
            </tr>
          </thead>
          <tbody>
            {pr.frames.map((f, i) => (
              <tr key={i}>
                <th scope="row">{f.frame.label || 'Frame 1'}</th>
                <td>{hz(f.frame.rateHz)}</td>
                <td>{f.frame.payloadBytes !== undefined ? plural(f.frame.payloadBytes, 'byte') : '32-bit word'}</td>
                <td className="mono">
                  {f.bitsUsed} / {f.bitsTotal - f.bitsUsed}
                </td>
                <td>{f.signalIds.map((id) => f.layout.fields.find((x) => x.signalId === id)?.name ?? id).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="msg-prop-stats">
        <div>
          <div className="msg-label">Bits</div>
          <div>
            {pr.bitsUsed} used, {pr.bitsSpare} spare
          </div>
        </div>
        <div>
          <div className="msg-label">Bus load</div>
          <div className={pr.load.over ? 'warn' : undefined}>
            {pr.load.beforeText} → {pr.load.afterText}
            {pr.load.limitPct !== undefined && ` (limit ${pr.load.limitPct}%)`}
            {pr.load.over && ' · over limit'}
          </div>
        </div>
        <div>
          <div className="msg-label">Delay</div>
          <div className={late.length || slow.length || pr.untimed ? 'warn' : undefined}>
            {pr.untimed ? `Not worked out: ${pr.untimed}${slow.length ? `. ${plural(slow.length, 'signal')} sent too slowly for the specified delay` : ''}${late.length ? `. ${plural(late.length, 'signal')} late` : ''}` : pr.margins.length === 0 ? 'No signal states a specified delay' : slow.length ? `${plural(slow.length, 'signal')} sent too slowly for the specified delay` : late.length ? `${plural(late.length, 'signal')} late` : !limited.length ? 'Sent often enough for every specified delay' : limited.every((m) => m.status === 'bounded') ? 'All within end-to-end limits' : limited.every((m) => m.status === 'bounded' || m.status === 'estimated') ? 'None late, some by estimate only' : 'None late so far, not all delays are complete'}
          </div>
        </div>
      </div>
      {pr.margins.length > 0 && (
        <ul className="msg-margins" aria-label={`Slowest delay on ${r.bus}`}>
          {pr.margins.map((m) => (
            <li key={m.signalId} className={m.slow || outcomeTone(m) === 'error' || outcomeTone(m) === 'warn' ? 'warn' : undefined}>
              {m.name}: <span className="mono">{delayText(m)}</span>
              {m.limitMs !== undefined && <> of {ms(m.limitMs)} end to end{m.late ? ' · late' : m.status === 'bounded' ? ' · ok' : m.status === 'estimated' ? ' · by estimate only' : ' · not complete'}</>}
              {m.specifiedMs !== undefined && ` · specified delay ${ms(m.specifiedMs)}${m.slow ? ', sent too slowly for it' : ''}`}
            </li>
          ))}
        </ul>
      )}
      {pr.frames.length > 1 && (
        <div className="row" role="group" aria-label={`Preview frame on ${r.bus}`}>
          {pr.frames.map((f, i) => (
            <button key={i} type="button" className="msg-btn" aria-pressed={i === frameIx} onClick={() => setFrameIx(i)}>
              {f.frame.label}
            </button>
          ))}
        </div>
      )}
      <FrameView
        frame={frame} items={items} selected={item?.key} onSelect={(x) => setSel({ key: x.key })} mapLabel={`Proposed payload on ${r.bus}`} fieldsLabel={`Proposed fields on ${r.bus}`}
        inspector={<FieldInspector proposed realization={r} frame={frame} item={item} signalId={sel?.signal ?? (signals.length === 1 ? signals[0] : undefined)} onSignal={(signal) => item && setSel({ key: item.key, signal })} />}
      />
    </section>
  );
}

function AutoAssignPanel({ message, onApplied, onClose }: { message: Message; onApplied: (ids: string[]) => void; onClose: () => void }) {
  const { project: p } = useProject();
  const edit = useEdit();
  const [replace, setReplace] = useState(false);
  const proposal: Proposal = useMemo(() => proposeAssignment(p, message.id, { replace }), [p, message.id, replace]);
  const apply = () => {
    edit((q) => applyAssignment(q, proposeAssignment(q, message.id, { replace })), () => onApplied(proposal.realizations.map((r) => r.realization.id)));
  };
  const busNames = proposal.realizations.map((r) => r.realization.bus);
  return (
    <section className="msg-auto" aria-labelledby="msg-auto-title">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3 id="msg-auto-title">Auto-assign preview · {calledWithSource(p, message)}</h3>
        <Editing><label className="msg-check">
          <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
          Replace the frames already on these buses
        </label></Editing>
      </div>
      <p className="secondary" style={{ fontSize: 13 }}>
        Nothing changes until you apply. Buses are chosen so every receiver is reached with as few as possible; fields are sized from each signal’s range and
        resolution and grouped by the rate they need.
      </p>
      {proposal.empty ? (
        <p className="callout">{proposal.empty}</p>
      ) : (
        <p>
          <strong>
            Proposed: put it on {list(busNames)}.
          </strong>
        </p>
      )}
      {proposal.skipped.length > 0 && (
        <p className="secondary" style={{ fontSize: 13 }}>
          Left as they are: {list(proposal.skipped.map((x) => `${x.bus} (${x.realizationIds.join(', ')})`))}. Tick “Replace the frames already on these buses” to redo{' '}
          {proposal.skipped.length === 1 ? 'it' : 'them'}.
        </p>
      )}
      {proposal.warnings.length > 0 && (
        <div className="callout warn">
          <div className="msg-label warn">Warnings ({proposal.warnings.length})</div>
          <ul className="msg-warnings">
            {proposal.warnings.map((w) => (
              <li key={w}>Warning: {w}</li>
            ))}
          </ul>
        </div>
      )}
      {proposal.realizations.map((pr) => (
        <ProposedCard key={pr.realization.id + pr.realization.bus} pr={pr} />
      ))}
      <div className="row">
        <Editing><button type="button" className="btn primary" disabled={proposal.realizations.length === 0} onClick={apply}>
          Apply
        </button></Editing>
        <button type="button" className="btn" onClick={onClose}>
          Discard
        </button>
      </div>
    </section>
  );
}

const NEW_WAY = 'new';

function AddRealizationForm({ message, onAdded, onClose }: { message: Message; onAdded: (id: string) => void; onClose: () => void }) {
  const { project: p } = useProject();
  const edit = useEdit();
  const buses = useMemo(() => openBuses(p, message.id), [p, message.id]);
  const rates = messageSignals(p, message).flatMap((s) => (s.rateHz !== undefined ? [s.rateHz] : []));
  const [bus, setBus] = useState(buses[0]?.name ?? '');
  const [rate, setRate] = useState(String(rates.length ? Math.max(...rates) : 10));
  const rateHz = Number(rate);
  const view = useInstances();
  // An LRU that shares the message sends it as the others do, unless another way is asked for.
  const { encodings, ports, problem } = useMemo(() => waysToSend(view.design, message.id, buses.find((b) => b.name === bus)?.id ?? ''), [view.design, message.id, buses, bus]);
  const [way, setWay] = useState<string>();
  const [port, setPort] = useState('');
  useUnapplied('realization', 'Put on a bus', useChanged([bus, rate, way, port]));
  const [failed, setFailed] = useState<string[]>([]);
  const encodingId = way === NEW_WAY ? undefined : (encodings.find((e) => e.id === way) ?? encodings[0])?.id;
  const through = (ports.find((x) => x.id === port) ?? ports[0])?.id;
  const valid = buses.some((b) => b.name === bus) && (encodingId ? !problem : Number.isFinite(rateHz) && rateHz > 0);
  const pubs = publishersOf(p, message);
  const fill = useMemo(() => (bus ? fillNote(p, message.id, bus) : undefined), [p, message.id, bus]);
  const create = () => {
    if (!valid) return;
    if (encodingId) {
      const done = view.run((d, newId) => send(d, message.id, { bus: buses.find((b) => b.name === bus)!.id!, port: through, encodingId }, newId));
      setFailed(done.problems);
      if (!done.problems.length) onAdded(done.design.realizations[done.design.realizations.length - 1].id);
      return;
    }
    // Before the edit, which uses the ID up.
    const { id } = emptyRealization(p, message.id, bus, rateHz);
    edit((q) => transmit(q, emptyRealization(q, message.id, bus, rateHz)), () => onAdded(id));
  };
  return (
    <form
      className="msg-auto"
      aria-labelledby="msg-add-title"
      onSubmit={(e) => {
        e.preventDefault();
        create();
      }}
    >
      <h3 id="msg-add-title">Put on a bus · {calledWithSource(p, message)}</h3>
      {buses.length === 0 ? (
        <p className="callout">
          {pubs.length !== 1
            ? `${calledWithSource(p, message)} needs exactly one sender before it can go on a bus.`
            : `${calledWithSource(p, message)} is already on every bus ${pubs[0]} transmits on.`}
        </p>
      ) : (
        <Editing><div className="row" style={{ alignItems: 'flex-end' }}>
          <label className="field">
            <span>Bus</span>
            <select value={bus} onChange={(e) => setBus(e.target.value)}>
              {buses.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name} · {b.kind}
                </option>
              ))}
            </select>
          </label>
          {encodings.length > 0 && (
            <label className="field">
              <span>Sent as</span>
              <select value={encodingId ?? NEW_WAY} onChange={(e) => setWay(e.target.value)}>
                {encodings.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
                <option value={NEW_WAY}>Another way, new in the definition</option>
              </select>
            </label>
          )}
          {encodingId && ports.length > 1 && (
            <label className="field">
              <span>Port</span>
              <select value={through} onChange={(e) => setPort(e.target.value)}>{ports.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
            </label>
          )}
          {!encodingId && <label className="field">
            <span>Transmit rate (Hz)</span>
            <input type="number" min="0.1" step="any" value={rate} onChange={(e) => setRate(e.target.value)} style={{ width: 110 }} />
          </label>}
          <button type="submit" className="btn primary" disabled={!valid}>
            Create
          </button>
        </div></Editing>
      )}
      {encodingId && problem && <p className="warn" role="status">{problem}</p>}
      <Problems title="Nothing was changed" problems={failed} />
      {!encodingId && fill && <p aria-live="polite" className={fill.fills ? 'secondary' : 'warn'} style={{ fontSize: 13 }}>{fill.text}</p>}
      <div className="row">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function PhysicalLayer({ message, target, onChange, shown }: {
  message: Message; target?: Target; onChange: (signalId: string) => void;
  /** Told which realization is on show. */
  shown: RefObject<Realization | undefined>;
}) {
  const { project: p } = useProject();
  const realizations = realizationsOf(p, message.id, true);
  const [panel, setPanel] = useState<'auto' | 'add'>();
  const [status, setStatus] = useDone();
  // A choice made here goes into the address, for Back and for the properties beside the page. What an address cannot name, such as
  // spare bits, is held here until another link arrives. It is checked against the project on every draw, so it cannot outlive what it names.
  const [picked, setPicked] = useState<{ from?: Target; to: string; wanted: Wanted }>();
  const wanted: Wanted = picked && (picked.from === target || picked.to === addressOf(target)) ? picked.wanted : target ?? {};
  const { realization: real, frame, item, signal, receiver, missing } = resolveSelection(p, message, wanted);
  const finding = target?.finding;
  const [removing, setRemoving] = useState<Removing>();
  const asker = useRef<HTMLElement | null>(null);
  const want = (w: Wanted) => {
    setRemoving(undefined);
    const { item: other, ...named } = w;
    const only = other?.startsWith('signal:') ? other.slice(7) : undefined;
    const next: Target = { ...named, ...(currentRoute().param ? {} : { message: message.id }), ...(only ? { signal: only } : {}), ...(finding ? { finding } : {}) };
    setPicked({ from: target, to: addressOf(next), wanted: { ...w, ...(finding ? { finding } : {}) } });
    selectSignal(next);
  };
  const askRemove = (what: Removing, from: HTMLElement) => {
    asker.current = from;
    setStatus('');
    setRemoving(what);
  };
  const here = { realization: real?.id, frame: frame?.id };
  const bus = real && busByName(p, real.bus);
  const note = real && rateNote(p, real);
  const carried = real && frame ? frameSignals(p, real, frame) : undefined;
  const items = frameItems(frame?.layout, carried?.signalIds);
  const wantItem = (x: FrameItem): Wanted => {
    const signals = itemSignals(x);
    return { ...here, ...('field' in x ? { field: x.key, ...(signals.length === 1 ? { signal: signals[0] } : {}) } : { item: x.key }) };
  };
  useEffect(() => { shown.current = real; });

  // Following a link, or answering "no longer there", moves the focus to what was found or to the message saying it was not.
  const box = useRef<HTMLDivElement>(null);
  const seen = useRef<Target>(undefined);
  const due = useRef(false);
  useEffect(() => {
    if (seen.current !== target) {
      seen.current = target;
      // Not for a choice made on this page or beside it, where the focus is right, nor on Back, which puts it where it was.
      if (byLink()) due.current = !!target;
    }
    if (!due.current) return;
    due.current = false;
    const find = (css: string) => box.current?.querySelector<HTMLElement>(css);
    const el = find('.frame-missing') ?? find('.frame-seg[aria-pressed="true"]') ?? find('.frame-name[aria-pressed="true"]') ?? find('.frame-head');
    focusHere(el);
    el?.scrollIntoView?.({ block: 'center' });
  });
  // A link to one box of a frame goes on to it.
  useEffect(() => {
    if (!target?.box || !byLink()) return;
    const el = box.current?.querySelector<HTMLElement>(`[data-box="${target.box}:${target.frame}"]`);
    el?.scrollIntoView?.({ block: 'center' });
    return focusHere(el);
  }, [target]);

  const said = useRef<HTMLParagraphElement>(null);
  const forgetOther = useForgetOther();
  const open = (which: 'auto' | 'add') => {
    leaving(() => {
      setStatus('');
      setPanel(panel === which ? undefined : which);
    }, 'realization');
  };
  return (
    <section id="msg-layout" tabIndex={-1} className="panel jumped" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <StudioTabs
        active="messages" message={message} onLeave={(to) => { if (to === 'checks') forgetOther(finding); }}
        at={{ ...here, ...(item && 'field' in item ? { field: item.key } : {}), signal, receiver, finding }}
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <h2>Physical layer · frames</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="group" aria-label="Frames by bus">
          {realizations.map((r) => (
            <button key={r.id} type="button" className="msg-btn" aria-pressed={r.id === real?.id} onClick={() => want({ realization: r.id })}>
              {r.bus}
              {r.example ? ' (example)' : ''}
            </button>
          ))}
          <Editing><button type="button" className="msg-btn dashed" aria-expanded={panel === 'add'} onClick={() => open('add')}>
            Put on a bus
          </button>
          <button type="button" className="msg-btn accent" aria-expanded={panel === 'auto'} onClick={() => open('auto')}>
            Auto-assign from requirements
          </button></Editing>
        </div>
      </div>
      <p ref={said} tabIndex={-1} role="status" className={status ? 'ok' : 'sr-only'} style={{ fontSize: 13 }}>
        {status}
      </p>
      {panel === 'auto' && (
        <AutoAssignPanel
          message={message}
          onClose={() => {
            setPanel(undefined);
            setStatus('Auto-assign discarded; nothing changed.');
          }}
          onApplied={(ids) => {
            setPanel(undefined);
            want({ realization: ids[0] });
            setStatus(`Applied: ${list(ids)}.`);
          }}
        />
      )}
      {panel === 'add' && (
        <AddRealizationForm
          message={message}
          onClose={() => setPanel(undefined)}
          onAdded={(id) => {
            setPanel(undefined);
            want({ realization: id });
            setStatus(`Added ${id}.`);
          }}
        />
      )}
      <div ref={box} style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
      {missing && (
        <div className="callout warn frame-missing" role="alert" tabIndex={-1}>
          <p>{missing.text}{missing.choices.length > 0 && ' Choose from:'}</p>
          {missing.choices.length > 0 && (
            <div className="chips">
              {missing.choices.map((c) => (
                <button
                  key={c.label} type="button" className="chip"
                  onClick={() => {
                    due.current = true;
                    want(c.wanted);
                  }}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {!real ? (
        realizations.length === 0 && <p className="muted" style={{ fontSize: 13 }}>This message is on no bus yet. Put it on a bus to give it a frame.</p>
      ) : (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="mono secondary" style={{ flex: '1 1 260px', minWidth: 0, overflowWrap: 'anywhere' }}>{realizationTitle(p, real)}</div>
              <Editing><button type="button" className="msg-btn" onClick={(e) => askRemove({ realization: real.id }, e.currentTarget)}>Take off {real.bus}{(real.frames.length || real.channels?.length || 0) > 1 ? ` (${real.frames.length || real.channels!.length} ${frameWord(bus)}s)` : ''}</button></Editing>
            </div>
            {note && <div className={!note.ok ? 'error' : note.open ? 'warn' : 'ok'} style={{ fontSize: 13 }}>{note.text}</div>}
          </div>
          {removing?.realization === real.id && (
            <RemoveRealization
              asked={removing}
              onCancel={() => {
                setRemoving(undefined);
                asker.current?.focus();
              }}
              onRemoved={(text) => {
                want(removing.frame ? { realization: real.id } : {});
                setStatus(text);
                // The button that asked may have gone with the record, so the focus goes to what happened.
                said.current?.focus();
              }}
            />
          )}
          {bus && carriesChannels(bus) ? <ChannelTable project={p} realizations={[real]} /> : <div className="scroll-x">
            <table className="t" aria-label={`${capital(frameWord(bus))}s on ${real.bus}`} style={{ minWidth: 640 }}>
              <thead>
                <tr><th scope="col">{addressWords(bus).isName ? addressWords(bus).title : capital(frameWord(bus))}</th><th scope="col">Frame ID</th><th scope="col">Rate</th><th scope="col">Payload</th><th scope="col">Signals</th><th scope="col">Layout</th>{real.frames.length > 1 && <th scope="col"><span className="sr-only">Remove</span></th>}</tr>
              </thead>
              <tbody>
                {real.frames.map((f) => {
                  const carried = frameSignals(p, real, f);
                  return (
                    <tr key={f.id} className={f.id === frame?.id && real.frames.length > 1 ? 'selected' : undefined}>
                      <th scope="row">
                        {real.frames.length > 1
                          ? <button type="button" className="msg-btn" aria-pressed={f.id === frame?.id} onClick={() => want({ realization: real.id, frame: f.id })}>{frameLabel(bus, f) ?? f.id}</button>
                          : frameLabel(bus, f) ?? `Only ${frameWord(bus)}`}
                      </th>
                      <td><FrameAddress frameId={f.id} /></td>
                      <td>{hz(f.rateHz)}</td>
                      <td>{f.payloadBytes !== undefined ? plural(f.payloadBytes, 'byte') : (bus && valueOf(payloadRule(bus.protocol))?.fixed?.text) ?? '—'}</td>
                      <td>{carried.ambiguous ? <span className="warn">Not stated</span> : carried.signalIds.map((id) => signalById(p, id)?.name ?? id).join(', ')}</td>
                      <td>{f.layout ? 'Defined' : <span className="warn">Not defined</span>}</td>
                      {real.frames.length > 1 && (
                        <td><Editing><button type="button" className="msg-btn" aria-label={`Remove ${frameWord(bus)} ${f.label ?? f.id}`} onClick={(e) => askRemove({ realization: real.id, frame: f.id }, e.currentTarget)}>Remove</button></Editing></td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>}
          {frame && (
            <>
              <FrameHeader message={message} realization={real} frame={frame} />
              <FrameSettings key={frame.id} realization={real} frame={frame} />
              {carried?.ambiguous && <p className="warn" style={{ fontSize: 13 }}>The data does not say which signals this frame carries.</p>}
              <div id="msg-bits" tabIndex={-1} className="jumped"><FrameView
                frame={frame} items={items} selected={item?.key} onSelect={(x) => want(wantItem(x))} note={real.note}
                inspector={
                  <FieldInspector
                    realization={real} frame={frame} item={item} signalId={signal} receiver={receiver} finding={finding} onChange={onChange}
                    onSignal={(id) => item && want({ ...wantItem(item), signal: id })}
                    onReceiver={(id) => item && want({ ...wantItem(item), signal, receiver: id })}
                  />
                }
              /></div>
            </>
          )}
        </>
      )}
      </div>
    </section>
  );
}

/** Where a signal of the message is looked at: on the bus on show if that sends it in one frame, or else in the only place there is. With several, nobody has said which. */
function placeIn(p: Project, m: Message, on: Realization | undefined, id: string): Target {
  const framesOf = (r: Realization) => r.frames.filter((f) => frameSignals(p, r, f).signalIds.includes(id) || layoutSignals(f.layout).includes(id));
  const places = (r: Realization) => framesOf(r).map((f): Target => ({ realization: r.id, frame: f.id, signal: id }));
  const here = on ? places(on) : [];
  const all = realizationsOf(p, m.id).flatMap(places);
  return here.length === 1 ? here[0] : all.length === 1 ? all[0] : { ...(here.length ? { realization: on!.id } : {}), signal: id };
}

/** Who sends and receives the message, each with the way to where that is changed. */
function PubSub({ message }: { message: Message }) {
  const { project: p } = useProject();
  const { design } = useInstances();
  const rows = (['P', 'S'] as const).flatMap((role) => p.devices.filter((d) => roleOf(p, message.id, d.id) === role).map((d) => ({ role, device: d.id })));
  return (
    <section className="panel jumped" id="msg-receivers" tabIndex={-1}>
      <h2 style={{ marginBottom: 12 }}>Senders and receivers</h2>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
        {rows.length === 0 && <div className="muted">No sender or receiver assigned.</div>}
        {rows.map(({ role, device }) => (
          <div key={device} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className={'mono msg-role ' + (role === 'P' ? 'pub' : 'sub')} title={role === 'P' ? undefined : 'receives'}>{role === 'P' ? <><span aria-hidden="true">S</span><span className="sr-only">sends</span></> : <><span aria-hidden="true">R</span><span className="sr-only">receives</span></>}</span>
            <span style={{ flex: 1 }}><LruLinks project={p} design={design} name={device} from={calledWithSource(p, message)} /></span>
            <span className="mono muted">{carrierBuses(p, message.id, device).join(', ') || 'No bus'}</span>
          </div>
        ))}
      </div>
      <p className="muted" style={{ marginTop: 14, fontSize: 13 }}>A receiver is chosen on Receives of the LRU. The sender, and a receiver that Receives cannot list, on <Go to="routing" param={message.id}>Routing</Go>.</p>
    </section>
  );
}

function Traceability({ message }: { message: Message }) {
  return (
    <section className="panel">
      <h2 style={{ marginBottom: 12 }}>Traceability</h2>
      <div className="msg-label">System requirements</div>
      <RequirementLinks key={message.id} message={message} />
      <SoftwareTrace message={message} />
    </section>
  );
}

function Editor({ message, target, shared }: { message: Message; target?: Target; /** Below the page of its definition. */ shared?: SharedAs }) {
  const { project: p } = useProject();
  const called = calledWithSource(p, message);
  const signals = messageSignals(p, message);
  // Counted, so that asking again from further down the page brings the open signal back into view.
  const [open, setOpen] = useState<{ id?: string; asked: number; note?: string }>({ asked: 0 });
  const show = (id?: string, note?: string) => setOpen((o) => ({ id, asked: o.asked + 1, note }));
  const shown = signals.find((s) => s.id === open.id);
  const table = useRef<HTMLDivElement>(null);
  /** The realization on show below, which a signal chosen in the table stays on. */
  const below = useRef<Realization>(undefined);
  const pick = (id?: string) => {
    selectSignal(id === undefined ? undefined : { message: message.id, ...placeIn(p, message, below.current, id) });
  };
  const subsystem = p.subsystems.find((s) => s.id === message.subsystemId);
  const rates = signals.flatMap((s) => (s.rateHz !== undefined ? [s.rateHz] : []));
  const latencies = signals.flatMap((s) => (s.latencyMs !== undefined ? [s.latencyMs] : []));
  const touched = readChanges(p, pendingOf(p)).filter((i) => (i.collection === 'messages' || i.collection === 'roles') && i.id === message.id);
  const status = touched.some((i) => i.collection === 'messages' && i.kind === 'added') ? 'Added' : touched.length ? 'Modified' : 'Unchanged';
  const stats: [string, string, string?][] = [
    ['Signals', String(signals.length)],
    ['Fastest rate required', rates.length ? hz(Math.max(...rates)) : '—'],
    ['Shortest specified delay', latencies.length ? ms(Math.min(...latencies)) : '—'],
    ['Status', status, status === 'Modified' ? 'warn' : status === 'Added' ? 'ok' : undefined],
  ];
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 32px', alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <div style={{ minWidth: 0 }}>
          <div className="mono muted">
            {subsystem?.name ?? message.subsystemId} › {message.name} · {message.id}
          </div>
          {shared ? <h2 data-instance tabIndex={-1} style={{ margin: '4px 0 6px', outline: 'none' }}>{called}</h2> : <h1 style={{ margin: '4px 0 6px' }}>{called}</h1>}
          {shared && <p className="secondary" style={{ maxWidth: 620 }}>From here down: the message as {list(publishersOf(p, message)) || 'nobody'} sends it. Its signals and layout are those of {shared.name}{shared.lrus.length > 1 && `, so a change of them is for ${list(shared.lrus)}`}.</p>}
          {!shared && message.description && <p style={{ color: 'var(--text-2)', maxWidth: 620, lineHeight: 1.5 }}>{message.description}</p>}
          <HowTo />
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px 28px' }}>
          {stats.map(([label, value, tone]) => (
            <div key={label}>
              <div className="msg-stat-label">{label}</div>
              <div className={'msg-stat-value' + (tone ? ' ' + tone : '')}>{value}</div>
            </div>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
        <div ref={table} style={{ flex: '999 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 24 }}>
          <SignalTable message={message} signals={signals} open={shown?.id} onOpen={show} selected={target?.signal} onSelect={pick} />
        </div>
        <aside style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 24 }}>
          <PubSub message={message} />
          <Traceability message={message} />
        </aside>
      </div>
      {/* Full width, so that what is needed and what is sent stand side by side. */}
      {shown && (
        <SignalValues
          key={`${shown.id} ${open.asked}`} messageId={message.id} signal={shown} note={open.note}
          onClose={() => {
            show();
            [...table.current?.querySelectorAll<HTMLElement>('[data-edit]') ?? []].find((x) => x.dataset.edit === shown.id)?.focus();
          }}
          onReplaced={(id) => show(id, `${id} now stands in for ${shown.id}, which is retired. What each bus sends is unchanged, and is compared with the new need below.`)}
        />
      )}
      {/* Full width, so that the map and its inspector fit side by side. */}
      <PhysicalLayer key={message.id} message={message} target={target} onChange={show} shown={below} />
    </>
  );
}

export function Messages(props: ScreenProps) {
  if (props.param === SEND_MESSAGE) return <SendPage target={props.target} />;
  if (props.param === UPGRADE_LRUS) return <UpgradeLrus target={props.target} />;
  return props.param === ADD_MESSAGE ? <AddMessage target={props.target} /> : <MessageScreen {...props} />;
}

function MessageScreen({ param, target }: ScreenProps) {
  const { project } = useProject();
  const view = useInstances();
  const [picked, setPicked] = useState<{ from?: string; id: string }>();
  const wanted = param === undefined ? target?.definition : undefined;
  const owner = wanted === undefined ? undefined : view.design.definitions.find((x) => x.id === wanted);
  const page = owner && isShared(view.design, owner) ? owner : undefined;
  // A definition that nothing shares is shown as its only message.
  const only = owner && !page ? view.design.messages.find((m) => owner.revisions.some((r) => r.id === m.definition))?.id : undefined;
  const from = only ?? param ?? target?.message;
  // A new param from the URL wins over an earlier click.
  const chosen = picked && picked.from === param && wanted === undefined ? picked.id : from;
  // A link may name only the realization or frame; it still says which message.
  const asked = !chosen && (target?.realization || target?.frame);
  const named = asked ? project.realizations.find((r) => r.id === target?.realization || r.frames.some((f) => f.id === target?.frame))?.messageId : chosen;
  const message = wanted !== undefined && !only ? undefined : named || asked ? project.messages.find((m) => m.id === named) : project.messages[0];
  const definition = page ?? sharedDefinition(view.design, message?.id);
  const revision = definition?.revisions.find((r) => r.id === view.design.messages.find((m) => m.id === message?.id)?.definition);
  const shared = revision && {
    name: `${revision.name} ${revision.label}`, released: revision.state !== 'working',
    lrus: view.design.messages.filter((m) => m.definition === revision.id).map((m) => (m.publisher ? deviceName(view.design, m.publisher) : m.id)),
  };
  const open = (id: string) => {
    leaving(() => {
      setPicked({ from: param, id });
      navigate('messages', id);
    });
  };
  // Opened from the page of its definition, an LRU is further down than the screen reaches.
  const main = useRef<HTMLElement>(null);
  const due = useRef(false);
  useEffect(() => {
    if (!due.current) return;
    due.current = false;
    const head = main.current?.querySelector<HTMLElement>('[data-instance]');
    focusHere(head);
    head?.scrollIntoView?.({ block: 'start' });
  });
  // "Open the sender" and "Open what is expected" lead to the Edit of the word that differs. This runs after what the
  // frame below does on arrival, so it has the last word.
  useEffect(() => {
    if (target?.show !== 'word' || !byLink()) return;
    const word = view.design.realizations.flatMap((r) => r.frames).find((f) => f.id === target.frame)?.of ?? target.frame;
    const edit = main.current?.querySelector<HTMLElement>(`[data-word="${word}"]`);
    edit?.scrollIntoView?.({ block: 'center' });
    return focusHere(edit);
  }, [target]);
  return (
    <div className="msg-shell">
      <Sidebar view={view} selected={definition?.id ?? message?.id} onPick={(x) => (x.definition ? navigate('messages', undefined, { definition: x.definition }) : open(x.id))} />
      <main ref={main} className="msg-main">
        <MessageTools message={message} shared={shared} />
        {/* Above the definition too, which pushes the frames of the message far down. */}
        {message && (
          <nav aria-label="On this page" className="row" style={{ fontSize: 13 }}>
            <button type="button" className="jump" onClick={() => jumpTo('msg-bits', 'msg-layout')}>Bits and layout</button>
            <button type="button" className="jump" onClick={() => jumpTo('msg-receivers')}>Receivers</button>
          </nav>
        )}
        {definition && (
          <DefinitionPage
            key={definition.id} view={view} definition={definition} messageId={message?.id} asked={wanted === undefined ? undefined : target} onInstance={(id) => { due.current = true; open(id); }} onGone={() => navigate('messages')}
            revisionId={wanted === undefined ? undefined : target?.revision} onRevision={(revision) => navigate('messages', undefined, { definition: definition.id, revision })}
          />
        )}
        {message ? <Editor key={message.id} message={message} target={chosen === from ? target : undefined} shared={shared} />
          : definition ? null
          : project.messages.length === 0 && wanted === undefined ? <><h1 style={{ margin: '4px 0 6px' }}>Messages</h1><p className="muted">No messages in this project yet. <HowTo /></p></>
          : <p className="callout warn" role="alert">{wanted ?? (named || asked)} is no longer in this project. Choose a message from the project tree.</p>}
      </main>
    </div>
  );
}
