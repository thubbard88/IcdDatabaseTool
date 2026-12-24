import type { ScreenId } from './checks';
import { screenLabel } from './dispositions';
import { frameName } from './frames';
import { isWorkflow, navigate, routeNow, select, type Route, type Target } from './router';
import { busByName, deviceById, messageById, signalById } from './routing';
import type { Project } from '../model/types';

/**
 * What is selected on a screen, read from its address and nowhere else. A
 * screen with a list names the record in the target of its own address, so a
 * link, Back, a reload and a click in the list all select in the same way.
 * See docs/design/inspector.md.
 */
export interface Selected {
  kind: 'signal' | 'device' | 'bus' | 'route';
  /** Permanent ID. For a route, that of its message. */
  id: string;
  /** Which way to the record is looked at: message, realization, frame and receiver. */
  path: Target;
}

const signal = ({ signal: id, ...path }: Target): Selected | undefined => (id ? { kind: 'signal', id, path } : undefined);
const device = (p: Project, name: string | undefined): Selected | undefined => (name ? { kind: 'device', id: deviceById(p, name)?.uid ?? name, path: {} } : undefined);
const bus = (p: Project, name: string | undefined): Selected | undefined => (name ? { kind: 'bus', id: busByName(p, name)?.id ?? name, path: {} } : undefined);
/** A message at one device, or as a whole. A link names the message as the page, and a choice in the matrix as the target. */
function route(p: Project, param: string | undefined, t: Target): Selected | undefined {
  const { message, ...path } = t;
  const id = message ?? (path.publisher || path.receiver || path.realization ? param ?? p.realizations.find((r) => r.id === path.realization)?.messageId : undefined);
  return id ? { kind: 'route', id, path } : undefined;
}

/** The screens that have the properties panel, and what their address selects. */
const SELECTS: Partial<Record<ScreenId, (r: Route, p: Project) => Selected | undefined>> = {
  signals: ({ param, target = {} }) => (param === undefined ? signal(target) : undefined),
  messages: ({ param, target = {} }) => signal({ ...(param ? { message: param } : {}), ...target }),
  devices: ({ param, target = {} }, p) => (param === undefined ? device(p, target.device) : undefined),
  routing: ({ param, target = {} }, p) => route(p, param, target),
  topology: ({ param, target = {} }, p) => device(p, target.device) ?? bus(p, target.bus) ?? route(p, param, target)
    ?? (param === undefined ? undefined : deviceById(p, param) ? device(p, param) : busByName(p, param) ? bus(p, param) : undefined),
};

export const selectedOn = (r: Route, p: Project): Selected | undefined => SELECTS[r.screen]?.(r, p);
export const keyOf = (s: Pick<Selected, 'kind' | 'id'>) => `${s.kind}:${s.id}`;

export const deviceOf = (p: Project, id: string) => p.devices.find((d) => d.uid === id) ?? deviceById(p, id);
export const busOf = (p: Project, id: string) => p.buses.find((b) => b.id === id) ?? busByName(p, id);
/** What a record is called, or its ID once it is gone. */
export const nameOf = (p: Project, { kind, id }: Pick<Selected, 'kind' | 'id'>): string =>
  (kind === 'signal' ? signalById(p, id)?.name : kind === 'device' ? deviceOf(p, id)?.id : kind === 'bus' ? busOf(p, id)?.name : messageById(p, id)?.name) ?? id;

/**
 * Selects a signal from within its properties, on whatever screen they stand.
 * On Messages the page is one message, so a place in another one opens that.
 */
export function selectSignal(t: Target | undefined): void {
  const { screen, param } = routeNow();
  if (screen !== 'messages') return select(t);
  const { message, ...rest } = t ?? {};
  if (message && param && message !== param) navigate('messages', message, rest);
  else select(rest);
}

/** Screens that are a list while their address names no record, and what the list is called. */
export const LISTS: Partial<Record<ScreenId, string>> = { signals: 'Signal catalogue', devices: 'Device catalogue' };

export interface Crumb {
  label: string;
  /** The list to go up to. */
  up?: ScreenId;
}

/** What the guided workflows add, by the end of their address. One that is not known here is named by it. */
const ADDED: Record<string, string> = { lru: 'LRU' };
const workflowName = (param: string) => { const what = param.slice(4); return `New ${ADDED[what] ?? what}`; };

/** Where a place is, from the screen down to the receiver. What is gone is named by its ID and never by another record. */
export function crumbsOf(p: Project, r: Route): Crumb[] {
  const t = r.target ?? {};
  const list = LISTS[r.screen];
  const out: Crumb[] = [{ label: list ?? screenLabel(r.screen), ...(list && r.param !== undefined ? { up: r.screen } : {}) }];
  const record = (id: string) => signalById(p, id)?.name ?? messageById(p, id)?.name ?? deviceById(p, id)?.id ?? busByName(p, id)?.name;
  const orGone = (name: string | undefined, id: string) => name ?? `${id}, not in the project`;
  if (r.param !== undefined && isWorkflow(r.param)) return [...out, { label: workflowName(r.param) }];
  if (r.param !== undefined) {
    const [head, signal] = r.param.split('~');
    out.push({ label: record(head) ?? head });
    if (signal) out.push({ label: record(signal) ?? signal });
  }
  if (t.signal && t.signal !== r.param) out.push({ label: orGone(record(t.signal), t.signal) });
  const home = p.realizations.find((x) => (t.realization ? x.id === t.realization : x.frames.some((f) => f.id === t.frame)));
  if (home) {
    const message = home.messageId === r.param ? undefined : messageById(p, home.messageId)?.name;
    const frame = home.frames.find((f) => f.id === t.frame);
    out.push({ label: [[message, home.bus].filter(Boolean).join(' on '), frame && frameName(busByName(p, home.bus), frame)].filter(Boolean).join(', ') });
  } else {
    if (t.message && t.message !== r.param) out.push({ label: orGone(messageById(p, t.message)?.name, t.message) });
    if (t.realization ?? t.frame) out.push({ label: `${t.realization ?? t.frame}, not in the project` });
  }
  if (t.device) out.push({ label: `${t.message ? 'at ' : ''}${orGone(deviceById(p, t.device)?.id, t.device)}` });
  if (t.bus) out.push({ label: orGone(busByName(p, t.bus)?.name, t.bus) });
  if (t.publisher) out.push({ label: `from ${t.publisher}` });
  if (t.receiver) out.push({ label: `to ${t.receiver}` });
  return out;
}
export const placeText = (p: Project, r: Route) => crumbsOf(p, r).map((c) => c.label).join(' › ');
