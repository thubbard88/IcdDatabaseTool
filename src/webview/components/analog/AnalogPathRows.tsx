import { columnTotals, type AnalogPath } from '../../../core/analogDelay';
import { Go } from '../../lib/router';
import { fromSource } from '../../../core/sources';
import { delayText, marginText, outcomeTone } from '../../../core/timing';
import { useProject } from '../../model/store';
import { NoSpecifiedDelay } from '../DelayTable';
import { Status } from '../timing/Status';

const ms1 = (n: number | undefined) => (n === undefined ? <span className="warn">Not stated</span> : `${n.toFixed(1)} ms`);

/** Analog links in the table of signal paths. The converters and filters stand where a bus has its access and transmission. */
export function AnalogPathRows({ paths }: { paths: AnalogPath[] }) {
  const { project } = useProject();
  return (
    <>
      {paths.map((t) => {
        const g = t.governing;
        const c = g && columnTotals(g);
        return (
          <tr key={t.channel.id}>
            <th scope="row"><Go to="analog" param={t.bus.name} target={{ realization: t.realization.id, channel: t.channel.id, ...(g ? { receiver: g.receiver } : {}) }}>{t.signal.name}</Go></th>
            <td>{t.bus.name}{fromSource(project, t.realization.messageId)} to {t.results.length ? t.results.map((r) => r.receiver).join(', ') : 'no receiver'}</td>
            <td className="mono">{t.signal.latencyMs === undefined ? <NoSpecifiedDelay signal={t.signal} /> : `${t.signal.latencyMs} ms`}{t.slow && <div className="error" title={t.slow}>The source is too slow</div>}</td>
            <td className="mono">{c ? ms1(c.conversion) : 'No receiver'}<div className="muted">Conversion and conditioning</div></td>
            <td className="mono">{c ? ms1(c.receive === undefined || c.method === undefined ? undefined : c.receive + c.method) : 'No receiver'}</td>
            <td className="mono">{delayText(t)}</td>
            <td className="mono">{t.limitMs === undefined ? <span className="muted">Not set</span> : `${t.limitMs} ms`}</td>
            <td className="mono">{t.limitMs === undefined ? <span className="muted">—</span> : <span className={outcomeTone(t)}>{marginText(t)}</span>}</td>
            <td>{!g ? 'None' : t.status === 'overloaded' ? 'Not known' : <>{g.receiver}{t.status === 'incomplete' && <span className="muted"> on known figures</span>}</>}</td>
            <td><Status outcome={t} /></td>
          </tr>
        );
      })}
    </>
  );
}
