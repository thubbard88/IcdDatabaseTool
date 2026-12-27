import type { ReactNode } from 'react';
import { codeSpan } from '../../../core/encoding';
import { encodingOf, entryOf, rangeText, rateText, unlistedValues } from '../../../core/fieldDetails';
import { neededOn } from '../../../core/expected/limits';
import { itemName, itemSignals, timingChoice, type FrameItem } from '../../lib/frameSelection';
import { position } from '../../../core/layout';
import { Go, navigate } from '../../lib/router';
import { receiversOf, sendersOf } from '../../../core/connections';
import { busByName, list, messageById, plural, signalById, subscribersOf } from '../../../core/routing';
import { useProject } from '../../model/store';
import type { Frame, Layout, Realization, Signal } from '../../../core/model/types';
import { KeyValue } from '../ui';
import { Editing } from '../readOnly/Editing';

const Unknown = () => <span className="warn">Unknown</span>;
const known = (rows: [string, ReactNode | undefined][]): [string, ReactNode][] => rows.map(([k, v]) => [k, v ?? <Unknown />]);

/**
 * Everything about the one thing selected. A proposal is not in the project
 * yet, so it has no receivers and no timing to compare.
 */
export function FieldInspector({ realization, frame, item, signalId, onSignal, receiver, onReceiver, finding, proposed, onChange }: {
  realization: Realization; frame: Frame; item?: FrameItem;
  signalId?: string; onSignal: (id: string) => void;
  receiver?: string; onReceiver?: (id: string) => void;
  /** Finding the user came from, passed on so that the way back is kept. */
  finding?: string;
  proposed?: boolean;
  /** Opens what the signal needs beside what is sent, where both can be changed. */
  onChange?: (signalId: string) => void;
}) {
  const { project: p } = useProject();
  const layout = frame.layout;
  const s = signalId ? signalById(p, signalId) : undefined;
  const packed = item ? itemSignals(item) : [];
  return (
    <section className="frame-inspector" aria-label="Field inspector">
      <div className="msg-label">Field inspector</div>
      {!item ? (
        <p className="secondary">Nothing selected. Choose a field in {layout ? 'the map or the table' : 'the table'}.</p>
      ) : (
        <>
          <h3 aria-live="polite">{itemName(p, item)}</h3>
          {packed.length > 1 && (
            <div>
              <p className="secondary">Carries {packed.length} signals. Choose one to inspect.</p>
              <div className="chips" role="group" aria-label="Signals in this field">
                {packed.map((id) => (
                  <button key={id} type="button" className="chip" aria-pressed={id === signalId} onClick={() => onSignal(id)}>{signalById(p, id)?.name ?? id}</button>
                ))}
              </div>
            </div>
          )}
          <Facts realization={realization} layout={layout} frame={frame} item={item} signal={s} missing={!!signalId && !s} />
          <Editing>{s && onChange && <button type="button" className="btn" onClick={() => onChange(s.id)}>Change rate, resolution or range</button>}</Editing>
          {s?.type === 'enum' && <Values signal={s} layout={layout} item={item} />}
          {!proposed && s && <Reach realization={realization} />}
          {!proposed && <CompareTiming {...{ realization, frame, item, signalId, receiver, finding }} onReceiver={onReceiver} />}
        </>
      )}
    </section>
  );
}

function Facts({ realization, layout, frame, item, signal: s, missing }: { realization: Realization; layout?: Layout; frame: Frame; item: FrameItem; signal?: Signal; missing: boolean }) {
  const { project: p } = useProject();
  const place: [string, ReactNode | undefined][] = item.kind === 'unplaced' || !layout
    ? [['Position', <span className="warn">Not placed in a layout</span>]]
    : [['Position', position(layout, item)], ['Width', plural(item.len, layout.unit)]];
  if (item.kind === 'spare') {
    return (
      <>
        <KeyValue rows={place} />
        <p className="secondary">Unassigned. No field uses {item.len === 1 ? `this ${layout?.unit}` : `these ${layout?.unit}s`}.</p>
      </>
    );
  }
  const e = layout && 'field' in item ? encodingOf(layout, item, s, busByName(p, realization.bus), s && neededOn(p, realization)(s)) : {};
  // A field packing several signals has an encoding for each, so none is shown until one is chosen.
  const several = itemSignals(item).length > 1 && !s;
  const rows: [string, ReactNode | undefined][] = [...place];
  if (e.bits) rows.push(['Bits read by software', e.bits]);
  if (!several) rows.push(['Raw type', e.rawType], ['Signedness', e.signedness], ['Scale', e.scale], ['Offset', e.offset]);
  if (!several && e.order) rows.push(['Byte order', e.order.text]);
  if (e.codes) rows.push(['Codes with no value', e.codes]);
  if (e.holds) rows.push(['Can hold', e.holds]);
  if (s) {
    rows.push(['Required range', rangeText(s)]);
    if (s.type === 'float' || s.type === 'uint') rows.push(['Required resolution', s.resolution && s.resolution + (s.unit ? ' ' + s.unit : '')]);
    rows.push(['Required rate', rateText(s)]);
  }
  rows.push(['Actual rate', `${frame.rateHz} Hz`]);
  if (s) {
    rows.push(['Specified delay', s.latencyMs !== undefined ? `${s.latencyMs} ms` : undefined]);
    if (s.endToEndMs !== undefined) rows.push(['End-to-end limit', `${s.endToEndMs} ms`]);
    rows.push(['Valid when', s.validWhen], ['Used when invalid or lost', s.valueOnLoss]);
  }
  const slow = s?.rateHz !== undefined && !s.onChange && frame.rateHz < s.rateHz;
  return (
    <>
      {s && <div className="mono"><Go to="signals" param={s.id}>{s.id}</Go></div>}
      {missing && <p className="error">Its signal is not in the catalogue.</p>}
      {item.kind === 'protocol' && <p className="secondary">Protocol field. It carries no signal.</p>}
      <KeyValue rows={known(rows)} />
      {slow && <p className="error">Sent slower than required.</p>}
      {e.fit && <p className={{ fits: 'ok', fails: 'error', unassessed: 'warn' }[e.fit.status]}>{e.fit.text}</p>}
      {'field' in item && item.field.detail && <p className="secondary">Layout note: <span className="mono">{item.field.detail}</span></p>}
    </>
  );
}

function Values({ signal: s, layout, item }: { signal: Signal; layout?: Layout; item: FrameItem }) {
  const c = entryOf(layout, item, s.id);
  const rest = layout && c && 'field' in item ? unlistedValues(s, codeSpan(layout, item.field, c).width) : [];
  return (
    <div>
      <div className="msg-label">Values</div>
      {!s.enumValues?.length ? <Unknown /> : (
        <ul className="frame-values" aria-label={`Values of ${s.name}`}>
          {s.enumValues.map((v) => (
            <li key={v.value}>
              <span className="mono">{v.value} {v.name}</span>{v.reserved && !/reserved/i.test(v.name) && ' (reserved)'} <span className="secondary">{v.meaning || 'Meaning unknown'}</span>
            </li>
          ))}
          {rest.length > 0 && <li className="warn">{rest.join(', ')}: no meaning or handling given</li>}
        </ul>
      )}
    </div>
  );
}

function Reach({ realization: r }: { realization: Realization }) {
  const { project: p } = useProject();
  const m = messageById(p, r.messageId);
  if (!m || r.example) return null;
  const reached = receiversOf(p, r);
  const lost = subscribersOf(p, m).filter((d) => !reached.includes(d));
  return (
    <div>
      <div className="msg-label">Affected receivers</div>
      <p>{list(sendersOf(p, r)) || <Unknown />} → {r.bus} → {reached.length ? list(reached) : <span className="warn">no receiver</span>}</p>
      {lost.length > 0 && <p className="secondary">Not reached on {r.bus}: {list(lost)}.</p>}
    </div>
  );
}

function CompareTiming({ realization: r, frame: f, item, signalId, receiver, onReceiver, finding }: {
  realization: Realization; frame: Frame; item: FrameItem; signalId?: string; receiver?: string; onReceiver?: (id: string) => void; finding?: string;
}) {
  const { project: p } = useProject();
  const { receivers, reason } = timingChoice(p, r, f, item, signalId);
  const to = receivers.length === 1 ? receivers[0] : receivers.find((d) => d === receiver);
  const why = reason ?? (to ? undefined : 'Choose which receiver to compare.');
  return (
    <div className="stack">
      {receivers.length > 1 && (
        <label className="field">
          <span>Receiver</span>
          <select value={to ?? ''} onChange={(e) => onReceiver?.(e.target.value)}>
            <option value="" disabled>Choose a receiver</option>
            {receivers.map((d) => <option key={d}>{d}</option>)}
          </select>
        </label>
      )}
      <button
        type="button" className="btn primary" disabled={!!why} aria-describedby={why ? 'frame-why' : undefined}
        onClick={() => navigate('timing', signalId, { realization: r.id, frame: f.id, signal: signalId, receiver: to, ...(finding ? { finding } : {}) })}
      >
        Compare timing
      </button>
      {why && <p id="frame-why" className="secondary">{why}</p>}
    </div>
  );
}
