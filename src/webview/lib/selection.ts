import { FILES } from './files';
import { PROTECTION } from '../../core/governed';
import { allTargets } from '../../core/bindings/data';
import type { ScreenId, Target } from '../../core/places';
import { screenLabel } from '../../core/places';
import { frameName } from '../../core/frames';
import { blockChain, blockItem } from '../../core/targets';
import { itemName } from '../components/blocks/words';
import { guideAt } from './guided';
import { navigate, currentRoute, select, type Route } from './router';
import { busOf, deviceOf } from '../../core/lookup';
import { NO_SCOPE } from '../../core/overview';
import { busByName, deviceById, messageById, signalById } from '../../core/routing';
import { recordsOf, revisionIn, type Revised } from '../../core/sharedRecords';
import { calledWithSource } from '../../core/sources';
import type { Project } from '../../core/model/types';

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

/** A guided workflow is a page of its own: what its address names is what it starts from. */
export const selectedOn = (r: Route, p: Project): Selected | undefined => (guideAt(r) ? undefined : SELECTS[r.screen]?.(r, p));
const messageName = (p: Project, id: string) => { const m = messageById(p, id); return m && calledWithSource(p, m); };
export const keyOf = (s: Pick<Selected, 'kind' | 'id'>) => `${s.kind}:${s.id}`;

/** What a record is called, or its ID once it is gone. */
export const nameOf = (p: Project, { kind, id }: Pick<Selected, 'kind' | 'id'>): string =>
  (kind === 'signal' ? signalById(p, id)?.name : kind === 'device' ? deviceOf(p, id)?.id : kind === 'bus' ? busOf(p, id)?.name : messageName(p, id)) ?? id;

/**
 * Selects a signal from within its properties, on whatever screen they stand.
 * On Messages the page is one message, so a place in another one opens that.
 */
export function selectSignal(t: Target | undefined): void {
  const { screen, param } = currentRoute();
  if (screen !== 'messages') return select(t);
  const { message, ...rest } = t ?? {};
  if (message && param && message !== param) navigate('messages', message, rest);
  // Opened from the menu, the page shows the first message, which the address then has to name.
  else select(param || !t ? rest : t);
}

/** Screens that are a list while their address names no record, and what the list is called. */
export const LISTS: Partial<Record<ScreenId, string>> = { signals: 'Signal catalogue', devices: 'Installed LRUs', endpoints: 'Endpoints' };

export interface Crumb {
  label: string;
  /** The list to go up to. */
  up?: ScreenId;
}

/** Where a place is, from the screen down to the receiver. What is gone is named by its ID and never by another record. */
export function crumbsOf(p: Project, r: Route): Crumb[] {
  const t = r.target ?? {};
  const list = LISTS[r.screen];
  const out: Crumb[] = [{ label: list ?? screenLabel(r.screen), ...(list && r.param !== undefined ? { up: r.screen } : {}) }];
  const record = (id: string) => signalById(p, id)?.name ?? messageName(p, id) ?? deviceById(p, id)?.id ?? busByName(p, id)?.name;
  const orGone = (name: string | undefined, id: string) => name ?? `${id}, not in the project`;
  const guide = guideAt(r);
  if (guide) out.push({ label: guide.rules.doing });
  else if (r.screen === 'endpoints' && r.param !== undefined) out.push({ label: allTargets(p).find((x) => x.id === r.param)?.name ?? orGone(undefined, r.param) });
  else if (r.param === FILES) out.push({ label: 'Import and export' });
  else if (r.param === PROTECTION) out.push({ label: 'Protection' });
  else if (r.param !== undefined) {
    const [head, signal] = r.param.split('~');
    out.push({ label: record(head) ?? head });
    if (signal) out.push({ label: record(signal) ?? signal });
  }
  if (r.screen === 'blocks') {
    for (const b of blockChain(p, t.block)) out.push({ label: b.name });
    const found = t.item === undefined ? undefined : blockItem(p, t.item, t.block);
    if (t.block && !blockChain(p, t.block).length) out.push({ label: `${t.block}, not in the project` });
    if (t.item) out.push({ label: found ? itemName(p, found) : `${t.item}, not in the project` });
  }
  if (t.subsystem) out.push({ label: orGone(p.subsystems.find((x) => x.id === t.subsystem)?.name ?? (t.subsystem === NO_SCOPE ? 'No subsystem' : undefined), t.subsystem) });
  if (t.near) out.push({ label: `${orGone(deviceById(p, t.near)?.id, t.near)} and its neighbours` });
  if (t.signal && t.signal !== r.param) out.push({ label: orGone(record(t.signal), t.signal) });
  const home = p.realizations.find((x) => (t.realization ? x.id === t.realization : x.frames.some((f) => f.id === t.frame)));
  if (home) {
    const message = home.messageId === r.param ? undefined : messageName(p, home.messageId);
    const frame = home.frames.find((f) => f.id === t.frame);
    out.push({ label: [[message, home.bus].filter(Boolean).join(' on '), frame && frameName(busByName(p, home.bus), frame)].filter(Boolean).join(', ') });
  } else {
    if (t.message && t.message !== r.param) out.push({ label: orGone(messageName(p, t.message), t.message) });
    if (t.realization ?? t.frame) out.push({ label: `${t.realization ?? t.frame}, not in the project` });
  }
  for (const [id, all] of [[t.definition, recordsOf(p)?.definitions], [t.interface, recordsOf(p)?.interfaces]] as [string | undefined, Revised[] | undefined][]) {
    const x = id && all?.find((y) => y.id === id);
    const r = x && revisionIn(x, t.revision);
    if (id) out.push({ label: orGone(r && `${r.name} ${r.label}`, id) });
  }
  if (t.device && t.device !== t.near) out.push({ label: `${t.message ? 'at ' : ''}${orGone(deviceById(p, t.device)?.id, t.device)}` });
  if (t.bus) out.push({ label: orGone(busByName(p, t.bus)?.name, t.bus) });
  // The LRU whose page this is, is named already.
  if (t.publisher && t.publisher !== r.param) out.push({ label: `from ${t.publisher}` });
  if (t.receiver && t.receiver !== r.param) out.push({ label: `to ${t.receiver}` });
  return out;
}
export const placeText = (p: Project, r: Route) => crumbsOf(p, r).map((c) => c.label).join(' › ');
