import { useEffect, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import type { RouteEvaluation } from '../../lib/interfaces';
import { ROLES } from '../../lib/roleEdit';
import { list } from '../../lib/routing';
import type { Device, Message, Role } from '../../model/types';
import { StatusBadge } from '../interfaces/RouteChanges';

const WORD: Record<Role, string> = { '': 'no role', P: 'publishes', S: 'subscribes' };
const LABEL: Record<Role, string> = { '': '–', P: 'PUB', S: 'SUB' };

/** Filled, or with a full line, only when wiring carries the message. Dashed while that is pending. */
function roleStyle(role: Role, pending: boolean, compact?: boolean): CSSProperties {
  const line = role === 'P' ? 'var(--accent)' : role === 'S' ? 'var(--warn)' : 'var(--line)';
  return {
    display: 'flex', flexDirection: 'column', justifyContent: 'center',
    ...(compact ? { width: '100%', minHeight: 42, padding: '3px 6px' } : { width: 112, minHeight: 48, padding: '5px 6px' }),
    borderRadius: 4,
    fontWeight: 500,
    border: `1px ${pending ? 'dashed' : 'solid'} ${line}`,
    background: role === 'P' && !pending ? 'var(--accent)' : 'transparent',
    color: role === 'P' ? (pending ? 'var(--accent)' : 'var(--on-accent)') : role === 'S' ? 'var(--warn)' : 'var(--muted)',
  };
}

/** The role of one device in one message, and how its route fares. The table cell around it takes the click: what that does depends on the mode. */
export function RoleCell({ message: m, device: d, role, buses, route, tabIndex, compact }: {
  message: Message;
  device: Device;
  role: Role;
  buses: string[];
  route?: RouteEvaluation;
  tabIndex?: number;
  /** Every row has the same height, so long lists of buses are cut off. */
  compact?: boolean;
}) {
  const pending = role !== '' && buses.length === 0;
  const busText = list(buses);
  const status = route && `${route.status}${route.status === 'Realized' && !route.confirmed ? ', capabilities not confirmed' : ''}`;
  return (
    <button
      type="button" className="role-cell" tabIndex={tabIndex} title={compact && buses.length > 1 ? busText : undefined}
      aria-label={`${d.id} ${WORD[role]} ${m.name}${pending ? ', pending: no wiring carries it' : role ? ` on ${busText}` : ''}${status ? `. ${status}` : ''}`}
    >
      <span className="mono" style={roleStyle(role, pending, compact)}>
        <span>{LABEL[role]}</span>
        {role && <span className="role-buses" style={{ fontSize: 11, fontWeight: 400 }}>{pending ? 'pending' : busText}</span>}
      </span>
      {route && <StatusBadge status={route.status} />}
      {route?.status === 'Realized' && !route.confirmed && <span className="muted" style={{ fontSize: 11 }}>not confirmed</span>}
    </button>
  );
}

/** The three roles, in place of the cell. Nothing is set until one is chosen, and Escape or leaving it sets nothing. */
export function RoleChoice({ message, device, role, onChoose, onCancel }: { message: Message; device: Device; role: Role; onChoose: (role: Role) => void; onCancel: (back: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current!.querySelector<HTMLElement>('[aria-pressed="true"]')!.focus({ preventScroll: true }), []);
  const onKeyDown = (e: KeyboardEvent) => {
    // These keys belong to the choice here, and not to the matrix around it.
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); onCancel(true); return; }
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...box.current!.querySelectorAll<HTMLElement>('button')];
    all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length].focus();
  };
  return (
    <div
      ref={box} className="role-choice" role="group" aria-label={`Role of ${device.id} in ${message.name}`} onKeyDown={onKeyDown} onClick={(e) => e.stopPropagation()}
      onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) onCancel(false); }}
    >
      {ROLES.map((r) => <button key={r.value} type="button" aria-pressed={r.value === role} onClick={() => onChoose(r.value)}>{r.label}</button>)}
    </div>
  );
}
