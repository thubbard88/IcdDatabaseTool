import { useEffect, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import { STATUS_WORD, type RouteEvaluation } from '../../../core/interfaces';
import { ROLES } from '../../../core/roleEdit';
import { list } from '../../../core/routing';
import type { Device, Message, Role } from '../../../core/model/types';
import { StatusBadge } from '../interfaces/RouteChanges';

const WORD: Record<Role, string> = { '': 'no role', P: 'sends', S: 'receives' };
const LABEL: Record<Role, string> = { '': '–', P: 'S', S: 'R' };

/** Whether hardware and wiring deliver a subscription, as the compact cells show it. In words in the legend. */
export const MARKS: { mark: string; tone: string; says: string; of: (r: RouteEvaluation) => boolean }[] = [
  { mark: '✓', tone: 'ok', says: 'delivered', of: (r) => r.status === 'Realized' && r.confirmed },
  { mark: '~', tone: 'ok', says: 'delivered, capabilities not confirmed', of: (r) => r.status === 'Realized' },
  { mark: '○', tone: 'warn', says: 'still to be wired', of: (r) => r.status === 'Unrealized' },
  { mark: '✕', tone: 'error', says: 'cannot be delivered', of: (r) => r.status === 'Incompatible' },
  { mark: '?', tone: 'muted', says: 'cannot be told', of: () => true },
];
const Mark = ({ route }: { route: RouteEvaluation }) => { const x = MARKS.find((m) => m.of(route))!; return <span className={x.tone}>{x.mark}</span>; };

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
export function RoleCell({ message: m, device: d, role, buses, route, tabIndex, compact, detailed, name = m.name, sources = 1 }: {
  message: Message;
  device: Device;
  role: Role;
  buses: string[];
  route?: RouteEvaluation;
  tabIndex?: number;
  /** Every row has the same height, so long lists of buses are cut off. */
  compact?: boolean;
  /** With the buses and the status in words. Without, a letter and a mark, and the rest in the tooltip. */
  detailed: boolean;
  /** What the message is called where others share its name. */
  name?: string;
  /** From how many LRUs the device reads this message. */
  sources?: number;
}) {
  const pending = role !== '' && buses.length === 0;
  const busText = list(buses);
  const status = route && `${STATUS_WORD[route.status]}${route.status === 'Realized' && !route.confirmed ? ', capabilities not confirmed' : ''}`;
  const says = `${d.id} ${WORD[role]} ${name}${pending ? ', pending: no wiring carries it' : role ? ` on ${busText}` : ''}${status ? `. ${status}` : ''}${sources > 1 ? `. One of its ${sources} sources` : ''}`;
  if (!detailed) {
    return (
      <button type="button" className={`role-cell role-mark${role ? ` ${role === 'P' ? 'pub' : 'sub'}${pending ? ' pending' : ''}` : ''}`} tabIndex={tabIndex} title={role ? says : undefined} aria-label={says}>
        <span>{role === 'S' ? 'R' : role === 'P' ? 'S' : '–'}{route && <> <Mark route={route} /></>}</span>
      </button>
    );
  }
  return (
    <button type="button" className="role-cell" tabIndex={tabIndex} title={compact && buses.length > 1 ? busText : undefined} aria-label={says}>
      <span className="mono" style={roleStyle(role, pending, compact)}>
        <span>{LABEL[role]}{sources > 1 && <span style={{ fontSize: 11, fontWeight: 400 }}> · 1 of {sources}</span>}</span>
        {role && <span className="role-buses" style={{ fontSize: 11, fontWeight: 400 }}>{pending ? 'pending' : busText}</span>}
      </span>
      {route && <StatusBadge status={route.status} />}
      {route?.status === 'Realized' && !route.confirmed && <span className="muted" style={{ fontSize: 11 }}>not confirmed</span>}
    </button>
  );
}

/** The three roles, in place of the cell. Nothing is set until one is chosen, and Escape or leaving it sets nothing. */
export function RoleChoice({ message, name = message.name, device, role, onChoose, onCancel }: { message: Message; name?: string; device: Device; role: Role; onChoose: (role: Role) => void; onCancel: (back: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current!.querySelector<HTMLElement>('[aria-pressed="true"]')!.focus({ preventScroll: true });
    // The cell can have been pressed where only its upper part is in view.
    // In a compact cell the roles lie beside each other over the cells to the right, or to the left at the right edge.
    const cell = box.current!.closest('td');
    const edge = cell?.closest('.matrix-box')?.getBoundingClientRect();
    if (edge && box.current!.getBoundingClientRect().right > edge.right) box.current!.classList.add('leftward');
    cell?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, []);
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
      ref={box} className="role-choice" role="group" aria-label={`Role of ${device.id} in ${name}`} onKeyDown={onKeyDown} onClick={(e) => e.stopPropagation()}
      onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) onCancel(false); }}
    >
      {ROLES.map((r) => <button key={r.value} type="button" aria-pressed={r.value === role} onClick={() => onChoose(r.value)}>{r.label}</button>)}
    </div>
  );
}

/** What a device has to do with all instances of a definition, for their heading. */
export function FamilyCell({ publishes, reads, undelivered }: { publishes: number; reads: number; undelivered: number }) {
  if (!publishes && !reads) return <span className="muted" aria-label="no role">–</span>;
  return (
    <>
      {publishes > 0 && <div>Sends{publishes > 1 ? ` ${publishes}` : ''}</div>}
      {reads > 0 && <div>Reads {reads}</div>}
      {undelivered > 0 && <div className="error">{undelivered} not delivered</div>}
    </>
  );
}
