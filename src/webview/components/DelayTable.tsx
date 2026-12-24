import { useId } from 'react';
import { partOf, TERMS, type DelayPart } from '../lib/delayModel';
import type { ReceiverDelay } from '../lib/endToEndDelay';
import { Go } from '../lib/router';
import type { ValueError } from '../lib/sampling';
import { methodLabel } from '../lib/sampling';
import { marginText, outcomeTone } from '../lib/timing';
import { Status } from './timing/Status';
import { useReviewTarget } from './timing/useReviewTarget';
import './timing/timing.css';

const ms1 = (n: number) => n.toFixed(1) + ' ms';
const figure = (n: number) => (n === 0 ? '0' : n >= 100 ? n.toFixed(0) : Number(n.toPrecision(2)).toString());

/** A link to the setting that is missing, in place of a figure that would have to be made up. */
export function NotConfigured({ receiver, text = 'Not configured' }: { receiver: string; text?: string }) {
  return <Go to="devices" param={receiver} target={{ ...useReviewTarget(), receiver }} className="warn" aria-label={`${text}: set the sampling of ${receiver}`}>{text}</Go>;
}

/** Nominal / slowest. A known zero reads 0.0 ms, and an unknown says so. */
export function Pair({ row, part }: { row: ReceiverDelay; part: DelayPart }) {
  const v = partOf(row, part);
  if ('none' in v) return v.none === 'No limit' ? <span className="error">No limit</span> : <NotConfigured receiver={row.receiver} text={v.none} />;
  return <span className="mono">{v.atLeast ? 'at least ' : ''}{ms1(v.nominal)} / {ms1(v.worst)}</span>;
}

export function ErrorCell({ row, which }: { row: ReceiverDelay; which: 'nominal' | 'worst' }) {
  const error: ValueError | undefined = row.error;
  if (!error) return <span className="muted">Not available. {row.errorProblem}</span>;
  const pct = which === 'nominal' ? error.nominalPct : error.worstPct;
  const capped = which === 'nominal' ? error.nominalCapped : error.worstCapped;
  return (
    <>
      <span className="mono">{figure(error[which])}{error.unit ? ' ' + error.unit : ''} <span className="muted">({figure(pct)}%)</span></span>
      {capped && <div className="muted">Capped at the range</div>}
      {row.errorProvisional && <div className="warn">Provisional, frame rate only</div>}
    </>
  );
}

const COLUMNS = ['send', 'access', 'frame', 'receive', 'method'] as const;

/** What each column means, reached by keyboard, with a link to where its input is set. */
export function Definitions({ id }: { id: string }) {
  const review = useReviewTarget();
  return (
    <details className="tl-defs">
      <summary>What these columns mean</summary>
      <dl>
        {Object.entries(TERMS).map(([key, t]) => (
          <div key={key}>
            <dt>{t.label}</dt>
            <dd><span id={`${id}-${key}`}>{t.definition}</span> {t.input && <Go to={t.input.screen} target={review}>{t.input.label}</Go>}</dd>
          </div>
        ))}
      </dl>
      <p>
        Nominal figures assume a uniformly random phase between publisher and receiver, and a free bus. Their sum is an output of this model, not a measured average.
        Left out: sensor acquisition, application processing, scheduler jitter and clock alignment. A synchronised schedule would need its own model.
        Bus transfer time is one part of the delay from publisher to receiver, and that delay is not the age of the data since it was measured.
      </p>
    </details>
  );
}

/** End-to-end delay of each signal to each receiving LRU: nominal and slowest, with the value error from sampling. */
export function DelayTable({ rows, showSignal = true }: { rows: ReceiverDelay[]; showSignal?: boolean }) {
  const id = useId();
  if (rows.length === 0) return <p className="muted">No receiver is reached by a signal with a latency limit.</p>;
  const head = (key: keyof typeof TERMS, note?: string) => <th scope="col" aria-describedby={`${id}-${key}`}>{TERMS[key].label}{note && <div className="tl-unit">{note}</div>}</th>;
  return (
    <>
      <Definitions id={id} />
      <div className="scroll-x tl-scroll" tabIndex={0} role="region" aria-label="Delay by receiver">
        <table className="t tl-delays">
          <thead>
            <tr>
              {showSignal && <th scope="col">Signal</th>}
              <th scope="col">To</th>
              <th scope="col">Sampling method</th>
              {COLUMNS.map((c) => <th key={c} scope="col" aria-describedby={`${id}-${c}`}>{TERMS[c].label}<div className="tl-unit">nominal / slowest</div></th>)}
              <th scope="col">Nominal modelled delay</th>
              <th scope="col">Slowest modelled delay</th>
              {head('margin', 'full path')}
              <th scope="col">Status</th>
              {head('nominalError')}
              {head('worstError')}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.path.realization.id}/${r.path.frame.id}/${r.path.signal.id}/${r.receiver}`}>
                {showSignal && <th scope="row"><Go to="signals" param={r.path.signal.id}>{r.path.signal.name}</Go></th>}
                <td className="tl-to"><Go to="devices" param={r.receiver}>{r.receiver}</Go> <span className="muted">on {r.path.bus.name}</span></td>
                <td className="tl-method">
                  <span className={r.sampling.choice.source === 'missing' ? 'error' : undefined}>{methodLabel(r.sampling.choice)}</span>
                  <div className="muted">{r.sampling.rateHz ? `${r.sampling.rateHz} Hz` : <NotConfigured receiver={r.receiver} text={r.sampling.rateInvalid ? 'Sample rate not valid' : 'Sample rate not configured'} />}</div>
                </td>
                {COLUMNS.map((c) => <td key={c}><Pair row={r} part={c} /></td>)}
                <td className="mono">{r.nominalMs !== undefined ? ms1(r.nominalMs) : r.knownMs ? <>{ms1(r.knownMs.nominal)}<div className="warn">known part</div></> : <span className="error">No figure</span>}</td>
                <td className="mono">{r.worstMs !== undefined ? <>{ms1(r.worstMs)} <span className="muted">of {r.limitMs}</span></> : r.knownMs ? <>{ms1(r.knownMs.worst)} <span className="muted">of {r.limitMs}</span><div className="warn">known part</div></> : <span className="error">No limit</span>}</td>
                <td className="mono"><span className={outcomeTone(r)}>{marginText(r)}</span></td>
                <td><Status outcome={r} /></td>
                <td><ErrorCell row={r} which="nominal" /></td>
                <td><ErrorCell row={r} which="worst" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** The equations and assumptions behind the delay and error figures. */
export const DELAY_EQUATIONS = String.raw`Delay. With frame period $T_f = 1000/f_{frame}$, the receiving LRU's sample period $T_r = 1000/f_{LRU}$, both in ms, and sample spacing $T = \max(T_f, T_r)$:

$$t_{nominal} = \tfrac{1}{2}T_f + t_{frame} + \tfrac{1}{2}T_r + k_{n}\,T$$

$$t_{slowest} = T_f + B + T_r + k_{w}\,T, \qquad B = t_{access} + t_{frame}$$

In order, the parts are the transmit scheduling wait, bus access + transmission, the receiver sampling wait and the reconstruction delay. $t_{frame}$ is this frame's bits divided by the bit rate, and $t_{access}$ is the wait for other frames. Where the priority of every frame on a CAN bus is known, $B$ is a proven bound: one lower-priority frame already sending, plus every higher-priority frame as often as it recurs during the wait, with jitter. Elsewhere it is a one-pass estimate, every other frame sent once ahead of this one, and the true slowest case can be longer. An overloaded bus has no $B$ and so no margin. $k$ is the delay coefficient of the sampling method, in samples.

Remaining latency budget. With the latency limit $L$ of the signal:

$$M = L - (T_f + B + T_r + k_{w}\,T)$$

A path is judged by its slowest receiver as a whole; the largest parts of different receivers are never added together. Bus transfer only compares $L - B$. That is a partial comparison and no evidence of end-to-end compliance. A missing input leaves the result incomplete. If the known part alone is over $L$ the path is late whatever the rest turns out to be.

Value error. For a signal moving as a sine across its whole functional range $R$ at its bandwidth $f$, with $A = R/2$ and $\Delta = \max(T_f, T_r)/1000$ in seconds:

$$E = \min\left(R,\; c\,(2\pi f \Delta)^{n}\,A\right)$$

Hold methods ($n=1$) err by slope times spacing. Linear methods ($n=2$) err by curvature. $c$ is the error coefficient of the method, separate from its delay coefficient $k$. The cap at $R$ is a convention of this model and does not prove that an extrapolating method cannot overshoot. A method that waits for a later sample is compared with the signal at the earlier time its value stands for; its age is counted as delay instead.

Assumptions. Publisher and receiver clocks are not synchronised, and their relative phase is uniformly random. That is where the half-period waits come from. The nominal bus time assumes no other frame is ahead. A synchronised schedule needs its own phase model. Sensor acquisition, processing inside either LRU, scheduler jitter and clock alignment are not included. Each LRU has one sampling setting, taken to be the task that uses the signal.

Limits of the error figures. They use the sample spacing, not the total delay, and leave out encoding resolution, sensor noise and the extra age from delivery. They are neither RMS nor a confidence interval, and they overstate quantities that rarely swing across their full range at full bandwidth.`;
