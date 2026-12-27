import { loadAssumption, type BusLoad } from '../../core/busLoad';
import type { Bus } from '../../core/model/types';

/** Green only for a whole figure with a limit to be under. Without a message there is nothing that was found to fit. */
export const loadTone = (bus: Bus, load: BusLoad) => (load.over ? 'error' : !load.rows.length && !load.unassessed ? 'muted' : bus.loadLimitPct === undefined || load.unassessed || load.understated ? 'warn' : 'ok');

/** Never green while it is in doubt who sends on the bus. */
export const doubted = (tone: ReturnType<typeof loadTone>, unverified?: boolean) => (unverified && tone === 'ok' ? 'warn' : tone);

function LoadScale({ limit }: { limit: number | undefined }) {
  const at = limit === undefined ? undefined : Math.min(limit, 100);
  return (
    <div className="muted" style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, margin: '6px 0 14px' }}>
      <span style={{ visibility: at !== undefined && at < 20 ? 'hidden' : undefined }}>0%</span>
      {at === undefined
        ? <span className="warn">No limit set, so the load is not judged below 100%</span>
        : <span className="warn" style={{ position: 'absolute', left: `clamp(2.7em, ${at}%, 100% - 2.7em)`, transform: 'translateX(-50%)', whiteSpace: 'nowrap' }}>limit {limit}%</span>}
      <span style={{ visibility: at !== undefined && at > 80 ? 'hidden' : undefined }}>100%</span>
    </div>
  );
}

/** The load of a bus as a figure and a bar with its limit, and what it leaves out or takes for granted. `unverified` when it is in doubt who sends. */
export function LoadFigure({ bus, load, unverified }: { bus: Bus; load: BusLoad; unverified?: boolean }) {
  const limit = bus.loadLimitPct;
  const tone = doubted(loadTone(bus, load), unverified);
  const assumes = loadAssumption(bus);
  const width = Math.min(100, Math.max(load.pct, load.pct > 0 ? 0.5 : 0));
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginBottom: 8 }}>
        <div className={tone} style={{ fontSize: 30, fontWeight: 600 }}>{load.text}</div>
        <div className="secondary" style={{ fontSize: 13 }}>{load.detail}{unverified && <span className="warn"> · Not verified</span>}</div>
      </div>
      <div
        role="img"
        aria-label={`Bus load ${load.text}${limit !== undefined ? `, limit ${limit}%` : ''}`}
        style={{ position: 'relative', height: 14, background: 'var(--ground)', border: '1px solid var(--line-strong)', borderRadius: 3 }}
      >
        <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${width}%`, background: `var(--${tone})`, borderRadius: 2 }} />
        {limit !== undefined && (
          <div style={{ position: 'absolute', left: `${Math.min(limit, 100)}%`, top: -4, bottom: -4, width: 2, background: 'var(--warn)' }} />
        )}
      </div>
      <LoadScale limit={limit} />
      {load.understated && <p className="warn" style={{ fontSize: 13, marginBottom: 10 }}>{load.understated}, so the load is understated.</p>}
      {assumes && <p className="muted" style={{ fontSize: 12, marginBottom: 10 }}>{assumes}</p>}
    </>
  );
}
