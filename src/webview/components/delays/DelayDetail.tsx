import type { ReactNode } from 'react';
import { isAnalogDelay, type DelayRow } from '../../../core/delayView';
import { delaySteps, errorBasis, errorText, rateStep, TERMS, type DelayPart } from '../../../core/delayModel';
import { Go } from '../../lib/router';
import type { Target } from '../../../core/places';
import { methodLabel } from '../../../core/sampling';
import { marginText, outcomeTone } from '../../../core/timing';
import { refOf } from '../../../core/timingSelection';
import { AnalogDelayDetail } from '../analog/AnalogDelayDetail';
import { ErrorCell, NotConfigured, Pair } from '../DelayTable';
import { Status } from '../timing/Status';
import { WayNote } from '../timing/WayNote';

const PARTS: DelayPart[] = ['specified', 'access', 'frame', 'receive', 'method'];
const ms1 = (n: number) => n.toFixed(1) + ' ms';

/** Everything the model has to say about one path. Mounted only while its row is open. */
export function DelayDetail({ row, review }: { row: DelayRow; review?: Target }) {
  const r = row.detail;
  if (isAnalogDelay(r)) return <AnalogDelayDetail result={r} review={review} />;
  const { bound } = r.path;
  const basis = errorBasis(r);
  const total = (of: 'nominal' | 'worst', whole: number | undefined) =>
    (whole !== undefined ? ms1(whole) : r.knownMs ? <>{ms1(r.knownMs[of])} <span className="warn">known part</span></> : <span className="error">{of === 'worst' ? 'No limit' : 'No figure'}</span>);
  return (
    <div className="dl-detail">
      <Facts title="Path">
        <Fact label="Message and frame">{row.message.name} · <span className="mono">{row.frame}</span> <span className="muted">({r.path.frame.id})</span></Fact>
        <Fact label="Bus">{row.bus}</Fact>
        <Fact label="Sent by">{row.publishers.join(', ') || <span className="warn">No sender on this bus</span>}</Fact>
        <Fact label="Received by"><Go to="devices" param={row.receiver} target={review}>{row.receiver}</Go></Fact>
        <Fact label="Sampling method"><span className={r.sampling.choice.source === 'missing' ? 'error' : undefined}>{methodLabel(r.sampling.choice)}</span></Fact>
        <Fact label="Receiver rate">{r.sampling.rateHz ? `${r.sampling.rateHz} Hz` : <NotConfigured receiver={row.receiver} text={r.sampling.rateInvalid ? 'Sample rate not valid' : 'Sample rate not configured'} />}</Fact>
      </Facts>
      <Facts title="Delay, nominal / slowest">
        {PARTS.map((part) => <Fact key={part} label={TERMS[part].label}><Pair row={r} part={part} /></Fact>)}
        <Fact label="Nominal modelled delay"><span className="mono">{total('nominal', r.nominalMs)}</span></Fact>
        <Fact label="Slowest modelled delay"><span className="mono">{total('worst', r.worstMs)}</span></Fact>
        <Fact label="End-to-end limit">{r.limitMs === undefined ? <span className="muted">Not set</span> : <span className="mono">{r.limitMs} ms</span>}</Fact>
        {r.limitMs !== undefined && <Fact label={TERMS.margin.label}><span className={`mono ${outcomeTone(r)}`}>{marginText(r)}</span></Fact>}
      </Facts>
      <Facts title="Basis">
        <Fact label="Status"><Status outcome={r} /></Fact>
        {rateStep(r.path).map(([label, text]) => <Fact key={label} label={label}><span className={r.path.slow ? 'error' : undefined}>{text}.</span></Fact>)}
        <Fact label="Time on the bus">{bound.status === 'bounded' ? 'A proven bound for a bus without errors: the place of every frame on it is known.' : `${bound.status === 'unknown' ? 'An estimate' : 'No limit'}. ${bound.reason}`}</Fact>
        {r.byEstimate && <Fact label="To end the estimate"><WayNote result={r} /></Fact>}
        {r.missing.length > 0 && <Fact label="Missing"><span className="warn">{r.missing.join('. ')}.</span></Fact>}
      </Facts>
      <Facts title="Value error from sampling">
        {basis ? (
          <>
            <Fact label={TERMS.nominalError.label}><ErrorCell row={r} which="nominal" /></Fact>
            <Fact label={TERMS.worstError.label}><ErrorCell row={r} which="worst" /></Fact>
            <Fact label="What it means">{errorText(basis)}</Fact>
          </>
        ) : <Fact label={TERMS.worstError.label}><ErrorCell row={r} which="worst" /></Fact>}
      </Facts>
      <Facts title="Worked calculation">
        {delaySteps(r).map(([label, text]) => <Fact key={label} label={label}>{text}</Fact>)}
      </Facts>
      <p><Go to="timing" param={row.signal.id} target={{ ...refOf(r), ...review, tab: 'rates' }}>Compare changes to this path</Go></p>
    </div>
  );
}

function Facts({ title, children }: { title: string; children: ReactNode }) {
  return <section><h4>{title}</h4><dl>{children}</dl></section>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}
