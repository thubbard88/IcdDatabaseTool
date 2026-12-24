import { useEffect, useState, type AnchorHTMLAttributes, type ReactNode } from 'react';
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

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export function navigate(screen: ScreenId, param?: string): void {
  window.location.hash = href(screen, param);
}

/** A link to another screen. */
export function Go({ to, param, children, ...rest }: { to: ScreenId; param?: string; children: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a href={href(to, param)} {...rest}>{children}</a>;
}
