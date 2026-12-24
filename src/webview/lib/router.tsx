import { useSyncExternalStore, type AnchorHTMLAttributes, type ReactNode, type Ref } from 'react';
import type { ScreenId } from './checks';

/** Hash routing: #/screen, #/screen/param or #/screen/param?frame=...&signal=.... Works in a webview and in a browser. */

/** The exact record a link points at, by stable ID. Every part is optional; a screen uses those that apply to it. */
export interface Target {
  realization?: string;
  /** Frame.id */
  frame?: string;
  /** LayoutField.tag within that frame. */
  field?: string;
  signal?: string;
  /** AnalogChannel.id */
  channel?: string;
  /** Device.id of the publisher or the receiving LRU. */
  publisher?: string;
  receiver?: string;
  /** Port.name on the device the link is about. */
  port?: string;
  /** ID of a generated requirement of the signal the link is about. */
  requirement?: string;
  /** Result to list on Health, from lib/verdict.ts. */
  verdict?: string;
  /** DeviceType.id: the definition to open for editing. */
  type?: string;
  /** Part of the screen to open or bring into view. */
  show?: Show;
  /** Finding.id the link was followed from, so the screen can offer the way back. */
  finding?: string;
}
/** `new` and `unused` on Signals, `published` and `ports` on Devices, `report` on Timing, `compare` and `new` on Baselines. */
export type Show = 'new' | 'unused' | 'published' | 'ports' | 'report' | 'compare';
const TARGET_KEYS = ['realization', 'frame', 'field', 'signal', 'channel', 'publisher', 'receiver', 'port', 'requirement', 'verdict', 'type', 'show', 'finding'] as const;

export interface Route {
  screen: ScreenId;
  /** Selected item on that screen: a message ID, device, bus or signal ID. */
  param?: string;
  target?: Target;
}

export const SCREENS: { id: ScreenId; label: string }[] = [
  { id: 'philosophy', label: 'Philosophy' },
  { id: 'signals', label: 'Signals' },
  { id: 'messages', label: 'Messages' },
  { id: 'devices', label: 'Devices' },
  { id: 'buses', label: 'Buses' },
  { id: 'discretes', label: 'Discretes' },
  { id: 'analog', label: 'Analog I/O' },
  { id: 'connectors', label: 'Connectors' },
  { id: 'topology', label: 'Topology' },
  { id: 'routing', label: 'Routing' },
  { id: 'timing', label: 'Timing' },
  { id: 'software', label: 'Software' },
  { id: 'requirements', label: 'Requirements' },
  { id: 'code', label: 'Code' },
  { id: 'health', label: 'Health' },
  { id: 'checks', label: 'Checks' },
  { id: 'changes', label: 'Changes' },
  { id: 'baselines', label: 'Baselines' },
];

/** What the navigation shows. Discretes and Analog I/O are two tabs of one page, so one entry stands for both. */
export const NAV: { id: ScreenId; label: string; also?: ScreenId[] }[] = SCREENS.flatMap((s) =>
  s.id === 'analog' ? [] : s.id === 'discretes' ? [{ id: s.id, label: 'Discretes and analog I/O', also: ['analog' as const] }] : [s],
);

/** The tab of that page last opened in this session. */
let lastIo: ScreenId = 'discretes';

/** Where the navigation entry leads: for the I/O page, the tab used last. */
export function navTarget(entry: { id: ScreenId; also?: ScreenId[] }): ScreenId {
  return entry.also?.includes(lastIo) ? lastIo : entry.id;
}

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
  return { screen: known ? known.id : screen ? 'messages' : 'philosophy', param: param ? decode(param) : undefined, ...(Object.keys(target).length ? { target } : {}) };
}

/**
 * The current route is held here, not read from the address. A VS Code webview
 * intercepts clicks on "#..." links and never changes location.hash, so links
 * switch screens through navigate(). In a browser the hash is kept in step, so
 * reload, back and pasted addresses still work.
 */
let lastHash = typeof window === 'undefined' ? '' : window.location.hash;
let current: Route = parseHash(lastHash);
const listeners = new Set<() => void>();

const inWebview = () => typeof (globalThis as { acquireVsCodeApi?: unknown }).acquireVsCodeApi === 'function';

function snapshot(): Route {
  // A hash that changed underneath us (back button, typed address) wins.
  if (window.location.hash !== lastHash) {
    lastHash = window.location.hash;
    current = parseHash(lastHash);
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

export function useRoute(): Route {
  const route = useSyncExternalStore(subscribe, snapshot);
  if (route.screen === 'discretes' || route.screen === 'analog') lastIo = route.screen;
  return route;
}

export function navigate(screen: ScreenId, param?: string, target?: Target): void {
  current = { screen, param, ...(query(target) ? { target } : {}) };
  if (!inWebview()) {
    window.location.hash = href(screen, param, target);
    lastHash = window.location.hash;
  }
  listeners.forEach((l) => l());
  window.scrollTo?.(0, 0);
}

/** A link to another screen. */
export function Go({ to, param, target, children, onClick, ...rest }: { to: ScreenId; param?: string; target?: Target; children: ReactNode; ref?: Ref<HTMLAnchorElement> } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'target'>) {
  return (
    <a
      href={href(to, param, target)}
      {...rest}
      onClick={(e) => {
        onClick?.(e);
        // Leave modified clicks to the browser (open in new tab and so on).
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(to, param, target);
      }}
    >
      {children}
    </a>
  );
}
