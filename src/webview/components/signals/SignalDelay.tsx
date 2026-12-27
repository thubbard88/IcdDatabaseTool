import { useId, type ReactNode } from 'react';
import { plain } from '../../../core/delayModel';
import type { ReceiverDelay } from '../../../core/endToEndDelay';
import { Go } from '../../lib/router';
import { list, publishersOf } from '../../../core/routing';
import { methodLabel } from '../../../core/sampling';
import { marginText, outcomeTone, transmissionText } from '../../../core/timing';
import { refOf } from '../../../core/timingSelection';
import { useProject } from '../../model/store';
import { DelayTable, NoSpecifiedDelay, NotConfigured, Pair } from '../DelayTable';
import { Status } from '../timing/Status';
import { useReviewTarget } from '../timing/useReviewTarget';
import './signalPage.css';

function Part({ label, value, children }: { label: string; value: ReactNode; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
      <dd className="sp-how">{children}</dd>
    </div>
  );
}

/** The delay to one receiver, part by part: what each is, where it is entered or that it is worked out. */
function OneDelay({ row: r }: { row: ReceiverDelay }) {
  const { project } = useProject();
  const review = useReviewTarget();
  const id = useId();
  const { path, receiver, sampling: s } = r;
  const { signal, bus, message, frame } = path;
  const sender = path.source ?? (list(publishersOf(project, message)) || 'the sender');
  const toReceiver = { to: 'devices' as const, param: receiver, target: { ...review, receiver } };
  const toFrame = { to: 'messages' as const, param: message.id, target: { ...review, ...refOf(r) } };
  const toBus = { to: 'buses' as const, param: bus.name, target: review };
  const access = r.accessMs && `up to ${plain(r.accessMs.worst)} ms`;

  return (
    <article className="sp-delay" aria-labelledby={id}>
      <h3 id={id}>To <Go to="devices" param={receiver}>{receiver}</Go> <span className="muted">{path.source !== undefined && `from ${path.source} `}on {bus.name}</span></h3>
      <dl className="sp-parts">
        <Part label="Specified delay" value={r.specifiedMs === undefined ? <NoSpecifiedDelay signal={signal} /> : <span className="mono">{plain(r.specifiedMs)} ms</span>}>
          Entered for the signal: the longest time from a new value in {sender} until its message is ready to send.{' '}
          <Go to="signals" param={signal.id} target={{ ...review, field: 'latencyMs' }}>Change the specified delay</Go>
        </Part>
        <Part label="Wait for the bus" value={access ? <span className="mono">{access}</span> : <span className="error">No limit</span>}>
          {!r.accessMs ? <>No limit: {path.bound.status === 'overload' ? path.bound.reason : 'the bus is overloaded'} </>
            : path.alone ? <>Worked out, not entered: nothing else is sent on {bus.name}, so the frame only waits for its own jitter, if it has any. </>
              : <>The time the frame sits ready in {sender} until {bus.name} is free, worked out from the other frames on the bus and its bit rate{r.byEstimate ? ', and only an estimate' : ''}. </>}
          <Go to="timing" param={signal.id} target={{ ...review, ...refOf(r), tab: 'bus' }}>Frames on {bus.name}</Go>
        </Part>
        <Part label="Transmission Time" value={<Pair row={r} part="frame" />}>
          Worked out, not entered: the frame’s bits divided by the bit rate, {transmissionText(path)}.{' '}
          <Go {...toBus}>Bit rate of {bus.name}</Go> <Go {...toFrame}>Size of the frame</Go>
        </Part>
        <Part label={`Wait until ${receiver} reads`} value={<Pair row={r} part="receive" />}>
          {s.rateHz ? <>{receiver} reads what it has received at {s.rateHz} Hz, one sample rate for the whole LRU. </>
            : <>{receiver} has no {s.rateInvalid ? 'valid ' : ''}sample rate, so this wait is not known. </>}
          {s.rateHz ? <Go {...toReceiver}>Change the sample rate of {receiver}</Go> : <NotConfigured receiver={receiver} text={`Set the sample rate of ${receiver}`} />}
        </Part>
        <Part label="Reconstruction delay" value={<Pair row={r} part="method" />}>
          Worked out from the sampling method of {receiver} ({methodLabel(s.choice)}), the frame rate of {frame.rateHz} Hz and the sample rate.{' '}
          <Go {...toReceiver} aria-label={`Change the sampling method of ${receiver}`}>Sampling method</Go> <Go {...toFrame} aria-label={`Change the frame rate of ${message.name}`}>Frame rate</Go>
        </Part>
        <Part label="Slowest modelled delay" value={r.worstMs !== undefined ? <span className="mono">{plain(r.worstMs)} ms</span> : r.knownMs ? <span className="warn">{plain(r.knownMs.worst)} ms, known part</span> : <span className="error">No limit</span>}>
          Worked out: the sum of the slowest of the parts above{r.byEstimate ? ', by estimate' : ''}. <Status outcome={r} />
        </Part>
        <Part label="End-to-end limit" value={r.limitMs === undefined ? <span className="muted">Not set</span> : <span className="mono">{plain(r.limitMs)} ms</span>}>
          Entered for the signal.{r.limitMs !== undefined && <> Margin, worked out: <span className={outcomeTone(r)}>{marginText(r)}</span>.</>}{' '}
          <Go to="signals" param={signal.id} target={{ ...review, field: 'endToEndMs' }}>Change the end-to-end limit</Go>
        </Part>
      </dl>
    </article>
  );
}

/** The end-to-end delay of one signal: each receiver part by part, then every figure side by side. */
export function SignalDelay({ rows }: { rows: ReceiverDelay[] }) {
  const { signal } = rows[0].path;
  return (
    <>
      <p className="secondary sp-intro">Each figure is nominal / slowest, except Transmission Time, which has one value.</p>
      {rows.map((r) => <OneDelay key={`${r.path.realization.id}/${r.path.frame.id}/${r.receiver}`} row={r} />)}
      <details className="sp-all">
        <summary>All figures side by side, with the value error from sampling</summary>
        <DelayTable rows={rows} showSignal={false} />
      </details>
      <p className="muted" style={{ marginTop: 10, fontSize: 13 }}>Equations and assumptions are on the <Go to="timing" param={signal.id}>Timing</Go> screen.</p>
    </>
  );
}
