import type { ReceiverDelay } from '../lib/endToEndDelay';
import { Go } from '../lib/router';
import type { Span, ValueError } from '../lib/sampling';
import { signedMs } from '../lib/timing';

const ms1 = (n: number) => n.toFixed(1) + ' ms';
const figure = (n: number) => (n === 0 ? '0' : n >= 100 ? n.toFixed(0) : Number(n.toPrecision(2)).toString());

function Pair({ span }: { span: Span }) {
  return span.worst === 0 ? <span className="muted">—</span> : <span className="mono">{ms1(span.nominal)} / {ms1(span.worst)}</span>;
}

function ErrorCell({ error, which }: { error: ValueError | undefined; which: 'nominal' | 'worst' }) {
  if (!error) return <span className="muted" title="Needs the signal's bandwidth and a numeric range">—</span>;
  const pct = which === 'nominal' ? error.nominalPct : error.worstPct;
  return <span className="mono">{figure(error[which])}{error.unit ? ' ' + error.unit : ''} <span className="muted">({figure(pct)}%)</span></span>;
}

/** End-to-end delay of each signal to each receiving LRU: nominal and worst case, with the value error from sampling. */
export function DelayTable({ rows, showSignal = true }: { rows: ReceiverDelay[]; showSignal?: boolean }) {
  if (rows.length === 0) return <p className="muted">No receiver is reached by a signal with a latency limit.</p>;
  return (
    <div className="scroll-x">
      <table className="t delay-table" style={{ minWidth: 1080 }}>
        <thead>
          <tr>
            {showSignal && <th scope="col">Signal</th>}
            <th scope="col">To</th>
            <th scope="col">Sampling method</th>
            <th scope="col" title="Nominal / worst case">Wait to send</th>
            <th scope="col" title="Nominal / worst case">On the bus</th>
            <th scope="col" title="Nominal / worst case">Quantization</th>
            <th scope="col" title="Nominal / worst case">Method</th>
            <th scope="col">Nominal delay</th>
            <th scope="col">Worst-case delay</th>
            <th scope="col">Margin</th>
            <th scope="col">Nominal error</th>
            <th scope="col">Worst-case error</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.path.realization.id}/${r.path.frame.label ?? ''}/${r.path.signal.id}/${r.receiver}`}>
              {showSignal && <th scope="row"><Go to="signals" param={r.path.signal.id}>{r.path.signal.name}</Go></th>}
              <td><Go to="devices" param={r.receiver}>{r.receiver}</Go> <span className="muted">on {r.path.bus.name}</span></td>
              <td>
                {r.sampling.method.label}
                <div className={r.sampling.rateHz ? 'muted' : 'warn'}>{r.sampling.rateHz ? `${r.sampling.rateHz} Hz` : 'Sample rate not set'}</div>
              </td>
              <td><Pair span={r.sendMs} /></td>
              <td><Pair span={r.busMs} /></td>
              <td><Pair span={r.sampling.sampleMs} /></td>
              <td><Pair span={r.sampling.methodMs} /></td>
              <td className="mono">{ms1(r.nominalMs)}</td>
              <td className="mono">{ms1(r.worstMs)} <span className="muted">of {r.limitMs}</span></td>
              <td className="mono">{r.marginMs < 0 ? <span className="error">{signedMs(r.marginMs)}, over</span> : <span className="ok">{signedMs(r.marginMs)}</span>}</td>
              <td><ErrorCell error={r.error} which="nominal" /></td>
              <td><ErrorCell error={r.error} which="worst" /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The equations and assumptions behind the delay and error figures. */
export const DELAY_EQUATIONS = String.raw`Delay. With frame period $T_f = 1/f_{frame}$, the receiving LRU's sample period $T_s = 1/f_{LRU}$, and sample spacing $T = \max(T_f, T_s)$:

$$t_{nominal} = \tfrac{1}{2}T_f + t_{frame} + \tfrac{1}{2}T_s + k_{nom}\,T$$

$$t_{worst} = T_f + t_{frame} + t_{others} + T_s + k_{worst}\,T$$

$t_{frame}$ is this frame's bits divided by the bit rate, and $t_{others}$ is the wait for other frames. Where the priority of every frame on a CAN bus is known it is a proven bound: one lower-priority frame already sending, plus every higher-priority frame as often as it recurs during the wait, with jitter. Elsewhere it is an estimate, every other frame sent once ahead of this one, and the true worst case can be longer. $\tfrac{1}{2}T_s$ and $T_s$ are the quantization delay: data arrives at a random point in the LRU's cycle and waits for the next sample. $k$ is the delay of the sampling method in samples.

Value error. For a signal moving as fast as its bandwidth $f_{bw}$ allows across its whole functional range, with $A$ half the range and $\omega = 2\pi f_{bw}$:

$$e = c\,(\omega T)^{n}\,A, \qquad e \le 2A$$

Hold methods ($n=1$) err by slope times age: $e_{worst} = \omega T A$. Linear methods ($n=2$) err by curvature: $e_{worst} = \tfrac{1}{8}(\omega T)^2 A$ between samples, $(\omega T)^2 A$ when extrapolating.

Assumptions. Publisher and receiver clocks are not synchronised. Nominal is the average over a uniformly random arrival time; the nominal bus time assumes no other frame is ahead. An LRU with no sample rate set contributes no quantization delay. Processing time inside either LRU is not included. The error is from sampling in time only; it does not include the resolution of the encoding.`;
