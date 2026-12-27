import { useId, useMemo, useState, type ReactNode } from 'react';
import { frameRows, neededStep, plainNumber } from '../../../core/delivered';
import { editSent, FORMATS, isFloat, sentOf, shapeOf, type Format, type SentDraft } from '../../lib/deliveredEdit';
import { effectOf } from '../../../core/frameSettings';
import type { SignalForm } from '../../../core/newSignal';
import { ownedOnPage } from '../../lib/editPlaces';
import { Go } from '../../lib/router';
import { useInstances } from '../../model/instances';
import { useProject } from '../../model/store';
import { useEdit } from '../instances/SharedGate';
import type { Frame, Realization, Signal } from '../../../core/model/types';
import { Effect } from '../frame/FrameSettings';
import { useUnfinished } from '../inspector/unfinished';
import { VerdictText } from './ValueRows';
import { differs, useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';

/**
 * Changes how one signal is sent in one frame. What is typed stays here, with
 * what it would do, until it is applied. The need is not touched.
 */
export function SentEditor({ signal: s, realization: r, frame: f, at, onClose, onApplied, onNeed }: {
  signal: Signal; realization: Realization; frame: Frame; at: string;
  onClose: () => void;
  onApplied: () => void;
  /** Goes to the need, with values from here carried over. */
  onNeed: (carried: Partial<SignalForm>) => void;
}) {
  const { project: p } = useProject();
  const make = useEdit();
  const { design } = useInstances();
  /** The LRU whose own rate this frame has, which is changed on its page. */
  const rateOf = ownedOnPage(design, f.id, 'rate');
  const [typed, setTyped] = useState<Partial<SentDraft>>({});
  useUnfinished(true);
  const uid = useId();
  const was = useMemo(() => sentOf(p, f.id, s.id), [p, f.id, s.id]);
  const shape = shapeOf(p, f.id, s.id);
  useUnapplied('sent', `Change what is sent on ${at}`, !!was && differs(typed, was));
  const draft = was && { ...was, ...typed };
  const edit = useMemo(() => (was ? editSent(p, f.id, s.id, { ...was, ...typed }) : undefined), [p, f.id, s.id, was, typed]);
  const changed = !!edit && edit.project !== p;
  const effect = useMemo(() => (edit && edit.project !== p ? effectOf(p, edit.project, r, f.id) : undefined), [p, edit, r, f.id]);
  if (!draft || !edit || !shape) return null;

  const set = (patch: Partial<SentDraft>) => setTyped({ ...typed, ...patch });
  const problems = edit.problems;
  const unit = s.unit ? ` (${s.unit})` : '';
  const text = (key: 'rateHz' | 'step' | 'offset' | 'start' | 'width', label: string, help: ReactNode, fixed?: boolean) => (
    <div className="field">
      <label className="field">
        <span>{label}</span>
        <input type="text" autoComplete="off" autoFocus={key === 'rateHz'} disabled={fixed} value={draft[key]} aria-invalid={!!problems[key]} aria-describedby={uid + key} onChange={(e) => set({ [key]: e.target.value })} />
      </label>
      <span id={uid + key} className={'field-help ' + (problems[key] ? 'error' : 'muted')}>{problems[key] ?? help}</span>
    </div>
  );
  const encoding = shape.placed || draft.place;
  const number = shape.kind !== 'values';
  const float = shape.kind === 'number' && isFloat(draft.format);
  const next = edit.project.realizations.flatMap((x) => x.frames).find((x) => x.id === f.id) ?? f;
  const after = frameRows(s, next);
  const now = frameRows(s, f);
  const moved = after.filter((row) => { const old = now.find((x) => x.key === row.key); return old?.sent !== row.sent; });

  // Values the need states that differ from what is typed, each one press away.
  const step = neededStep(s);
  const useNeed = [
    ...(!rateOf && s.rateHz && !s.onChange && draft.rateHz.trim() !== String(s.rateHz) ? [{ label: `Send at the required ${s.rateHz} Hz`, patch: { rateHz: String(s.rateHz) } }] : []),
    ...(number && !float && encoding && step !== undefined && Number(draft.step) !== step ? [{ label: `Use the required ${plainNumber(step)}${s.unit ? ` ${s.unit}` : ''}`, patch: { step: String(step) } }] : []),
  ];
  // The other way round: a value chosen here that ought to be the need as well.
  const carried: Partial<SignalForm> = {
    ...(typed.rateHz !== undefined && !problems.rateHz && !s.onChange && Number(draft.rateHz) !== s.rateHz ? { rateHz: draft.rateHz.trim(), update: 'periodic' } : {}),
    ...(typed.step !== undefined && number && !float && !problems.step && Number(draft.step) !== step ? { resolution: draft.step.trim() } : {}),
  };
  const units = shape.unit === 'bit' ? 'bits' : 'bytes';

  return (
    <form
      className="values-form" aria-label={`Change what is sent on ${at}`} noValidate
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onClose(); }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!changed) return;
        make((q) => editSent(q, f.id, s.id, draft).project, () => {
          setTyped({});
          onApplied();
        });
      }}
    >
      <p className="secondary">This changes the physical layer, on {at} only. What {s.name} needs stays as it is. Finer or coarser than required is allowed, and is said below.</p>
      <Editing><div className="values-fields">
        {text('rateHz', 'Send rate (Hz)', rateOf ? <>{rateOf} has its own rate, so it is changed <Go to="devices" param={rateOf} target={{ show: 'published' }} comeBack={{ label: 'the signal' }}>on {rateOf}</Go>.</> : 'How often the whole frame is sent', !!rateOf)}
        {encoding && number && !float && text('step', `Resolution, one count${unit}`, 'The smallest change that can be sent')}
        {encoding && shape.kind === 'number' && !shape.locked && (
          <label className="field">
            <span>Number format</span>
            <select value={draft.format} onChange={(e) => set({ format: e.target.value as Format })}>
              {FORMATS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
            </select>
          </label>
        )}
        {encoding && !shape.locked && !float && text('width', shape.kind === 'word' ? 'Data bits' : `Width (${units})`, shape.kind === 'word' ? 'Bits 11 to 28 of the word at most. The sign has its own.' : 'With the resolution, this sets the range it can hold')}
        {encoding && !shape.locked && shape.kind !== 'word' && text('start', shape.unit === 'bit' ? 'First bit' : 'First byte', 'Numbered as in the payload map')}
        {encoding && shape.kind === 'number' && !float && text('offset', `Value at count 0${unit}`, 'The offset. Zero for most signals')}
        {encoding && shape.asksOrder && (
          <div className="field">
            <label className="field">
              <span>Byte order</span>
              <select value={draft.byteOrder} aria-invalid={!!problems.byteOrder} aria-describedby={uid + 'order'} onChange={(e) => set({ byteOrder: e.target.value as SentDraft['byteOrder'] })}>
                <option value="">Not chosen</option><option value="big">Big-endian</option><option value="little">Little-endian</option>
              </select>
            </label>
            <span id={uid + 'order'} className={'field-help ' + (problems.byteOrder ? 'error' : 'muted')}>{problems.byteOrder ?? 'For every value in this frame'}</span>
          </div>
        )}
      </div>
      {!shape.placed && (
        <div className="stack">
          <label className="values-check">
            <input type="checkbox" checked={draft.place} onChange={(e) => set({ place: e.target.checked })} />
            Set how it is encoded: resolution, width and place in this frame
          </label>
          {!draft.place && <p className="muted">{s.name} has no place in this frame yet, so only the rate is known.</p>}
          {problems.place && <p className="error">{problems.place}</p>}
        </div>
      )}
      {shape.locked && <p className="secondary">{shape.locked}</p>}
      {(edit.offers.length > 0 || useNeed.length > 0) && (
        <div className="row" role="group" aria-label="Suggestions">
          {[...edit.offers, ...useNeed].map((o) => <button key={o.label} type="button" className="btn" onClick={() => set(o.patch)}>{o.label}</button>)}
        </div>
      )}
      </Editing>{changed && (
        <div className="stack" role="group" aria-label="Result of the change">
          {moved.length > 0 && (
            <div className="scroll-x">
              <table className="t" style={{ minWidth: 460 }}>
                <thead><tr><th scope="col">Sent</th><th scope="col">Now</th><th scope="col">After</th><th scope="col">Against the need</th></tr></thead>
                <tbody>
                  {moved.map((row) => (
                    <tr key={row.key}>
                      <th scope="row">{row.label}</th>
                      <td>{now.find((x) => x.key === row.key)?.sent ?? 'Not known'}</td>
                      <td>{row.sent ?? 'Not known'}</td>
                      <td><VerdictText row={row} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {edit.warnings.map((x) => <p key={x} className="error">{x}</p>)}
          {edit.notes.map((x) => <p key={x} className="secondary">{x}</p>)}
          {effect && next.rateHz !== f.rateHz && <Effect effect={effect} frameId={f.id} bus={r.bus} />}
          {r.example && <p className="secondary">This is only an example, so it is left out of load and timing.</p>}
        </div>
      )}
      {Object.keys(carried).length > 0 && (
        <div className="row">
          <Editing><button type="button" className="btn" onClick={() => onNeed(carried)}>Change the need to this instead</button></Editing>
          <span className="muted">Carries {[carried.rateHz && `${carried.rateHz} Hz`, carried.resolution && `${carried.resolution}${s.unit ? ` ${s.unit}` : ''}`].filter(Boolean).join(' and ')} over to what is required. Nothing here is applied.</span>
        </div>
      )}
      <div className="row">
        <Editing><button type="submit" className="btn primary" disabled={!changed}>Apply to {at}</button></Editing>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <span role="status" className="muted">{changed ? 'Not applied yet.' : Object.keys(problems).length ? 'Fix the marked fields first.' : ''}</span>
      </div>
    </form>
  );
}
