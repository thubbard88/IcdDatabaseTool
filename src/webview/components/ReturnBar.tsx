import { currentRoute } from '../../core/currentName';
import { travel, type Route } from '../lib/router';
import { missingParts } from '../../core/targets';
import { useGoneLine } from '../lib/returnSpot';
import { useProject } from '../model/store';
import './review/review.css';

/** Above a page that was opened to mend something: the way back to where that started. `useReturn` gives what it takes. */
export function ReturnBar({ label, to, route }: { label: string; to: number; route: Route }) {
  const { project } = useProject();
  const gone = missingParts(project, currentRoute(project, route));
  return (
    <section className="review-bar" aria-label="Way back">
      <p>
        Opened from {label}.
        {gone.length > 0 && <span className="warn"> {gone.map((m) => m.text).join(' ')}</span>}
      </p>
      <button type="button" className="btn primary" onClick={() => travel(to)}>Back to {label}</button>
    </section>
  );
}

/** After Back or Forward: that the row or record is gone since. */
export function GoneLine() {
  const text = useGoneLine();
  return <div role="status" className={text ? 'row callout gone-line' : 'sr-only'}>{text}</div>;
}

/** Where the row a repair was started from is no longer listed: why, and a way to it. Only the reader takes it. */
export function RowLeft({ why, onShow, action = 'Show repaired path' }: { why: string; onShow: () => void; action?: string }) {
  return (
    <div className="row callout" style={{ marginBottom: 10 }}>
      <p role="status">{why}</p>
      <button type="button" className="btn" onClick={onShow}>{action}</button>
    </div>
  );
}
