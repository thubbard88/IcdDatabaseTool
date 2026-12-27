import { busLoad } from '../../../core/busLoad';
import { TERMS } from '../../../core/delayModel';
import type { ReceiverDelay } from '../../../core/endToEndDelay';
import { wayToLimit } from '../../../core/provable';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';
import { LoadFigure } from '../LoadFigure';
import { Panel } from '../ui';
import { calledWithSource } from '../../../core/sources';
import { part } from './CompareTable';
import { useReviewTarget } from './useReviewTarget';
import { WayNote } from './WayNote';

/** The bus that this path uses: its load, and its share of the delay. Neither is the end-to-end result, and both say so. */
export function BusTab({ result: r }: { result: ReceiverDelay }) {
  const { project } = useProject();
  const review = useReviewTarget();
  const { bus, message, bound } = r.path;
  const load = busLoad(project, bus);
  return (
    <>
      <Panel title={`Load of ${bus.name}`} note={load.basis}>
        <LoadFigure bus={bus} load={load} />
        <div className="scroll-x tl-scroll" tabIndex={0} role="region" aria-label="Load by message">
          <table className="t" style={{ minWidth: 480 }}>
            <thead><tr><th scope="col">Message</th><th scope="col">Sender</th><th scope="col">Rate</th><th scope="col">Load</th></tr></thead>
            <tbody>
              {load.rows.map((x) => (
                <tr key={x.message.id} className={x.message.id === message.id ? 'selected' : undefined}>
                  <th scope="row">{calledWithSource(project, x.message)}{x.message.id === message.id && <span className="muted"> (this path)</span>}</th>
                  <td>{x.publisher}</td>
                  <td>{x.rate}</td>
                  <td className="mono">{load.unassessed ? 'Not assessed' : `${x.pct.toFixed(2)}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="tl-note" style={{ marginTop: 10 }}><Go to="buses" param={bus.name} target={review}>Edit {bus.name}</Go></p>
      </Panel>
      <Panel title="Time on the bus only, not the end-to-end delay">
        <div className="tl-lab">
          <p><span className="badge">Bus part only, no verdict on the end-to-end limit</span></p>
          <div className="scroll-x tl-scroll" tabIndex={0} role="region" aria-label="Time on the bus">
            <table className="t tl-compare">
              <thead><tr><th scope="col">Slowest case</th><th scope="col">Time</th></tr></thead>
              <tbody>
                <tr><th scope="row">{TERMS.access.label}</th><td>{part(r, 'access')}</td></tr>
                <tr><th scope="row">{TERMS.frame.label}</th><td>{part(r, 'frame')}</td></tr>
                <tr className="total"><th scope="row">Bus access + transmission</th><td>{part(r, 'bus')}</td></tr>
              </tbody>
            </table>
          </div>
          <p className="tl-note secondary">{bound.status === 'bounded' ? 'A proven bound for a bus without errors.' : bound.status === 'overload' ? `No limit. ${bound.reason}` : `An estimate.${wayToLimit(project, r)?.place ? ` ${bound.reason}` : ''}`} The specified delay and the receiver are left out here: End-to-end delay has them.</p>
          {r.byEstimate && <p className="tl-note"><WayNote result={r} /></p>}
        </div>
      </Panel>
    </>
  );
}
