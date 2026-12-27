import { list, plural } from '../../../core/routing';
import { STATUS_WORD, type RouteChange, type RouteStatus } from '../../../core/interfaces';

const TONE: Record<RouteStatus, string> = { Realized: 'ok', Unrealized: 'warn', Incompatible: 'error', Unknown: 'muted' };

/** The physical status of a subscription, in words. */
export function StatusBadge({ status }: { status: RouteStatus }) {
  return <span className={`badge ${TONE[status]}`}>{STATUS_WORD[status]}</span>;
}

/** What a change that is only being looked at would do to deliveries. */
export function RouteChanges({ changes }: { changes: RouteChange[] }) {
  if (!changes.length) return <p className="muted" style={{ fontSize: 13 }}>No subscription is delivered differently.</p>;
  return (
    <div style={{ fontSize: 13 }}>
      <p>{plural(changes.length, 'subscription')} affected:</p>
      <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
        {changes.map((c) => (
          <li key={`${c.messageId}/${c.receiver}`}>
            {c.name} to {c.receiver}: {c.before === c.after ? `stays ${STATUS_WORD[c.after].toLowerCase()}` : `${STATUS_WORD[c.before]} becomes ${STATUS_WORD[c.after].toLowerCase()}`}
            {c.lost.length > 0 && <span className="error">, no longer on {list(c.lost)}</span>}
            {c.gained.length > 0 && <span className="ok">, now on {list(c.gained)}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
