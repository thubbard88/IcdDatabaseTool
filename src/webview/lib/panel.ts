import { useSyncExternalStore } from 'react';

/** How the properties panel is set up. It is the reader's own habit, so it is kept across screens, projects and restarts. */

export interface PanelState {
  width: number;
  collapsed: boolean;
  /** Grows each time the keyboard should move into the panel. */
  entered: number;
}

export const MIN_WIDTH = 280;
export const MAX_WIDTH = 760;
/** Below this width of the editor the panel lies over the page. */
export const NARROW = 900;
/** Leaves the page at least half of the window. */
export const widest = () => Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(window.innerWidth / 2)));
export const clampWidth = (w: number) => Math.round(Math.max(MIN_WIDTH, Math.min(widest(), w)));

const KEY = 'icdWorkbench.panel';
function read(): PanelState {
  const start = { width: 380, collapsed: false, entered: 0 };
  try {
    const was = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PanelState>;
    return { ...start, ...(Number.isFinite(was.width) ? { width: was.width! } : {}), collapsed: was.collapsed === true };
  } catch {
    return start;
  }
}

let state: PanelState | undefined;
const listeners = new Set<() => void>();
const now = () => (state ??= read());

export function setPanel(patch: Partial<Omit<PanelState, 'entered'>>): void {
  state = { ...now(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify({ width: state.width, collapsed: state.collapsed }));
  } catch {
    // Kept until the workbench closes, then.
  }
  listeners.forEach((l) => l());
}
export function enterPanel(): void {
  state = { ...now(), entered: now().entered + 1 };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  window.addEventListener('resize', l);
  return () => { listeners.delete(l); window.removeEventListener('resize', l); };
}
export const usePanel = () => useSyncExternalStore(subscribe, now);
export const useNarrow = () => useSyncExternalStore(subscribe, () => window.innerWidth < NARROW);
/** Where the panel would leave a wide matrix no room. Not known where nothing is laid out. */
const TIGHT = 1300;
export const useTight = () => useSyncExternalStore(subscribe, () => { const wide = document.documentElement.clientWidth; return wide > 0 && wide < TIGHT; });
export const useWidest = () => useSyncExternalStore(subscribe, widest);
