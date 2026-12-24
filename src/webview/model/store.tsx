import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ScreenId } from '../lib/checks';
import { href, navigate, parseHash } from '../lib/router';
import { host, onHostMessage } from './host';
import { sampleProject } from './sample';
import type { Project } from './types';

/**
 * Holds the project. Screens read `project` and change it with `update`.
 *
 * Every edit, on every screen, goes into a working copy. Nothing is stored
 * until `save`; `undo` steps back one edit and `cancel` returns to what was
 * last saved. Inside the extension, saving writes through the host's
 * repository. In a browser or a test the project is the sample, in memory.
 */

/** Where the project on screen came from. */
export interface Source {
  /** Data folder the extension reads and writes; absent in a browser or with no folder chosen. */
  folder?: string;
  /** False while the built-in sample is shown and nothing has been written to the folder yet. */
  stored: boolean;
}

interface Store {
  /** The working copy: the saved project plus any unsaved edits. */
  project: Project;
  /** The project as last saved or loaded. */
  saved: Project;
  source: Source;
  update: (change: (p: Project) => Project) => void;
  /** True when the working copy differs from what is saved. */
  dirty: boolean;
  /** Number of edits that Undo can step back through. */
  edits: number;
  undo: () => void;
  save: () => void;
  cancel: () => void;
  /** Set when the stored files changed while there were unsaved edits. */
  notice?: string;
}

const Ctx = createContext<Store | null>(null);
const UNDO_LIMIT = 200;
const DRAFT_DELAY_MS = 250;

interface State {
  saved: Project;
  working: Project;
  past: Project[];
}

/** The text box being typed in, so a run of keystrokes in one box is a single undo step. */
function typingIn(): Element | null {
  const el = typeof document === 'undefined' ? null : document.activeElement;
  if (!el) return null;
  const text = el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'file', 'button', 'range'].includes((el as HTMLInputElement).type));
  return text ? el : null;
}

export function ProjectProvider({ children, initial }: { children: ReactNode; initial?: Project }) {
  const link = initial ? undefined : host();
  const [state, setState] = useState<State | undefined>(() => {
    const start = initial ?? (link ? undefined : sampleProject());
    return start ? { saved: start, working: start, past: [] } : undefined;
  });
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [source, setSource] = useState<Source>({ stored: false });
  const lastTyped = useRef<Element | null>(null);

  useEffect(() => {
    if (!link) return;
    const stop = onHostMessage((m) => {
      if (m.type === 'error') setError(m.message);
      if (m.type === 'navigate') navigate(parseHash(href(m.screen as ScreenId, m.param)).screen, m.param);
      if (m.type === 'restore') setState((st) => (st ? { saved: st.saved, working: m.project, past: [st.saved] } : st));
      if (m.type === 'project') {
        setError(undefined);
        // Nothing stored yet: start from the sample; it is written on the first save.
        const loaded = m.project ?? sampleProject();
        setSource({ folder: m.folder, stored: m.project !== undefined });
        setState((s) => {
          if (s && s.working !== s.saved) {
            // Keep the unsaved edits; Cancel now returns to what is on disk.
            setNotice('The stored files changed while you have unsaved edits. Save overwrites them; Cancel loads them.');
            return { ...s, saved: loaded };
          }
          return { saved: loaded, working: loaded, past: [] };
        });
      }
    });
    link.postMessage({ type: 'ready' });
    return stop;
  }, [link]);

  // Tell the host about unsaved edits, so it can warn if the panel is closed.
  const working = state?.working;
  const dirtyNow = !!state && state.working !== state.saved;
  useEffect(() => {
    if (!link) return;
    const timer = setTimeout(() => link.postMessage(dirtyNow ? { type: 'draft', project: working } : { type: 'draft' }), DRAFT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [link, working, dirtyNow]);

  // In a browser, ask before the tab is closed or reloaded.
  useEffect(() => {
    if (!dirtyNow) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirtyNow]);

  const update = useCallback((change: (p: Project) => Project) => {
    const typed = typingIn();
    const sameBox = typed !== null && typed === lastTyped.current;
    lastTyped.current = typed;
    setState((s) => {
      if (!s) return s;
      const working = change(s.working);
      if (working === s.working) return s;
      // Typing on in the same box extends the current undo step rather than adding one per keystroke.
      const past = sameBox && s.past.length > 0 ? s.past : [...s.past, s.working].slice(-UNDO_LIMIT);
      return { ...s, working, past };
    });
  }, []);

  const undo = useCallback(() => {
    lastTyped.current = null;
    setState((s) => (s && s.past.length ? { ...s, working: s.past[s.past.length - 1], past: s.past.slice(0, -1) } : s));
  }, []);

  const cancel = useCallback(() => {
    lastTyped.current = null;
    setNotice(undefined);
    setState((s) => (s ? { saved: s.saved, working: s.saved, past: [] } : s));
  }, []);

  const save = useCallback(() => {
    lastTyped.current = null;
    setNotice(undefined);
    setState((s) => {
      if (!s || s.working === s.saved) return s;
      link?.postMessage({ type: 'save', project: s.working });
      return { saved: s.working, working: s.working, past: [] };
    });
    setSource((src) => (src.folder ? { ...src, stored: true } : src));
  }, [link]);

  const store = useMemo<Store | null>(
    () => (state ? {
      project: state.working, saved: state.saved, source, update, undo, save, cancel, notice,
      dirty: state.working !== state.saved, edits: state.past.length,
    } : null),
    [state, source, update, undo, save, cancel, notice],
  );

  if (!store) {
    return (
      <main className="page">
        <p className={error ? 'callout error' : 'muted'} role="status">
          {error ? `The project could not be loaded. ${error}` : 'Loading project…'}
        </p>
      </main>
    );
  }
  return (
    <Ctx.Provider value={store}>
      {error && (
        <p className="callout error" role="alert" style={{ margin: '12px 28px 0' }}>
          {error}
        </p>
      )}
      {children}
    </Ctx.Provider>
  );
}

export function useProject(): Store {
  const store = useContext(Ctx);
  if (!store) throw new Error('useProject must be used inside ProjectProvider');
  return store;
}
