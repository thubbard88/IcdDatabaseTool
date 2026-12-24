import type { AnalogDelay, DelayTerm } from '../../lib/analogDelay';
import { analogChains } from '../../lib/analogChecks';
import { Go, type Target } from '../../lib/router';
import { marginText, outcomeTone } from '../../lib/timing';
import { useProject } from '../../model/store';
import { Status } from '../timing/Status';

const ms = (n: number) => `${n.toFixed(3)} ms`;
const small = (n: number) => String(Number(n.toPrecision(2)));
export const basisText = (t: Pick<DelayTerm, 'basis'>) => (t.basis === 'derived' ? 'worked out' : t.basis ?? 'not stated');

/** The Analog I/O page at one channel, and one receiver of it. */
export const channelTarget = (r: Pick<AnalogDelay, 'item' | 'receiver'>): Target => ({ realization: r.item.realization.id, channel: r.item.channel.id, receiver: r.receiver });

/** Every term of the delay to one receiver, with where each figure comes from and what they add up to. */
export function AnalogTerms({ result: r }: { result: AnalogDelay }) {
  const total = r.worstMs !== undefined ? 'Total' : 'Total of what is known';
  return (
    <>
      <div className="scroll-x" tabIndex={0} role="region" aria-label={`Delay terms to ${r.receiver}`}>
        <table className="t" style={{ minWidth: 640 }}>
          <thead><tr><th scope="col">Term</th><th scope="col">At</th><th scope="col" className="num">Nominal</th><th scope="col" className="num">Worst</th><th scope="col">Basis</th></tr></thead>
          <tbody>
            {r.terms.map((t) => (
              <tr key={`${t.end}/${t.key}`}>
                <th scope="row">{t.label}{t.note && <div className="muted" style={{ fontWeight: 400 }}>{t.note}</div>}</th>
                <td>{t.device}</td>
                {t.ms ? <><td className="num mono">{ms(t.ms.nominal)}</td><td className="num mono">{ms(t.ms.worst)}</td></> : <td colSpan={2} className="num warn">Not stated</td>}
                <td className={t.basis === 'assumed' || !t.ms ? 'warn' : undefined}>{t.ms ? basisText(t) : t.missing}{t.ref && <div className="muted">{t.ref}</div>}</td>
              </tr>
            ))}
            <tr>
              <th scope="row">{total}</th><td />
              {r.knownMs ? <><td className="num mono">{ms(r.knownMs.nominal)}</td><td className="num mono">{ms(r.knownMs.worst)}</td></> : <td colSpan={2} className="num error">No limit</td>}
              <td><Status outcome={r} /></td>
            </tr>
          </tbody>
        </table>
      </div>
      <ul className="an-notes">
        <li>{r.limitMs === undefined ? 'The signal has no latency limit, so there is no margin.' : <>Limit {r.limitMs} ms. Margin <span className={outcomeTone(r)}>{marginText(r)}</span>.</>}</li>
        {r.schedules.map((s) => <li key={s.end}>{s.device} schedule: {s.text}. {s.over ? <span className="error">It cannot keep up, so no limit can be put on the delay.</span> : s.missing.length ? <span className="warn">Not stated: {s.missing.join(', ')}.</span> : 'It fits.'}</li>)}
        {r.estimates.length > 0 && <li className="warn">Not proven, because these are not datasheet limits: {r.estimates.join(', ')}.</li>}
        <li>{r.error ? <>Sampling error estimate: {small(r.error.nominal)} nominal, {small(r.error.worst)} worst{r.error.unit ? ` ${r.error.unit}` : ''}, at a sample spacing of {small(r.spacingMs!)} ms.</> : <>Sampling error is not available. {r.errorProblem}</>}</li>
      </ul>
    </>
  );
}

/** What an open row of the delay table shows for an analog path. */
export function AnalogDelayDetail({ result: r, review }: { result: AnalogDelay; review?: Target }) {
  const { project } = useProject();
  const chain = analogChains(project).find((f) => f.id === `analog-chain:${r.channel.id}/${r.receiver}`);
  return (
    <div>
      <AnalogTerms result={r} />
      {chain && <p className="secondary">{chain.text}</p>}
      <p><Go to="analog" param={r.item.bus.name} target={{ ...review, ...channelTarget(r) }}>Open {r.channel.id} on Analog I/O</Go></p>
    </div>
  );
}
