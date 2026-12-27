import { useId } from 'react';
import { partOf, TERMS, type DelayPart } from '../../core/delayModel';
import type { ReceiverDelay } from '../../core/endToEndDelay';
import { Go } from '../lib/router';
import { methodLabel, type ErrorGap } from '../../core/sampling';
import { marginText, outcomeTone } from '../../core/timing';
import type { Signal } from '../../core/model/types';
import { Status } from './timing/Status';
import { useReviewTarget } from './timing/useReviewTarget';
import './timing/timing.css';

const ms1 = (n: number) => n.toFixed(1) + ' ms';
const figure = (n: number) => (n === 0 ? '0' : n >= 100 ? n.toFixed(0) : Number(n.toPrecision(2)).toString());

/** A link to the setting that is missing, in place of a figure that would have to be made up. */
export function NotConfigured({ receiver, text = 'Not configured' }: { receiver: string; text?: string }) {
  return <Go to="devices" param={receiver} target={{ ...useReviewTarget(), receiver }} className="warn" aria-label={`${text}: set the sampling of ${receiver}`}>{text}</Go>;
}

/** The same for a signal that states no specified delay. */
export function NoSpecifiedDelay({ signal, text = 'Not set' }: { signal: Signal; text?: string }) {
  return <Go to="signals" param={signal.id} target={useReviewTarget()} className="warn" aria-label={`${text}: set the specified delay of ${signal.name}`}>{text}</Go>;
}

/** Nominal / slowest, and one value for the Transmission Time, which is always the same for a frame. A known zero reads 0.0 ms, and an unknown says so. */
export function Pair({ row, part }: { row: ReceiverDelay; part: DelayPart }) {
  const v = partOf(row, part);
  if ('none' in v) return v.none === 'No limit' ? <span className="error">No limit</span> : v.none === 'Not set' ? <NoSpecifiedDelay signal={row.path.signal} /> : <NotConfigured receiver={row.receiver} text={v.none} />;
  if (part === 'frame') return <span className="mono">{ms1(v.worst)}</span>;
  return <span className="mono">{v.atLeast ? 'at least ' : ''}{ms1(v.nominal)} / {ms1(v.worst)}</span>;
}

/** Why there is no error figure, as a link to where the missing value is set. Nothing is wrong with the design, so it has no warning colour. */
export function NoError({ gap, signal }: { gap?: ErrorGap; signal: string }) {
  const review = useReviewTarget();
  if (!gap?.needs) return <span className="muted">{gap?.text ?? 'Not available'}</span>;
  return <Go to="signals" param={signal} target={{ ...review, field: gap.needs }}>{gap.text}</Go>;
}

export function ErrorCell({ row, which }: { row: ReceiverDelay; which: 'nominal' | 'worst' }) {
  const { error } = row;
  if (!error) return <NoError gap={row.errorGap} signal={row.path.signal.id} />;
  const pct = which === 'nominal' ? error.nominalPct : error.worstPct;
  const capped = which === 'nominal' ? error.nominalCapped : error.worstCapped;
  return (
    <>
      <span className="mono">{figure(error[which])}{error.unit ? ' ' + error.unit : ''}{pct !== undefined && <> <span className="muted">({figure(pct)}%)</span></>}</span>
      {capped && <div className="muted">Its whole range</div>}
      {row.errorProvisional && <div className="warn">May be larger, receiver rate not set</div>}
    </>
  );
}

const COLUMNS = ['specified', 'access', 'frame', 'receive', 'method'] as const;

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
        Processing inside the publisher belongs to the specified delay. Left out: sensor acquisition, processing inside the receiver and clock alignment.
        The delay from publisher to receiver is not the age of the data since it was measured.
      </p>
    </details>
  );
}

/** End-to-end delay of each signal to each receiving LRU: nominal and slowest, with the value error from sampling. */
export function DelayTable({ rows, showSignal = true }: { rows: ReceiverDelay[]; showSignal?: boolean }) {
  const id = useId();
  if (rows.length === 0) return <p className="muted">No receiver is reached by a signal with a specified delay.</p>;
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
              {COLUMNS.map((c) => <th key={c} scope="col" aria-describedby={`${id}-${c}`}>{TERMS[c].label}{c !== 'frame' && <div className="tl-unit">nominal / slowest</div>}</th>)}
              <th scope="col">Nominal modelled delay</th>
              <th scope="col">Slowest modelled delay</th>
              {head('margin')}
              <th scope="col">Status</th>
              {head('nominalError')}
              {head('worstError')}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.path.realization.id}/${r.path.frame.id}/${r.path.signal.id}/${r.receiver}`}>
                {showSignal && <th scope="row"><Go to="signals" param={r.path.signal.id}>{r.path.signal.name}</Go></th>}
                <td className="tl-to"><Go to="devices" param={r.receiver}>{r.receiver}</Go> <span className="muted">{r.path.source !== undefined && `from ${r.path.source} `}on {r.path.bus.name}</span></td>
                <td className="tl-method">
                  <span className={r.sampling.choice.source === 'missing' ? 'error' : undefined}>{methodLabel(r.sampling.choice)}</span>
                  <div className="muted">{r.sampling.rateHz ? `${r.sampling.rateHz} Hz` : <NotConfigured receiver={r.receiver} text={r.sampling.rateInvalid ? 'Sample rate not valid' : 'Sample rate not configured'} />}</div>
                </td>
                {COLUMNS.map((c) => <td key={c}><Pair row={r} part={c} /></td>)}
                <td className="mono">{r.nominalMs !== undefined ? ms1(r.nominalMs) : r.knownMs ? <>{ms1(r.knownMs.nominal)}<div className="warn">known part</div></> : <span className="error">No figure</span>}</td>
                <td className="mono">{r.worstMs !== undefined ? <>{ms1(r.worstMs)} {r.limitMs !== undefined && <span className="muted">of {r.limitMs}</span>}</> : r.knownMs ? <>{ms1(r.knownMs.worst)} {r.limitMs !== undefined && <span className="muted">of {r.limitMs}</span>}<div className="warn">known part</div></> : <span className="error">No limit</span>}</td>
                <td className="mono"><span className={r.limitMs === undefined ? 'muted' : outcomeTone(r)}>{marginText(r)}</span></td>
                <td><Status outcome={r} /></td>
                {r.error ? <><td><ErrorCell row={r} which="nominal" /></td><td><ErrorCell row={r} which="worst" /></td></> : <td colSpan={2}><ErrorCell row={r} which="worst" /></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** The equations and assumptions behind the delay and error figures. */
export const DELAY_EQUATIONS = String.raw`End-to-end delay. It starts when the publishing LRU has a new value and ends when the receiving LRU uses it:

$$t_{slowest} = D + t_{access} + t_{frame} + T_r + k_{w}\,(T_f + T_r)$$

$$t_{nominal} = D + t_{frame} + \tfrac{1}{2}T_r + k_{n}\max(T_f, T_r)$$

$D$ is the specified delay of the signal: the longest time from the new value until its message is in the output buffer. It covers everything inside the publisher, also the wait for the next transmission.

$t_{access}$ is the wait for other frames, zero when nothing else is sent. $t_{frame}$ is the Transmission Time, bits divided by bit rate. A serial line sends each byte as a start bit, the data bits, a parity bit if there is one, and the stop bits. That is 10 bits with 8 data bits, no parity and one stop bit, and 11 with two stop bits. So 500 bytes at 500000 bit/s take 500 × 10 / 500000 = 10 ms with one stop bit, and 11 ms with two.

$T_r = 1000/f_{LRU}$ is one sample period of the receiving LRU, in ms. The last term is what its sampling method adds, with frame period $T_f = 1000/f_{frame}$ and delay coefficient $k$ in samples. Frames and readings are not in step, so a new value can just miss a reading: two values the LRU uses are $\max(T_f, T_r)$ apart on average, and up to $T_f + T_r$. The term is zero for zero-order hold.

Frame rate. A value can wait one whole frame period before it is sent, so the publisher can only meet $D$ when $T_f \le D$. That is checked by itself and not added to the delay.

Time on the bus. Where the priority of every frame on a CAN bus is known, $t_{access} + t_{frame}$ is a proven bound: one lower-priority frame already sending, plus every higher-priority frame as often as it recurs during the wait, with jitter. It holds while the bus has no errors, every node sends its most urgent frame first, and nothing is sent that is not in the project. A frame that is sent again after an error takes longer, and that is not counted. Elsewhere it is a one-pass estimate, every other frame sent once ahead of this one, and the true slowest case can be longer. An overloaded bus has no slowest case.

Analog links. $D$ lasts until the source hands the value to its converter, or until the value shows at the output of a source without one, so neither the update wait nor the response of the source is added again. The transfer, conversion, settling and filter of the output, the link, and the receiver follow.

End-to-end limit. When the signal has one, $L$, the margin is $M = L - t_{slowest}$. Without one there is a delay and nothing to judge it by. A path is judged by its slowest receiver as a whole; the largest parts of different receivers are never added together. A missing input leaves the result incomplete. If the known part alone is over $L$ the path is late whatever the rest turns out to be.

Value error. A receiver sees a signal only at certain moments, and the signal goes on moving in between. How far depends on how fast it can change. With $S$ the fastest change of the signal, in its unit per second, and $\Delta = (T_f + T_r)/1000$ the longest time between two values the receiver uses, in seconds, it moves by at most $S\,\Delta$: at 10 kt/s, with 10 ms between frames and 10 ms between readings, by 0.2 kt. On an analog link $\Delta$ is the sum of the periods of all samplers on the path. A method that holds a value ($n=1$) is off by

$$E = c\,S\,\Delta$$

A method that draws a line through the samples ($n=2$) follows a steady change exactly, and is off only where the signal bends. How sharply it can bend, $b$, follows from its bandwidth $f$, its fastest change and its range $R$:

$$E = c\,b\,\Delta^{2}, \qquad b = \min\left(2\pi f S,\; (2\pi f)^{2}\,\tfrac{R}{2}\right)$$

$c$ is the error factor of the method, one for the average and one for the largest error, separate from its delay coefficient $k$. Where the range is known, no error is shown as more than $R$. That is a convention, and does not prove that a method which extends a line forward cannot overshoot. A signal whose fastest change is not set has no error figure, because a guess would say nothing about it. A method that waits for a later sample is compared with the signal at the earlier time its value stands for; its age is counted as delay instead.

Assumptions. Publisher and receiver clocks are not synchronised, and their relative phase is uniformly random. That is where the half-period wait comes from. The nominal bus time assumes no other frame is ahead. A synchronised schedule needs its own phase model. Processing inside the publisher belongs to $D$. Sensor acquisition, processing inside the receiver and clock alignment are not included. Each LRU has one sampling setting, taken to be the task that uses the signal.

Limits of the error figures. They count only what happens between samples. Rounding in the encoding, sensor noise and the time the value takes to arrive are left out, so against the signal at this moment a held value can be further off, by $S$ times that time. The average holds while the signal changes at its fastest. It is not an average over a flight, and there is no confidence level behind either figure.`;
