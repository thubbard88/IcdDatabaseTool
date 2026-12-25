import { useSyncExternalStore, type AnchorHTMLAttributes, type ReactNode, type Ref } from 'react';
import type { ScreenId } from './checks';
import { hasOpenEdits, leaving } from './openEdits';
import { capture, type Spot } from './returnSpot';
import { groupOf, SCREENS, type Place, type ScreenGroup } from './screens';

/** Hash routing: #/screen, #/screen/param or #/screen/param?frame=...&signal=.... Works in a webview and in a browser. */

/** The exact record a link points at, by stable ID. Every part is optional; a screen uses those that apply to it. */
export interface Target {
  /** Message.id, where the address is not about a message already. */
  message?: string;
  realization?: string;
  /** Frame.id */
  frame?: string;
  /** LayoutField.tag within that frame. */
  field?: string;
  signal?: string;
  /** MessageDefinition.id on Messages, InterfaceDefinition.id on Devices, and which revision of it. Without one, the newest. */
  definition?: string;
  interface?: string;
  revision?: string;
  /** AnalogChannel.id */
  channel?: string;
  /** The box to mend among those of a frame: `field` is one of its layout. */
  box?: string;
  /** In a description, which has no realization: Encoding.id, or the ID of one of its frames. */
  packing?: string;
  /** Device.id of the publisher or the receiving LRU. */
  publisher?: string;
  receiver?: string;
  /** The device selected on a screen that shows many, or the one that Replace LRU or Combine LRUs starts from: its permanent ID, or its name. */
  device?: string;
  /** The bus selected on such a screen, likewise. */
  bus?: string;
  /** Port.name on the device the link is about. */
  port?: string;
  /** ID of a generated requirement of the signal the link is about. */
  requirement?: string;
  /** Part of the screen to open or bring into view. */
  show?: Show;
  /** DeviceType.id: the definition to open for editing. */
  type?: string;
  /** Result to list on Health, from lib/verdict.ts. */
  verdict?: string;
  /** Finding.id the link was followed from, so the screen can offer the way back. */
  finding?: string;
  /** The tab of the Timing screen to open. */
  tab?: string;
}
/** `new` on a guided workflow, `unused` on Signals, `published`, `ports`, `types` and `interfaces` on Devices, `report` on Timing, `compare` on Baselines, `files` on Signal bindings and Code, `aside` and `lost` on Signal bindings, `simulation` on Code. */
export type Show = 'new' | 'unused' | 'published' | 'ports' | 'types' | 'interfaces' | 'report' | 'compare' | 'delete' | 'files' | 'simulation' | 'aside' | 'lost';
const TARGET_KEYS = ['message', 'realization', 'frame', 'field', 'signal', 'channel', 'box', 'packing', 'publisher', 'receiver', 'device', 'bus', 'definition', 'interface', 'revision', 'port', 'requirement', 'show', 'type', 'verdict', 'finding', 'tab'] as const;

export interface Route {
  screen: ScreenId;
  /** Selected item on that screen: a message ID, device, bus or signal ID. */
  param?: string;
  target?: Target;
}

export { SCREENS };

/** The screen or part last open in each group, which the group then leads to. */
const lastIn = new Map<string, Place>();
export const placeIn = (group: ScreenGroup): Place => lastIn.get(group.id) ?? { screen: group.screens[0].id };

const query = (t: Target | undefined) => TARGET_KEYS.flatMap((k) => (t?.[k] ? [`${k}=${encodeURIComponent(t[k])}`] : [])).join('&');

export function href(screen: ScreenId, param?: string, target?: Target): string {
  const q = query(target);
  return `#/${screen}${param ? '/' + encodeURIComponent(param) : ''}${q ? '?' + q : ''}`;
}

/** A pasted address can hold a stray %. */
function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * The parts "LRU types" and "Interfaces" of the screen devices are now the workspace Descriptions (issue 307). Their
 * addresses, of a bookmark, a finding or the last session, lead there. A page of one LRU stays where it is.
 */
function moved(route: Route): Route {
  const t = route.target;
  return route.screen === 'devices' && route.param === undefined && (t?.type || t?.interface || t?.show === 'types' || t?.show === 'interfaces')
    ? { ...route, screen: 'descriptions' } : route;
}

export function parseHash(hash: string): Route {
  const [path, search = ''] = hash.replace(/^#/, '').split('?');
  const [, screen, param] = path.split('/');
  const target: Target = {};
  for (const part of search.split('&')) {
    const [k, v = ''] = part.split('=');
    const key = TARGET_KEYS.find((x) => x === k);
    if (key && v) target[key] = decode(v) as Show;
  }
  const known = SCREENS.find((s) => s.id === screen);
  // No address yet: open on the page that says what everything means.
  return moved({ screen: known ? known.id : screen ? 'messages' : 'philosophy', param: param ? decode(param) : undefined, ...(Object.keys(target).length ? { target } : {}) });
}

/** One place in the history: an address, and how the reader left it. */
interface Entry {
  route: Route;
  /** What useView held for its screen, by key. */
  views?: Map<string, unknown>;
  spot?: Spot;
}
const MOST = 100;

/**
 * The current route is held here, not read from the address. A VS Code webview
 * intercepts clicks on "#..." links, never changes location.hash and has no
 * history of its own, so links switch screens through navigate() and Back and
 * Forward go through travel(). In a browser the hash is kept in step, so
 * reload, back and pasted addresses still work.
 *
 * Following a link adds an entry. Choosing another record on the same screen
 * changes the entry instead, so that Back leads out of a list and not through
 * every row that was looked at. See docs/design/inspector.md.
 */
let lastHash = typeof window === 'undefined' ? '' : window.location.hash;
let current: Route = parseHash(lastHash);
let entries: Entry[] = [{ route: current }];
let at = 0;
/** Set by travel() until the page is drawn and the reader is put back where they were. */
let arriving: Spot | undefined;
/** The route that Back or Forward led to, until another is opened. */
let returned: Route | undefined;
/** The route that select() made, likewise. */
let selected: Route | undefined;
/** The route that a link on screen led to, likewise. */
let followed: Route | undefined;
/** Search, grouping and the like of each screen, as last left. */
const views = new Map<string, unknown>();
/** useProject().opening that the entries and views belong to. */
let owner: object | undefined;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

const inWebview = () => typeof (globalThis as { acquireVsCodeApi?: unknown }).acquireVsCodeApi === 'function';
const addressOf = (r: Route) => href(r.screen, r.param, r.target);
const ofScreen = (screen: ScreenId) => (key: string) => key === screen || key.startsWith(`${screen}/`);

function writeHash(how: 'pushState' | 'replaceState') {
  if (inWebview()) return;
  window.history[how]({ at }, '', addressOf(current));
  lastHash = window.location.hash;
}

/** Notes how the place on screen is left. Call it while that place is still drawn. */
function leave() {
  const mine = ofScreen(current.screen);
  entries[at] = { ...entries[at], views: new Map([...views].filter(([k]) => mine(k))), spot: capture() };
}

function arrive(i: number) {
  at = i;
  current = returned = entries[i].route;
  arriving = entries[i].spot;
  const mine = ofScreen(current.screen);
  for (const k of [...views.keys()]) if (mine(k)) views.delete(k);
  entries[i].views?.forEach((v, k) => views.set(k, v));
}

function add(route: Route) {
  arriving = undefined;
  current = route;
  entries = [...entries.slice(0, at + 1), { route }].slice(-MOST);
  at = entries.length - 1;
}

function snapshot(): Route {
  // A hash that changed underneath us (back button, typed address) wins.
  if (window.location.hash !== lastHash) {
    const wanted = window.location.hash;
    const known = (window.history.state as { at?: number } | null)?.at;
    if (hasOpenEdits()) {
      writeHash('replaceState');
      lastHash = window.location.hash;
      const back = known !== undefined && entries[known] && addressOf(entries[known].route) === wanted;
      const { screen, param, target } = parseHash(wanted);
      // Not from here, as a page may be being drawn.
      queueMicrotask(() => (back ? travel(known) : navigate(screen, param, target)));
      return current;
    }
    lastHash = wanted;
    leave();
    if (known !== undefined && entries[known] && addressOf(entries[known].route) === lastHash) arrive(known);
    else add(parseHash(lastHash));
  }
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('hashchange', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('hashchange', listener);
  };
}

/** The route as it is now, for what runs later and must know it has not changed. */
export const currentRoute = (): Route => snapshot();

export function useRoute(): Route {
  const route = useSyncExternalStore(subscribe, snapshot);
  const group = groupOf(route);
  if (group) lastIn.set(group.id, { screen: route.screen });
  return route;
}

const routeOf = (screen: ScreenId, param?: string, target?: Target): Route => moved({ screen, param, ...(query(target) ? { target } : {}) });

/** Opens a page. Where that would lose what is typed in a form, it asks first. `link` says that a link on screen was followed. */
export function navigate(screen: ScreenId, param?: string, target?: Target, link = false): void {
  // First takes in a hash that was changed by hand and not drawn yet.
  snapshot();
  const next = routeOf(screen, param, target);
  // A link to the page that is open draws it afresh, but is no step to go back over.
  if ([current, entries[at].route].some((r) => addressOf(r) === addressOf(next))) {
    current = next;
    entries[at] = { ...entries[at], route: next };
    tell();
    window.scrollTo?.(0, 0);
    return;
  }
  leaving(() => {
    leave();
    add(next);
    if (link) followed = next;
    writeHash('pushState');
    tell();
    window.scrollTo?.(0, 0);
  });
}

/** Changes which record of the open screen is meant, without adding a step or moving the page. A finding that led here stays. Without `keepParam`, the address then names no other record. */
export function select(target: Target | undefined, keepParam = true): void {
  const { finding, interface: shown } = snapshot().target ?? {};
  const go = () => {
    current = selected = routeOf(current.screen, keepParam ? current.param : undefined, { ...target, ...(finding ? { finding } : {}) });
    entries[at] = { ...entries[at], route: current };
    writeHash('replaceState');
    tell();
  };
  // The only form that stands in what is selected. The others stay as they are.
  if (shown && target?.interface !== shown) leaving(go, INTERFACE_EDIT);
  else go();
}
/** The key of the form that edits the interface which `target.interface` names. */
export const INTERFACE_EDIT = 'interface';

/** The same for a screen that shows one record at a time: names the one that was chosen there, so that Back and reopening find it. */
export function showRecord(param: string): void {
  const { finding } = snapshot().target ?? {};
  const linked = followed === current;
  current = selected = routeOf(current.screen, param, finding ? { finding } : undefined);
  if (linked) followed = current;
  entries[at] = { ...entries[at], route: current };
  writeHash('replaceState');
  tell();
}

/** Goes to a place in the history by its number, which useHistory gives. */
export function travel(to: number, link = false): void {
  snapshot();
  if (to === at || !entries[to]) return;
  leaving(() => {
    leave();
    arrive(to);
    if (link) followed = current;
    writeHash('replaceState');
    tell();
    if (!arriving) window.scrollTo?.(0, 0);
  });
}

/** The way up from a record to the list it is in: back to the list as it was left, or a fresh look at it. */
export function goUp(screen: ScreenId): void {
  for (let i = at - 1; i >= 0; i--) if (entries[i].route.screen === screen && entries[i].route.param === undefined) return travel(i, true);
  navigate(screen, undefined, undefined, true);
}

const positions = () => `${at}/${entries.length}`;
/** Where Back and Forward lead. Undefined where there is nothing. */
export function useHistory(): { back?: number; forward?: number; routeAt: (i: number) => Route } {
  useSyncExternalStore(subscribe, positions);
  return { back: at > 0 ? at - 1 : undefined, forward: at < entries.length - 1 ? at + 1 : undefined, routeAt: (i) => entries[i].route };
}

/** Whether the open page was come back to. It is then shown as it was left, and not as if a link had just been followed. */
export const cameBack = () => returned === current;
/** Whether a link on screen led to what is shown, and not Back, the Command Palette, the last session or a typed address. */
export const fromLink = () => followed === current;
/** Whether a link led to what is open now. A choice on the page or beside it leaves the focus and the filters alone. */
export const byLink = () => returned !== current && selected !== current;

/** Where to put the reader back, once. Undefined unless they came by travel(). */
export function takeArrival(): Spot | undefined {
  const spot = arriving;
  arriving = undefined;
  return spot;
}

/**
 * Has the entry of the open page go by permanent IDs, as `pin` words them, so
 * that going back to it after a rename or a deletion cannot open whatever has
 * the name by then. The page itself keeps the address it was opened with.
 */
export function pinEntry(pin: (r: Route) => Route): void {
  const route = pin(entries[at].route);
  if (route !== entries[at].route) entries[at] = { ...entries[at], route };
}

/** What is kept here belongs to one opening of one data folder and goes with it. */
export function belongTo(opening: object): void {
  if (owner === opening) return;
  owner = opening;
  views.clear();
  arriving = undefined;
  entries = [{ route: current }];
  at = 0;
}

export const viewOf = <V,>(key: string): V | undefined => views.get(key) as V | undefined;
export function keepView(key: string, value: unknown): void {
  views.set(key, value);
  tell();
}
export const useKept = <V,>(key: string): V | undefined => useSyncExternalStore(subscribe, () => viewOf<V>(key));

/** Where a project was left the last time. Nothing leads back from it. */
export function beginAt(to: Route): void {
  const route = moved(to);
  arriving = undefined;
  current = route;
  entries = [{ route }];
  at = 0;
  views.clear();
  writeHash('replaceState');
  tell();
}

/** For another data folder: the screen stays, but the record an address names is one of the last project. */
export function forgetRecord(keepsParam: (r: Route) => boolean): void {
  current = { screen: current.screen, ...(current.param && keepsParam(current) ? { param: current.param } : {}) };
  entries = [{ route: current }];
  at = 0;
  views.clear();
  writeHash('replaceState');
  tell();
}

/** A link to another screen. With `up` it leads from a record to the list it is in. */
export function Go({ to, param, target, up, children, onClick, ...rest }: { to: ScreenId; param?: string; target?: Target; up?: boolean; children: ReactNode; ref?: Ref<HTMLAnchorElement> } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'target'>) {
  return (
    <a
      href={href(to, param, target)}
      {...rest}
      onClick={(e) => {
        onClick?.(e);
        // Leave modified clicks to the browser (open in new tab and so on).
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        if (up) goUp(to);
        else navigate(to, param, target, true);
      }}
    >
      {children}
    </a>
  );
}
