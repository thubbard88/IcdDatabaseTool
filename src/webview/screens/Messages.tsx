import { useMemo, useState } from 'react';
import type { ScreenProps } from '../App';
import { applyAssignment, emptyRealization, openBuses, proposeAssignment, type Proposal, type ProposedRealization } from '../lib/autoAssign';
import { deviceMessages } from '../lib/coverage';
import { layoutRows } from '../lib/layout';
import { Go, navigate } from '../lib/router';
import { busByName, carrierBuses, list, plural, publishersOf, realizationsOf, roleOf, signalById } from '../lib/routing';
import { marginText, outcomeTone } from '../lib/timing';
import { FrameAddress } from '../components/FrameAddress';
import { pendingItems } from '../lib/changes';
import { frameSignals, rateNote, realizationTitle } from '../lib/frames';
import { useProject } from '../model/store';
import type { Layout, Message, Project, Realization, Signal } from '../model/types';
import './messages/messages.css';

/** Device whose software mapping is shown under Traceability, as in the design. */
const MAPPING_DEVICE = 'FCC-A';

const SIGNALS_NOTE =
  "Signals are global definitions with unique names, shared by every message and bus that carries them. A signal's specification is fixed: changing its range, resolution, rate, latency or bandwidth creates a new signal with a new ID.";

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

function Sidebar({ selectedId, onPick }: { selectedId?: string; onPick: (id: string) => void }) {
  const { project: p } = useProject();
  // Folding the tree is a view preference, not an edit: it starts from the project's default and is not saved.
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const toggle = (id: string) => setFolded((f) => ({ ...f, [id]: !(f[id] ?? !!p.subsystems.find((s) => s.id === id)?.collapsed) }));
  return (
    <nav className="msg-side" aria-label="Project tree">
      <div className="msg-grp">Devices</div>
      {p.devices.map((d) => (
        <Go key={d.id} to="devices" param={d.id} className="msg-tree">
          {d.id} <span className="muted">{d.title}</span>
        </Go>
      ))}
      <div className="msg-grp">Logical messages</div>
      {p.subsystems.map((s) => {
        const msgs = p.messages.filter((m) => m.subsystemId === s.id);
        const open = !(folded[s.id] ?? !!s.collapsed);
        return (
          <div key={s.id}>
            <button type="button" className="msg-tree sub" aria-expanded={open} onClick={() => toggle(s.id)}>
              <Chevron open={open} />
              <span style={{ flex: 1 }}>{s.name}</span>
              <span className="muted" style={{ fontWeight: 400 }}>{msgs.length}</span>
            </button>
            {open &&
              msgs.map((m) => (
                <button key={m.id} type="button" className="msg-tree leaf" aria-current={m.id === selectedId ? 'true' : undefined} onClick={() => onPick(m.id)}>
                  {m.name}
                </button>
              ))}
          </div>
        );
      })}
      <div className="msg-grp">Buses and links</div>
      {p.buses.map((b) => (
        <Go key={b.name} to={b.protocol === 'Discrete' ? 'discretes' : 'buses'} param={b.name} className="msg-tree">
          {b.name} <span className="muted">{b.kind}{b.draft ? ' · draft' : ''}</span>
        </Go>
      ))}
    </nav>
  );
}

function SignalTable({ signals }: { signals: Signal[] }) {
  return (
    <section className="panel">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 8 }}>
        <h2>Logical layer · signal requirements</h2>
        <Go to="signals" className="msg-btn plain">Add signal from catalogue</Go>
      </div>
      <p style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.5, marginBottom: 10, maxWidth: 760 }}>{SIGNALS_NOTE}</p>
      <div className="scroll-x">
        <table className="t" style={{ minWidth: 780 }}>
          <thead>
            <tr>
              <th scope="col" style={{ width: '22%' }}>Signal</th>
              <th scope="col" style={{ width: '8%' }}>Type</th>
              <th scope="col" style={{ width: '7%' }}>Unit</th>
              <th scope="col" style={{ width: '18%' }}>Functional range</th>
              <th scope="col" style={{ width: '12%' }}>Resolution</th>
              <th scope="col" style={{ width: '12%' }}>Update rate</th>
              <th scope="col" style={{ width: '11%' }}>Max latency</th>
              <th scope="col" style={{ width: '10%' }}>Bandwidth</th>
            </tr>
          </thead>
          <tbody>
            {signals.length === 0 && (
              <tr>
                <td colSpan={8} className="muted">No signals in this message yet.</td>
              </tr>
            )}
            {signals.map((s) => (
              <tr key={s.id}>
                <th scope="row">
                  <div>{s.name}</div>
                  <div className="mono muted" style={{ fontWeight: 400 }}>{s.id}</div>
                </th>
                <td>{s.type}</td>
                <td>{s.unit}</td>
                <td>{s.range}</td>
                <td>{s.resolution}</td>
                <td>{s.onChange ? 'On change' : s.rateHz !== undefined ? hz(s.rateHz) : ''}</td>
                <td>{s.latencyMs !== undefined ? ms(s.latencyMs) : ''}</td>
                <td>{s.bandwidthHz !== undefined ? hz(s.bandwidthHz) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function LayoutGraphic({ layout, note, sel, onPick, fieldsLabel = 'Fields' }: { layout: Layout; note?: string; sel: string; onPick: (tag: string) => void; fieldsLabel?: string }) {
  const rows = layoutRows(layout);
  const selected = layout.fields.find((f) => f.tag === sel) ?? layout.fields[0];
  const tickMinor = `${100 / layout.perRow}%`;
  const tickMajor = layout.major ? `${(100 * layout.major) / layout.perRow}%` : '100%';
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px 28px', alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ flex: '0 0 84px' }} />
            <div className="mono muted" style={{ flex: 1, display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
              <span>{layout.colLeft}</span>
              <span>{layout.colRight}</span>
            </div>
          </div>
          {rows.map((row) => (
            <div key={row.label} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div className="mono muted" style={{ flex: '0 0 84px' }}>{row.label}</div>
              <div style={{ position: 'relative', flex: 1, minWidth: 0, display: 'flex', height: 36, borderRadius: 3, overflow: 'hidden' }}>
                {row.segments.map((seg, i) => {
                  const f = seg.field;
                  const bg = seg.kind === 'none' ? 'transparent' : seg.kind === 'spare' ? 'var(--spare)' : f!.color;
                  const fg = seg.kind === 'field' ? '#10141a' : seg.kind === 'spare' ? 'var(--nav)' : 'var(--muted)';
                  const ring = f && selected && f.tag === selected.tag ? 'inset 0 0 0 2px #fff' : 'none';
                  return (
                    <div key={i} className="mono msg-seg" title={seg.title || undefined} style={{ flex: `${seg.span} 1 0px`, background: bg, color: fg, boxShadow: ring }}>
                      {seg.label}
                    </div>
                  );
                })}
                <div
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    inset: 0,
                    pointerEvents: 'none',
                    backgroundImage:
                      'linear-gradient(to right, transparent calc(100% - 1px), rgba(16, 20, 26, 0.4) calc(100% - 1px)), linear-gradient(to right, transparent calc(100% - 2px), var(--ground) calc(100% - 2px))',
                    backgroundSize: `${tickMinor} 100%, ${tickMajor} 100%`,
                  }}
                />
              </div>
            </div>
          ))}
          <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
            {layout.tickNote}
            {note ? ' ' + note : ''}
          </div>
        </div>
        <div role="group" aria-label={fieldsLabel} style={{ flex: '1 1 240px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {layout.fields.map((f) => (
            <button key={f.tag} type="button" className="msg-field" aria-pressed={f.tag === selected?.tag} onClick={() => onPick(f.tag)}>
              <span style={{ flex: '0 0 12px', height: 12, borderRadius: 2, background: f.color }} />
              <span style={{ flex: 1, minWidth: 0 }}>{f.name}</span>
              <span className="mono muted">
                {f.len} {layout.unit}
                {f.len === 1 ? '' : 's'}
              </span>
            </button>
          ))}
        </div>
      </div>
      {selected && (
        <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12, display: 'flex', flexWrap: 'wrap', gap: '6px 24px', alignItems: 'baseline' }}>
          <div style={{ fontWeight: 600 }}>{selected.name}</div>
          <div className="mono secondary">{selected.detail}</div>
        </div>
      )}
    </>
  );
}

/** One proposed realization: why this bus, its frames, a layout preview, load and latency. */
function ProposedCard({ pr }: { pr: ProposedRealization }) {
  const r = pr.realization;
  const [frameIx, setFrameIx] = useState(0);
  const [sel, setSel] = useState('');
  const frame = pr.frames[Math.min(frameIx, pr.frames.length - 1)];
  const layout = frame.layout;
  const tag = layout.fields.some((f) => f.tag === sel) ? sel : (layout.fields.find((f) => f.signalId) ?? layout.fields[0])?.tag ?? '';
  const late = pr.margins.filter((m) => m.late);
  return (
    <section className="msg-prop" aria-label={`Proposed realization on ${r.bus}`}>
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
          <div className="msg-label">Latency</div>
          <div className={late.length ? 'warn' : undefined}>
            {pr.margins.length === 0 ? 'No signal states a latency limit' : late.length ? `${plural(late.length, 'signal')} late` : pr.margins.every((m) => m.status === 'bounded') ? 'All within limits' : 'None late so far, not proven'}
          </div>
        </div>
      </div>
      {pr.margins.length > 0 && (
        <ul className="msg-margins" aria-label={`Worst-case latency margin on ${r.bus}`}>
          {pr.margins.map((m) => (
            <li key={m.signalId} className={outcomeTone(m) === 'ok' ? undefined : 'warn'}>
              {m.name}: <span className="mono">{marginText(m)}</span> against {ms(m.limitMs)}
              {m.late ? ' · late' : m.status === 'bounded' ? ' · ok' : ' · not proven'}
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
      <LayoutGraphic layout={layout} sel={tag} onPick={setSel} fieldsLabel={`Proposed fields on ${r.bus}`} />
    </section>
  );
}

function AutoAssignPanel({ message, onApplied, onClose }: { message: Message; onApplied: (ids: string[]) => void; onClose: () => void }) {
  const { project: p, update } = useProject();
  const [replace, setReplace] = useState(false);
  const proposal: Proposal = useMemo(() => proposeAssignment(p, message.id, { replace }), [p, message.id, replace]);
  const apply = () => {
    update((q) => applyAssignment(q, proposeAssignment(q, message.id, { replace })));
    onApplied(proposal.realizations.map((r) => r.realization.id));
  };
  const busNames = proposal.realizations.map((r) => r.realization.bus);
  return (
    <section className="msg-auto" aria-labelledby="msg-auto-title">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3 id="msg-auto-title">Auto-assign preview · {message.name}</h3>
        <label className="msg-check">
          <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
          Replace existing realizations on these buses
        </label>
      </div>
      <p className="secondary" style={{ fontSize: 13 }}>
        Nothing changes until you apply. Buses are chosen so every subscriber is reached with as few as possible; fields are sized from each signal’s range and
        resolution and grouped by the rate they need.
      </p>
      {proposal.empty ? (
        <p className="callout">{proposal.empty}</p>
      ) : (
        <p>
          <strong>
            Proposed: {plural(proposal.realizations.length, 'realization')} on {list(busNames)}.
          </strong>
        </p>
      )}
      {proposal.skipped.length > 0 && (
        <p className="secondary" style={{ fontSize: 13 }}>
          Left as they are: {list(proposal.skipped.map((x) => `${x.bus} (${x.realizationIds.join(', ')})`))}. Tick “Replace existing realizations” to redo{' '}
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
        <button type="button" className="btn primary" disabled={proposal.realizations.length === 0} onClick={apply}>
          Apply
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Discard
        </button>
      </div>
    </section>
  );
}

function AddRealizationForm({ message, onAdded, onClose }: { message: Message; onAdded: (id: string) => void; onClose: () => void }) {
  const { project: p, update } = useProject();
  const buses = openBuses(p, message.id);
  const rates = messageSignals(p, message).flatMap((s) => (s.rateHz !== undefined ? [s.rateHz] : []));
  const [bus, setBus] = useState(buses[0]?.name ?? '');
  const [rate, setRate] = useState(String(rates.length ? Math.max(...rates) : 10));
  const rateHz = Number(rate);
  const valid = buses.some((b) => b.name === bus) && Number.isFinite(rateHz) && rateHz > 0;
  const pubs = publishersOf(p, message);
  const create = () => {
    if (!valid) return;
    update((q) => ({ ...q, realizations: [...q.realizations, emptyRealization(q, message.id, bus, rateHz)] }));
    onAdded(emptyRealization(p, message.id, bus, rateHz).id);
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
      <h3 id="msg-add-title">Add realization · {message.name}</h3>
      {buses.length === 0 ? (
        <p className="callout">
          {pubs.length !== 1
            ? `${message.name} needs exactly one publisher before it can go on a bus.`
            : `${message.name} is already on every bus ${pubs[0]} transmits on.`}
        </p>
      ) : (
        <div className="row" style={{ alignItems: 'flex-end' }}>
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
          <label className="field">
            <span>Transmit rate (Hz)</span>
            <input type="number" min="0.1" step="any" value={rate} onChange={(e) => setRate(e.target.value)} style={{ width: 110 }} />
          </label>
          <button type="submit" className="btn primary" disabled={!valid}>
            Create
          </button>
        </div>
      )}
      <p className="muted" style={{ fontSize: 12 }}>Creates one frame with no layout. Use auto-assign to size and pack the fields.</p>
      <div className="row">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function PhysicalLayer({ message, realizations }: { message: Message; realizations: Realization[] }) {
  const { project: p } = useProject();
  const [realId, setRealId] = useState<string>();
  const [sel, setSel] = useState<string>();
  const [panel, setPanel] = useState<'auto' | 'add'>();
  const [status, setStatus] = useState('');
  const real = realizations.find((r) => r.id === realId) ?? realizations[0];
  const [frameId, setFrameId] = useState<string>();
  const bus = real && busByName(p, real.bus);
  const frame = real?.frames.find((f) => f.id === frameId) ?? real?.frames[0];
  const layout = frame?.layout;
  const note = real && rateNote(p, real);
  const tag = layout && (layout.fields.some((f) => f.tag === sel) ? sel! : (layout.fields.find((f) => f.signalId) ?? layout.fields[0])?.tag ?? '');
  const open = (which: 'auto' | 'add') => {
    setStatus('');
    setPanel(panel === which ? undefined : which);
  };
  return (
    <section className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <h2>Physical layer · realizations</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="group" aria-label="Realizations">
          {realizations.map((r) => (
            <button key={r.id} type="button" className="msg-btn" aria-pressed={r.id === real?.id} onClick={() => setRealId(r.id)}>
              {r.bus}
              {r.example ? ' (example)' : ''}
            </button>
          ))}
          <button type="button" className="msg-btn dashed" aria-expanded={panel === 'add'} onClick={() => open('add')}>
            Add realization
          </button>
          <button type="button" className="msg-btn accent" aria-expanded={panel === 'auto'} onClick={() => open('auto')}>
            Auto-assign from requirements
          </button>
        </div>
      </div>
      <p role="status" className={status ? 'ok' : 'sr-only'} style={{ fontSize: 13 }}>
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
            setRealId(ids[0]);
            setSel(undefined);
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
            setRealId(id);
            setStatus(`Added ${id}.`);
          }}
        />
      )}
      {!real ? (
        <p className="muted" style={{ fontSize: 13 }}>This message has no realization yet. Add one to put it on a bus.</p>
      ) : (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="mono secondary">{realizationTitle(p, real)}</div>
            {note && <div className={note.ok ? 'ok' : 'error'} style={{ fontSize: 13 }}>{note.text}</div>}
          </div>
          <div className="scroll-x">
            <table className="t" aria-label={`Frames of ${real.id}`} style={{ minWidth: 640 }}>
              <thead>
                <tr><th scope="col">{bus?.protocol === 'ARINC 429' ? 'Label' : 'Frame'}</th><th scope="col">ID on the bus</th><th scope="col">Rate</th><th scope="col">Payload</th><th scope="col">Signals</th><th scope="col">Layout</th></tr>
              </thead>
              <tbody>
                {real.frames.map((f) => {
                  const carried = frameSignals(p, real, f);
                  return (
                    <tr key={f.id} className={f.id === frame?.id && real.frames.length > 1 ? 'selected' : undefined}>
                      <th scope="row">
                        {real.frames.length > 1
                          ? <button type="button" className="msg-btn" aria-pressed={f.id === frame?.id} onClick={() => setFrameId(f.id)}>{f.label ?? f.id}</button>
                          : f.label ?? 'Only frame'}
                      </th>
                      <td><FrameAddress frameId={f.id} /></td>
                      <td>{hz(f.rateHz)}</td>
                      <td>{f.payloadBytes !== undefined ? plural(f.payloadBytes, 'byte') : bus?.protocol === 'ARINC 429' ? '32-bit word' : '—'}</td>
                      <td>{carried.ambiguous ? <span className="warn">Not stated</span> : carried.signalIds.map((id) => signalById(p, id)?.name ?? id).join(', ')}</td>
                      <td>{f.layout ? 'Defined' : <span className="warn">Not defined</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {layout ? (
            <LayoutGraphic layout={layout} note={real.note} sel={tag ?? ''} onPick={setSel} />
          ) : (
            <p className="muted" style={{ fontSize: 13, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
              No bit layout defined for this frame yet.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function PubSub({ message }: { message: Message }) {
  const { project: p } = useProject();
  const rows = (['P', 'S'] as const).flatMap((role) => p.devices.filter((d) => roleOf(p, message.id, d.id) === role).map((d) => ({ role, device: d.id })));
  return (
    <section className="panel">
      <h2 style={{ marginBottom: 12 }}>Publishers and subscribers</h2>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
        {rows.length === 0 && <div className="muted">No publisher or subscriber assigned.</div>}
        {rows.map(({ role, device }) => (
          <div key={device} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className={'mono msg-role ' + (role === 'P' ? 'pub' : 'sub')}>{role === 'P' ? 'PUB' : 'SUB'}</span>
            <span style={{ flex: 1 }}>{device}</span>
            <span className="mono muted">{carrierBuses(p, message.id, device).join(', ') || 'No bus'}</span>
          </div>
        ))}
      </div>
      <div style={{ marginTop: 14, fontSize: 13 }}>
        <Go to="routing" param={message.id}>Edit in routing matrix</Go>
      </div>
    </section>
  );
}

function Traceability({ message }: { message: Message }) {
  const { project: p } = useProject();
  const dm = deviceMessages(p, MAPPING_DEVICE).find((m) => m.message.id === message.id);
  const unmapped = dm ? dm.signals.length - dm.mapped : 0;
  return (
    <section className="panel">
      <h2 style={{ marginBottom: 12 }}>Traceability</h2>
      <div className="msg-label">System requirements</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, marginBottom: 16 }}>
        {message.requirements.length === 0 && <div className="warn">No system requirement linked</div>}
        {message.requirements.map((r) => (
          <div key={r.id}>
            <span className="mono" style={{ color: 'var(--accent)' }}>{r.id}</span> {r.title}
          </div>
        ))}
      </div>
      {dm && (
        <>
          <div className="msg-label">Software mapping · {MAPPING_DEVICE}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
            {dm.signals
              .filter((s) => s.mapping)
              .map(({ signal, mapping }) => (
                <div key={signal.id}>
                  <div>{signal.name}</div>
                  <div className="mono secondary">
                    {mapping!.variable} · {mapping!.requirement}
                  </div>
                </div>
              ))}
            {unmapped > 0 && <div className="warn">{plural(unmapped, 'signal')} not yet mapped</div>}
            <div>
              <Go to="software" param={MAPPING_DEVICE}>Open {MAPPING_DEVICE} software mapping</Go>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function Editor({ message }: { message: Message }) {
  const { project: p } = useProject();
  const signals = messageSignals(p, message);
  const subsystem = p.subsystems.find((s) => s.id === message.subsystemId);
  const rates = signals.flatMap((s) => (s.rateHz !== undefined ? [s.rateHz] : []));
  const latencies = signals.flatMap((s) => (s.latencyMs !== undefined ? [s.latencyMs] : []));
  const touched = pendingItems(p).filter((i) => (i.collection === 'messages' || i.collection === 'roles') && i.id === message.id);
  const status = touched.some((i) => i.collection === 'messages' && i.kind === 'added') ? 'Added' : touched.length ? 'Modified' : 'Unchanged';
  const stats: [string, string, string?][] = [
    ['Signals', String(signals.length)],
    ['Fastest rate needed', rates.length ? hz(Math.max(...rates)) : '—'],
    ['Tightest latency', latencies.length ? ms(Math.min(...latencies)) : '—'],
    ['Status', status, status === 'Modified' ? 'warn' : status === 'Added' ? 'ok' : undefined],
  ];
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 32px', alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <div style={{ minWidth: 0 }}>
          <div className="mono muted">
            {subsystem?.name ?? message.subsystemId} › {message.name} · {message.id}
          </div>
          <h1 style={{ margin: '4px 0 6px' }}>{message.name}</h1>
          {message.description && <p style={{ color: 'var(--text-2)', maxWidth: 620, lineHeight: 1.5 }}>{message.description}</p>}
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
        <div style={{ flex: '999 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 24 }}>
          <SignalTable signals={signals} />
          <PhysicalLayer key={message.id} message={message} realizations={realizationsOf(p, message.id, true)} />
        </div>
        <aside style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 24 }}>
          <PubSub message={message} />
          <Traceability message={message} />
        </aside>
      </div>
    </>
  );
}

export function Messages({ param }: ScreenProps) {
  const { project } = useProject();
  const [picked, setPicked] = useState<{ from?: string; id: string }>();
  // A new param from the URL wins over an earlier click.
  const chosen = picked && picked.from === param ? picked.id : param;
  const message = project.messages.find((m) => m.id === chosen) ?? project.messages.find((m) => m.id === param) ?? project.messages[0];
  const pick = (id: string) => {
    setPicked({ from: param, id });
    navigate('messages', id);
  };
  return (
    <div className="msg-shell">
      <Sidebar selectedId={message?.id} onPick={pick} />
      <main className="msg-main">
        {message ? <Editor message={message} /> : <p className="muted">No messages in this project yet.</p>}
      </main>
    </div>
  );
}
