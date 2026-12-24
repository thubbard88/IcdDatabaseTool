import { useEffect, useMemo, useRef, useState } from 'react';
import { delaySteps, errorBasis, errorSteps, errorText, rateStep } from '../../lib/delayModel';
import { slowText, type ReceiverDelay } from '../../lib/endToEndDelay';
import { frameAddress, frameName, placeOf } from '../../lib/frames';
import { Go } from '../../lib/router';
import { publishersOf } from '../../lib/routing';
import { samplingMethods } from '../../lib/sampling';
import { delayText, marginText, outcomeTone, type TimingPath } from '../../lib/timing';
import { applyPreview, compare, previewOf, type Candidate, type Preview } from '../../lib/timingCandidate';
import { refOf, type PathRef } from '../../lib/timingSelection';
import { STANDARD_RATES_HZ, whatIfFaster } from '../../lib/timingWhatIf';
import { useProject } from '../../model/store';
import type { Project } from '../../model/types';
import { NoError, NoSpecifiedDelay } from '../DelayTable';
import { ChipGroup, Columns, Panel } from '../ui';
import { AffectedTable, CompareTable } from './CompareTable';
import { DelayBars } from './DelayBars';
import { PreviewPanel } from './PreviewPanel';
import { Steps } from './Steps';
import './timing.css';

/** What is typed in the candidate form. A box left alone follows the design. */
interface Draft {
  frame?: string;
  receiver?: string;
  method?: string;
}

/** A rate as typed: a value, nothing, or a reason it cannot be used. */
function readRate(text: string | undefined, unset: boolean): { hz?: number; problem?: string } {
  if (text === undefined || (unset && text.trim() === '')) return {};
  const hz = text.trim() === '' ? NaN : Number(text);
  return Number.isFinite(hz) && hz > 0 ? { hz } : { problem: 'Enter a rate above zero, in Hz.' };
}

/** Trial values that differ from the design, with the path they were set on. */
export interface Trial {
  ref: PathRef;
  values: Candidate;
}

/**
 * One path, as designed and as it would be with other rates. The trial values
 * live here and nowhere else, so leaving or resetting has nothing to undo.
 */
export function TimingLab({ result: r, note, finding, paths, onPick, onTrial }: { result: ReceiverDelay; note?: string; finding?: string; paths: TimingPath[]; onPick: (ref: PathRef) => void; onTrial?: (trial: Trial | undefined) => void }) {
  const { project, update, dirty } = useProject();
  const [draft, setDraft] = useState<Draft>({});
  const [preview, setPreview] = useState<Preview>();
  /** The project as Apply left it. The message about it goes once anything else changes. */
  const [applied, setApplied] = useState<Project>();
  const status = useRef<HTMLParagraphElement>(null);
  const { path, receiver } = r;
  const { signal, message, realization, bus, frame } = path;
  const ref = refOf(r);
  const sampling = r.sampling.choice;

  const frameRate = readRate(draft.frame, false);
  const receiverRate = readRate(draft.receiver, r.sampling.rateHz === undefined);
  const candidate: Candidate = { frameHz: frameRate.hz, receiverHz: receiverRate.hz, method: draft.method };
  const { frameHz, receiverHz, method } = candidate;
  const cmp = useMemo(
    () => compare(project, { realization: realization.id, frame: frame.id, signal: signal.id, receiver }, { frameHz, receiverHz, method }, paths)!,
    [project, realization.id, frame.id, signal.id, receiver, frameHz, receiverHz, method, paths],
  );
  const faster = useMemo(() => whatIfFaster(project, path), [project, path]);
  const invalid = !!(frameRate.problem || receiverRate.problem);
  const stale = !!preview && preview.basis !== project;
  const trying = cmp.changed && !invalid;
  useEffect(() => {
    onTrial?.(trying ? { ref: { realization: realization.id, frame: frame.id, signal: signal.id, receiver }, values: { frameHz, receiverHz, method } } : undefined);
    return () => onTrial?.(undefined);
  }, [onTrial, trying, realization.id, frame.id, signal.id, receiver, frameHz, receiverHz, method]);

  const said = applied === project && dirty;
  useEffect(() => { if (said) status.current?.focus(); }, [said]);
  const change = (d: Draft) => { setDraft({ ...draft, ...d }); setPreview(undefined); };
  const reset = () => { setDraft({}); setPreview(undefined); };
  const show = () => { setPreview(previewOf(project, ref, candidate)); };
  const apply = () => {
    if (!preview || stale) return;
    let done = false;
    update((p) => { const next = applyPreview(p, preview); done = next !== p; return next; });
    // The project moved between drawing and pressing: the preview stays, and shows as out of date.
    if (!done) return;
    setPreview(undefined);
    setDraft({});
    setApplied(preview.next);
  };

  const field = placeOf(frame.layout, signal.id)?.field.tag;
  const target = { realization: realization.id, frame: frame.id, ...(field ? { field } : {}), signal: signal.id, receiver, ...(finding ? { finding } : {}) };
  const subsystem = project.subsystems.find((s) => s.id === message.subsystemId)?.name;
  const where = [frameName(bus, frame), frameAddress(bus, frame)].filter(Boolean).join(' ') || 'no frame ID';
  const next = cmp.candidate.result ?? r;
  const basis = errorBasis(r);

  return (
    <>
      <Columns
        main={
          <Panel title={`${signal.name} to ${receiver}`} note={signal.endToEndMs === undefined ? 'No end-to-end limit' : `End-to-end limit ${signal.endToEndMs} ms`}>
            <div className="tl-lab">
              <div className="tl-meta">
                <span>{subsystem ? `${subsystem} / ` : ''}<Go to="messages" param={message.id}>{message.name}</Go> <span className="mono muted">{message.id} / {realization.id}</span></span>
                <span>{bus.name}, {where}</span>
                <span>{frame.rateHz} Hz{frame.payloadBytes === undefined ? '' : `, ${frame.payloadBytes} bytes`}</span>
                <span>{publishersOf(project, message).join(', ') || 'No publisher'} → {receiver}</span>
              </div>
              {path.slow && <p className="callout error tl-note">{slowText(signal.latencyMs!, frame.rateHz)}</p>}
              {path.specifiedMs === undefined && <p className="callout warn tl-note"><NoSpecifiedDelay signal={signal} text="Specified delay not set" />, so the delay is incomplete.</p>}
              {note && <p className="callout tl-note">{note} Choose another in the tables below.</p>}
              {path.receivers.length > 1 && <ChipGroup label="Receiving LRU" options={path.receivers} value={receiver} onChange={(x) => onPick({ ...ref, receiver: x })} />}
              <DelayBars rows={[{ label: `Current, ${frame.rateHz} Hz`, result: r }, { label: `Candidate, ${next.path.frame.rateHz} Hz`, result: next }]} />
              <CompareTable cmp={cmp} />
              <p className="tl-note secondary">
                {r.byEstimate || next.byEstimate ? `The time on the bus is an estimate. ${path.bound.status === 'unknown' ? path.bound.reason : ''} The delay is not proven. ` : r.busMs ? 'The time on the bus is a proven bound. ' : ''}
                Processing inside {receiver} is not included.
              </p>
              <div>{field
                ? <Go to="messages" param={message.id} target={target}>Locate field</Go>
                : <><Go to="messages" param={message.id} target={target}>Open frame</Go> <span className="muted">This frame has no field laid out for the signal yet.</span></>}
              </div>
            </div>
          </Panel>
        }
        aside={
          <Panel title="Candidate" note={cmp.changed ? 'Trial values, not in the project' : 'Same as current'}>
            <div className="tl-form">
              <label className="field">
                <span>Frame rate, Hz</span>
                <input type="number" min="0" step="any" list="tl-rates" value={draft.frame ?? String(frame.rateHz)} aria-invalid={!!frameRate.problem} onChange={(e) => change({ frame: e.target.value })} />
              </label>
              {frameRate.problem && <p className="error tl-note" role="alert">Frame rate: {frameRate.problem}</p>}
              <label className="field">
                <span>{receiver} sample rate, Hz</span>
                <input type="number" min="0" step="any" list="tl-rates" placeholder="Not configured" value={draft.receiver ?? (r.sampling.rateHz === undefined ? '' : String(r.sampling.rateHz))} aria-invalid={!!receiverRate.problem} onChange={(e) => change({ receiver: e.target.value })} />
              </label>
              {receiverRate.problem && <p className="error tl-note" role="alert">Sample rate: {receiverRate.problem}</p>}
              <datalist id="tl-rates">{STANDARD_RATES_HZ.map((x) => <option key={x} value={x} />)}</datalist>
              <label className="field">
                <span>{receiver} sampling method</span>
                <select value={draft.method ?? sampling.id} onChange={(e) => change({ method: e.target.value })}>
                  <option value="">Default: zero-order hold</option>
                  {sampling.source === 'missing' && <option value={sampling.id}>{sampling.id} (no longer exists)</option>}
                  {samplingMethods(project).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </select>
              </label>
              <p className="muted tl-note">The frame rate applies to every signal in the frame. The sample rate and method apply to everything {receiver} receives.</p>

              <div aria-live="polite" className="tl-form">
                <p className={`tl-note ${outcomeTone(next) ?? ''}`}><strong>{next.limitMs === undefined ? delayText(next) : marginText(next)}</strong></p>
                <p className={`tl-note ${cmp.candidate.load.over ? 'error' : 'secondary'}`}>{bus.name} load {cmp.candidate.load.pct.toFixed(2)}%{bus.loadLimitPct === undefined ? '' : `, ceiling ${bus.loadLimitPct}%`}</p>
                {cmp.blocking.length > 0 && <div className="callout error"><strong>Not feasible, for exploring only</strong><ul className="tl-list">{cmp.blocking.map((x) => <li key={x}>{x}</li>)}</ul></div>}
              </div>

              <div className="row">
                <button type="button" className="btn primary" disabled={!cmp.changed || invalid} onClick={show}>Preview changes</button>
                <button type="button" className="btn" disabled={!Object.keys(draft).length && !preview} onClick={reset}>Reset</button>
              </div>
              {faster ? (
                <div className="tl-note secondary">
                  {faster.conflicts.length ? `${faster.rateHz} Hz would be enough on paper only. ${faster.conflicts.join(' ')}` : `${faster.rateHz} Hz is the ${path.slow || path.late ? `slowest standard rate that ${[path.slow && 'is often enough for the specified delay', path.late && !faster.path.late && 'brings the known delay within the end-to-end limit'].filter(Boolean).join(' and ')}` : 'next standard rate'}, and ${bus.name} can take it.`}
                  <div style={{ marginTop: 6 }}><button type="button" className="btn" onClick={() => change({ frame: String(faster.rateHz) })}>Try {faster.rateHz} Hz</button></div>
                </div>
              ) : <p className="tl-note secondary">{path.late ? 'No faster standard rate brings this path within its end-to-end limit.' : 'There is no faster standard rate to try.'}</p>}
              <p ref={status} role="status" tabIndex={-1} className="tl-note ok">{said ? 'Applied to the working copy as one edit. It is not saved yet. Undo takes it back.' : ''}</p>
            </div>
          </Panel>
        }
      />
      {preview && <PreviewPanel key={preview.changes.map((c) => c.after).join()} preview={preview} stale={stale} onApply={apply} onRecalculate={show} onCancel={() => setPreview(undefined)} />}
      {cmp.affected.length > 0 && !preview && (
        <Panel title="Paths this candidate affects" note={`${cmp.affected.length} of ${cmp.candidate.paths.flatMap((x) => x.results).length}`}>
          <AffectedTable rows={cmp.affected} caption="Paths this candidate affects" />
        </Panel>
      )}
      <Panel title="Worked figures" note={`${signal.name} to ${receiver}, current settings`}>
        <div className="tl-worked">
          <Steps title="End-to-end delay, slowest" steps={[...delaySteps(r), ...rateStep(path)]} />
          <Steps title="Value error from sampling" steps={basis ? errorSteps(r) : []}>
            <p className="tl-note secondary">{basis ? errorText(basis) : <NoError gap={r.errorGap} signal={signal.id} />}</p>
          </Steps>
        </div>
      </Panel>
    </>
  );
}
