import { partOf, TERMS, totalText } from '../../../core/delayModel';
import type { ReceiverDelay } from '../../../core/endToEndDelay';

/** One or more delays as stacked bars on one axis from zero. Each part has its own letter and pattern as well as a colour. */

const PARTS = [
  { key: 'specified', letter: 'S', label: TERMS.specified.label },
  { key: 'bus', letter: 'B', label: 'Bus access + transmission' },
  { key: 'receive', letter: 'R', label: TERMS.receive.label },
  { key: 'method', letter: 'M', label: TERMS.method.label },
] as const;

/** A round step that gives about five ticks. */
export function tickStep(max: number): number {
  const rough = max / 5;
  const unit = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5, 10].map((m) => m * unit).find((s) => s >= rough) ?? 10 * unit;
}

/** How far the known delay is past the limit. */
const over = (r: ReceiverDelay) => (r.knownMarginMs !== undefined ? Math.max(0, -r.knownMarginMs) : 0);

export function DelayBars({ rows }: { rows: { label: string; result: ReceiverDelay }[] }) {
  const limit = rows[0].result.limitMs;
  // Room after the last known part for the words that say more is to come.
  const room = rows.some((r) => r.result.worstMs === undefined) ? 1.4 : 1.12;
  const max = Math.max(limit ?? 0, ...rows.map((r) => r.result.knownMs?.worst ?? r.result.specifiedMs ?? 0)) * room || 1;
  const at = (ms: number) => `${(ms / max) * 100}%`;
  const step = tickStep(max);
  const ticks = Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => Number((i * step).toPrecision(6)));
  const spoken = rows.map(({ label, result }) => `${label}: ${totalText(result)}`).join('. ');
  return (
    <figure className="tl-bars" role="img" aria-label={`Slowest modelled delay${limit === undefined ? '' : ` against the ${limit} ms end-to-end limit`}. ${spoken}. Exact values are in the table below.`}>
      <div className="tl-plot">
        {limit !== undefined && <div className="tl-limit-label"><span style={{ left: at(limit) }}>Limit {limit} ms</span></div>}
        {limit !== undefined && <div className="tl-limit" style={{ left: at(limit) }} />}
        {rows.map(({ label, result }) => (
          <div key={label} className="tl-bar">
            <div className="tl-bar-head"><strong>{label}</strong> <span className={result.late ? 'error' : undefined}>{totalText(result)}</span>{over(result) > 0 && <span className="error"> · over the limit by {result.status === 'incomplete' ? 'at least ' : ''}{over(result).toFixed(2)} ms</span>}</div>
            <div className="tl-track">
              {PARTS.map((part) => {
                const v = partOf(result, part.key);
                // Past an unlimited bus wait there is no place on the axis for the rest.
                if ('none' in v || v.worst <= 0 || (!result.busMs && part.key !== 'specified')) return null;
                const share = (v.worst / max) * 100;
                return (
                  <div key={part.key} className={`tl-seg ${part.key}`} data-part={part.key} style={{ width: `${share}%` }} title={`${part.label}: ${v.worst.toFixed(2)} ms`}>
                    {share > 3 && <span>{part.letter}{share > 12 ? ` ${v.worst.toFixed(2)}` : ''}</span>}
                  </div>
                );
              })}
              {result.status === 'overloaded' && <div className="tl-open error">No limit, the bus is overloaded</div>}
              {result.status === 'incomplete' && <div className="tl-open warn">+ unknown</div>}
            </div>
            {/* On the axis of the bar, from the limit to the end of the known delay. */}
            {limit !== undefined && over(result) > 0 && <div className="tl-over" style={{ marginLeft: at(limit), width: at(over(result)) }} />}
          </div>
        ))}
        <div className="tl-axis">{ticks.map((t) => <span key={t} style={{ left: at(t) }}>{t}</span>)}</div>
      </div>
      <figcaption>
        {PARTS.map((part) => <span key={part.key}><i className={`tl-seg ${part.key}`}><span>{part.letter}</span></i>{part.label}</span>)}
        <span className="muted">Axis in ms</span>
      </figcaption>
    </figure>
  );
}
