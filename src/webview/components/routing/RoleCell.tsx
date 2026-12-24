import type { CSSProperties, Ref } from 'react';
import type { RouteEvaluation } from '../../lib/interfaces';
import { list } from '../../lib/routing';
import type { Device, Message, Role } from '../../model/types';
import { StatusBadge } from '../interfaces/RouteChanges';

const WORD: Record<Role, string> = { '': 'no role', P: 'publishes', S: 'subscribes' };
const LABEL: Record<Role, string> = { '': '–', P: 'PUB', S: 'SUB' };

function cellStyle(role: Role, noBus: boolean, compact?: boolean): CSSProperties {
  const line = role && noBus ? 'var(--error)' : role === 'P' ? 'var(--accent)' : role === 'S' ? 'var(--warn)' : 'var(--line)';
  return {
    ...(compact ? { width: '100%', minHeight: 42, padding: '3px 6px' } : { width: 112, minHeight: 48, padding: '5px 6px' }),
    borderRadius: 4,
    fontWeight: 500,
    border: `1px solid ${line}`,
    background: role === 'P' ? 'var(--accent)' : 'transparent',
    color: role === 'P' ? 'var(--on-accent)' : role === 'S' ? 'var(--warn)' : 'var(--muted)',
  };
}

/** The role of one device in one message, which a click changes, and under it how the route fares, which a click explains. */
export function RoleCell({ message: m, device: d, role, buses, route, here, onCycle, onInspect, keep, tabIndex, compact }: {
  message: Message;
  device: Device;
  role: Role;
  buses: string[];
  route?: RouteEvaluation;
  /** The route inspector shows this cell. */
  here: boolean;
  onCycle: () => void;
  onInspect: () => void;
  /** Gets the button that a link to this cell goes to. */
  keep?: Ref<HTMLButtonElement>;
  tabIndex?: number;
  /** Every row has the same height, so long lists of buses are cut off. */
  compact?: boolean;
}) {
  const busText = !role ? '' : buses.length ? list(buses) : 'no bus';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: compact ? 2 : 4 }}>
      <button
        type="button"
        ref={role ? undefined : keep}
        tabIndex={tabIndex}
        className="mono"
        style={cellStyle(role, role !== '' && buses.length === 0, compact)}
        title={compact && buses.length > 1 ? busText : undefined}
        aria-label={`${d.id} ${WORD[role]} ${m.name}${role ? ' on ' + busText : ''}`}
        onClick={onCycle}
      >
        <span style={{ display: 'block' }}>{LABEL[role]}</span>
        <span className="role-buses" style={{ display: 'block', fontSize: 11, fontWeight: 400 }}>{busText}</span>
      </button>
      {role && (
        <button
          type="button" ref={keep} aria-expanded={here} tabIndex={tabIndex}
          aria-label={route ? `Inspect ${m.name} at ${d.id}: ${route.status}${route.status === 'Realized' && !route.confirmed ? ', capabilities not confirmed' : ''}` : `Inspect ${m.name} at ${d.id}`}
          style={{ minHeight: 24, padding: 2, border: 0, background: 'transparent', color: 'var(--text-2)', fontSize: 11 }}
          onClick={onInspect}
        >
          {route ? <StatusBadge status={route.status} /> : <span style={{ textDecoration: 'underline' }}>Details</span>}
          {route?.status === 'Realized' && !route.confirmed && <span className="muted" style={{ display: 'block' }}>not confirmed</span>}
        </button>
      )}
    </div>
  );
}
