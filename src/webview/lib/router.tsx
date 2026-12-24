import { useSyncExternalStore, type AnchorHTMLAttributes, type ReactNode } from 'react';
import type { ScreenId } from './checks';

/** Hash routing: #/screen or #/screen/param. Works in a webview and in a browser. */

export interface Route {
  screen: ScreenId;
  /** Selected item on that screen: a message ID, device, bus or signal ID. */
  param?: string;
}

export const SCREENS: { id: ScreenId; label: string }[] = [
  { id: 'signals', label: 'Signals' },
  { id: 'messages', label: 'Messages' },
  { id: 'devices', label: 'Devices' },
  { id: 'buses', label: 'Buses' },
  { id: 'discretes', label: 'Discretes' },
  { id: 'connectors', label: 'Connectors' },
  { id: 'topology', label: 'Topology' },
  { id: 'routing', label: 'Routing' },
  { id: 'timing', label: 'Timing' },
  { id: 'software', label: 'Software' },
  { id: 'requirements', label: 'Requirements' },
  { id: 'code', label: 'Code' },
  { id: 'checks', label: 'Checks' },
  { id: 'changes', label: 'Changes' },
  { id: 'baselines', label: 'Baselines' },
];

export const href = (screen: ScreenId, param?: string) => `#/${screen}${param ? '/' + encodeURIComponent(param) : ''}`;

export function parseHash(hash: string): Route {
  const [, screen, param] = hash.replace(/^#/, '').split('/');
  const known = SCREENS.find((s) => s.id === screen);
  return { screen: known ? known.id : 'messages', param: param ? decodeURIComponent(param) : undefined };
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
  return useSyncExternalStore(subscribe, snapshot);
}

export function navigate(screen: ScreenId, param?: string): void {
  current = { screen, param };
  if (!inWebview()) {
    window.location.hash = href(screen, param);
    lastHash = window.location.hash;
  }
  listeners.forEach((l) => l());
  window.scrollTo?.(0, 0);
}

/** A link to another screen. */
export function Go({ to, param, children, onClick, ...rest }: { to: ScreenId; param?: string; children: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      href={href(to, param)}
      {...rest}
      onClick={(e) => {
        onClick?.(e);
        // Leave modified clicks to the browser (open in new tab and so on).
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(to, param);
      }}
    >
      {children}
    </a>
  );
}
