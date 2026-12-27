import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { doubted, loadTone } from '../LoadFigure';
import type { BusLoad } from '../../../core/busLoad';
import { encodingOf, rangeText, type FrameItem } from '../../../core/fieldDetails';
import { frameItems, itemSignals } from '../../lib/frameSelection';
import { position } from '../../../core/layout';
import { Go, keepView, select, showRecord, useKept } from '../../lib/router';
import type { Target } from '../../../core/places';
import { list, plural, signalById } from '../../../core/routing';
import type { Schedule, ScheduleRow } from '../../../core/schedule';
import { calledWithSource } from '../../../core/sources';
import { useProject } from '../../model/store';
import type { Bus } from '../../../core/model/types';
import { ChipGroup } from '../ui';
import './wordSchedule.css';

const round = (n: number) => String(Number(n.toFixed(3)));
const pct = (n: number) => `${n.toFixed(2)}%`;
const None = ({ children = 'Not defined' }: { children?: ReactNode }) => <span className="warn">{children}</span>;
const keyOf = (r: ScheduleRow) => `${r.realization.id}/${r.frame.id}`;

/** Who sends and who receives here, with the settings that the load rests on, and whatever does not agree. */
export function ScheduleHead({ bus, schedule: s }: { bus: Bus; schedule: Schedule }) {
  return (
    <>
      <p className="ws-ends">
        <strong>{list(s.senders) || <None>No transmitter</None>} <span aria-hidden="true">→</span><span className="sr-only">to</span> {list(s.receivers) || <None>no receiver</None>}</strong>
        {s.rule.facts(bus).map((f) => <span key={f}><span aria-hidden="true"> · </span>{f}</span>)}
      </p>
      {s.problems.length > 0 && (
        <div className={`callout ${s.problems.some((x) => x.level === 'error') ? 'error' : 'warn'} ws-problems`} role="status">
          <ul>
            {s.problems.map((x) => (
              <li key={x.text}>
                <strong>{x.text}</strong> {x.todo}{' '}
                {x.devices.map((d) => <Go key={d} to="devices" param={d} target={{ show: 'ports' }}>Ports of {d}</Go>)}
              </li>
            ))}
          </ul>
          <p>Until then the load is not verified. It counts every {s.rule.unit} once, as if one LRU sent it.</p>
        </div>
      )}
    </>
  );
}

/** The words of a bus one by one, or by message. Both list the same transmissions and end in the same total. */
export function WordSchedule({ bus, load, schedule: s, target, byMessage }: { bus: Bus; load: BusLoad; schedule: Schedule; target?: Target; byMessage: ReactNode }) {
  const { project: p } = useProject();
  const view = useKept<'word' | 'message'>('buses/list') ?? 'word';
  const body = useRef<HTMLTableSectionElement>(null);
  const [closed, setClosed] = useState<string>();
  const { unit, idTitle, ids } = s.rule;
  const asked = target?.frame && target.realization ? `${target.realization}/${target.frame}` : undefined;
  const chosen = asked === closed ? undefined : s.rows.find((r) => keyOf(r) === asked);
  const gone = asked && asked !== closed && !chosen;
  const several = new Set(s.rows.map((r) => r.realization.id)).size > 1;
  const messages = [...new Map(s.rows.map((r) => [r.message.id, calledWithSource(p, r.message)])).values()];

  const pick = (r: ScheduleRow) => {
    setClosed(undefined);
    // The bus is named too, as the first one is shown without being asked for.
    showRecord(bus.name);
    select({ realization: r.realization.id, frame: r.frame.id });
  };
  const move = (e: KeyboardEvent, i: number) => {
    const to = { ArrowUp: i - 1, ArrowDown: i + 1 }[e.key];
    if (to === undefined || !s.rows[to]) return;
    e.preventDefault();
    pick(s.rows[to]);
    body.current?.querySelectorAll<HTMLElement>('.ws-pick')[to]?.focus();
  };
  const total = load.unassessed ? 'Unassessed' : pct(load.pct);

  return (
    <>
      <div className="row ws-bar">
        <h3>{s.rule.title}</h3>
        <ChipGroup label="List by" options={[{ value: 'word', label: `By ${unit}` }, { value: 'message', label: 'By message' }]} value={view} onChange={(v) => keepView('buses/list', v)} />
      </div>
      {gone && <p className="callout warn" role="status">That {unit} is no longer on {bus.name}. Choose one in the list.</p>}
      {view === 'message' ? byMessage : s.rows.length > 0 && (
        <div className="scroll-x" tabIndex={0} role="region" aria-label={`${s.rule.title} of ${bus.name}`}>
          <table className="t ws-table">
            <thead>
              <tr><th scope="col">{idTitle}</th><th scope="col">Signal</th><th scope="col" className="num">Rate</th><th scope="col" className="num">Period</th><th scope="col" className="num">Bus load</th></tr>
            </thead>
            <tbody ref={body}>
              {s.rows.map((r, i) => {
                const on = r === chosen;
                const names = r.signals.map((id) => signalById(p, id)?.name ?? id);
                return (
                  <tr key={keyOf(r) + i} className={on ? 'selected' : undefined} onClick={() => pick(r)}>
                    <th scope="row">
                      <button type="button" className="ws-pick mono" aria-pressed={on} onKeyDown={(e) => move(e, i)} aria-label={`${idTitle} ${r.id.text ?? 'not set'}${names.length ? `, ${list(names)}` : ''}`}>{r.id.text ?? 'Not set'}</button>
                      {r.id.note && <span className="muted ws-note">{r.id.note}</span>}
                      {r.id.doubt && <span className="error ws-note">{r.id.doubt}</span>}
                      {r.twins > 0 && <span className="warn ws-note">{plural(r.twins, `other ${unit}`)} here {r.twins === 1 ? 'has' : 'have'} this {ids}</span>}
                    </th>
                    <td>
                      {names.length ? names.join(', ') : r.ambiguous ? <None>Not said which</None> : <None>None</None>}
                      {several && <span className="muted ws-note">{calledWithSource(p, r.message)}</span>}
                      {(r.senders.length !== 1 || s.senders.length > 1) && <span className={`${r.senders.length === 1 ? 'muted' : 'warn'} ws-note`}>{r.senders.length ? `Sent by ${list(r.senders)}` : 'No known sender'}</span>}
                    </td>
                    <td className="num">{r.rateHz ? `${round(r.rateHz)} Hz` : <None>No valid rate</None>}</td>
                    <td className="num">{r.rateHz ? `${round(1000 / r.rateHz)} ms` : <None>Not known</None>}</td>
                    <td className="num mono">{r.pct !== undefined ? pct(r.pct) : <None>{r.gap === 'no valid rate' ? 'Not counted' : 'Unassessed'}</None>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {s.rows.length > 0 && (
        <dl className="ws-total" aria-label="Total">
          <div><dt>Configured {unit}s</dt><dd>{s.rows.length}</dd></div>
          <div><dt>Unique {ids}s</dt><dd>{s.ids}{s.doubtful > 0 && <span className="warn"> and {s.doubtful} not usable</span>}</dd></div>
          <div><dt>{messages.length === 1 ? 'Message' : 'Messages'}</dt><dd>{messages.length === 1 ? messages[0] : messages.length}</dd></div>
          <div><dt>Sent</dt><dd>{load.unassessed ? 'Unassessed' : `${round(s.perSecond)} ${unit}s/s`}</dd></div>
          <div><dt>Bus load</dt><dd className={`mono ${doubted(loadTone(bus, load), s.problems.length > 0)}`}>{total}{load.understated ? ', and more' : ''}</dd></div>
        </dl>
      )}
      {chosen && view === 'word' && <WordDetail bus={bus} schedule={s} row={chosen} onClose={() => { setClosed(asked); body.current?.querySelectorAll<HTMLElement>('.ws-pick')[s.rows.indexOf(chosen)]?.focus(); }} />}
    </>
  );
}

/** One word as it is defined, with what is not defined said so. */
function WordDetail({ bus, schedule: s, row: r, onClose }: { bus: Bus; schedule: Schedule; row: ScheduleRow; onClose: () => void }) {
  const { project: p } = useProject();
  const { rule } = s;
  const { layout } = r.frame;
  const signals = r.signals.map((id) => ({ id, signal: signalById(p, id) }));
  const items = frameItems(layout, r.signals);
  const usual = (x: { start: number; len: number }) => rule.parts.filter((y) => y.start < x.start + x.len && x.start < y.start + y.len).map((y) => y.name.toLowerCase());
  const title = `${rule.unit[0].toUpperCase()}${rule.unit.slice(1)} ${r.id.text ?? r.frame.id}`;

  const cells = (x: FrameItem) => {
    if (x.kind === 'unplaced') return { where: <None>Not placed</None>, name: signalById(p, x.signalId)?.name ?? x.signalId, encoding: <None />, scale: <None />, resolution: resolutionOf(x.signalId), meaning: <None>In no bits of this {rule.unit}</None> };
    const where = position(layout!, x);
    if (x.kind === 'spare') return { where, name: <None />, encoding: '—', scale: '—', resolution: '—', meaning: `Usually ${list(usual(x)) || 'spare'}` };
    const ids = itemSignals(x);
    const e = encodingOf(layout!, x, ids.length === 1 ? signalById(p, ids[0]) : undefined, bus);
    const isSignal = ids.length > 0;
    return {
      where, name: x.field.name, encoding: [e.rawType, e.signedness].filter(Boolean).join(', ') || (isSignal ? <None /> : '—'), scale: ids.length > 1 ? `${ids.length} signals` : isSignal ? e.scale ?? <None /> : '—',
      resolution: isSignal ? ids.map((id) => <div key={id}>{resolutionOf(id)}</div>) : '—', meaning: x.field.detail?.replace(/^bits? [\d–-]+ · /, '') || <None />,
    };
  };
  const resolutionOf = (id: string) => {
    const x = signalById(p, id);
    return x?.resolution ? `${x.resolution}${x.unit && !x.resolution.includes(x.unit) ? ` ${x.unit}` : ''}` : <None />;
  };

  return (
    <section className="ws-detail" aria-label={title}>
      <div className="row ws-bar">
        <h3>{title}</h3>
        <Go to="messages" param={r.message.id} target={{ realization: r.realization.id, frame: r.frame.id }} className="btn">Open in Messages</Go>
        <button type="button" className="btn" onClick={onClose}>Close</button>
      </div>
      <dl className="ws-facts">
        <div><dt>Transmitter</dt><dd>{list(r.senders) || <None>Not known</None>}</dd></div>
        <div><dt>Receivers</dt><dd>{list(r.receivers) || <None>None</None>}</dd></div>
        <div><dt>Rate</dt><dd>{r.rateHz ? `${round(r.rateHz)} Hz, every ${round(1000 / r.rateHz)} ms` : <None>No valid rate</None>}</dd></div>
        <div><dt>Bus load</dt><dd>{r.pct !== undefined ? pct(r.pct) : <None>{r.gap}</None>}</dd></div>
        <div><dt>Logical message</dt><dd><Go to="messages" param={r.message.id}>{calledWithSource(p, r.message)}</Go></dd></div>
        <div><dt>IDs</dt><dd className="mono">{r.realization.id}, {r.frame.id}</dd></div>
      </dl>
      {!layout && <p className="callout warn">No bit layout is defined for this {rule.unit}. The places below are the usual ones of {bus.protocol} and are not taken from this ICD.</p>}
      <div className="scroll-x" tabIndex={0} role="region" aria-label={`Bits of ${title}`}>
        <table className="t">
          <thead><tr><th scope="col">Bits</th><th scope="col">Field</th><th scope="col">Encoding</th><th scope="col">Scale</th><th scope="col">Resolution</th><th scope="col">Meaning</th></tr></thead>
          <tbody>
            {layout ? items.map((x, i) => { const c = cells(x); return <tr key={x.key + i}><td className="mono">{c.where}</td><th scope="row">{c.name}</th><td>{c.encoding}</td><td>{c.scale}</td><td>{c.resolution}</td><td>{c.meaning}</td></tr>; })
              : rule.parts.map((x) => (
                <tr key={x.name}>
                  <td className="mono">{x.len === 1 ? `bit ${x.start + 1}` : `bits ${x.start + 1}–${x.start + x.len}`}</td><th scope="row">{x.name}</th><td><None /></td><td>{x.data ? <None /> : '—'}</td>
                  <td>{x.data ? r.signals.map((id) => <div key={id}>{resolutionOf(id)}</div>) : '—'}</td>
                  <td>{x.id && r.id.text && !r.id.doubt ? `${idWords(rule.ids)} ${r.id.text}` : x.data && signals.length ? <>{list(signals.map((y) => y.signal?.name ?? y.id))}, <None>not placed</None></> : <None />}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {signals.length > 0 && (
        <ul className="ws-links" aria-label="Signals and requirements">
          {signals.map(({ id, signal }) => (
            <li key={id}><Go to="signals" param={id}>{signal?.name ?? id}</Go>{signal && rangeText(signal) ? `, ${rangeText(signal)}` : ''} · <Go to="requirements" param={id}>Requirements</Go></li>
          ))}
          <li>System requirements: {r.message.requirements.length ? r.message.requirements.map((q) => `${q.id}${q.title ? ` ${q.title}` : ''}`).join(', ') : <None>none linked to {r.message.name}</None>}</li>
        </ul>
      )}
    </section>
  );
}
const idWords = (ids: string) => ids[0].toUpperCase() + ids.slice(1);
