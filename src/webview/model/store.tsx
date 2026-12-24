import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ScreenId } from '../lib/checks';
import { href, navigate, parseHash } from '../lib/router';
import { host, onHostMessage } from './host';
import { sampleProject } from './sample';
import type { Project } from './types';

/**
 * Holds the working copy. Screens read `project` and change it with `update`.
 * Inside the extension the project is loaded from, and saved back to, the
 * host's repository. In a browser or a test it is the sample, in memory only.
 */
/** Where the project on screen came from. */
export interface Source {
  /** Data folder the extension reads and writes; absent in a browser or with no folder chosen. */
  folder?: string;
  /** False while the built-in sample is shown and nothing has been written to the folder yet. */
  stored: boolean;
}

interface Store {
  project: Project;
  source: Source;
  update: (change: (p: Project) => Project) => void;
}

const Ctx = createContext<Store | null>(null);
const SAVE_DELAY_MS = 400;

export function ProjectProvider({ children, initial }: { children: ReactNode; initial?: Project }) {
  const link = initial ? undefined : host();
  const [project, setProject] = useState<Project | undefined>(() => initial ?? (link ? undefined : sampleProject()));
  const [error, setError] = useState<string>();
  const [source, setSource] = useState<Source>({ stored: false });
  /** The project as the host last had it, so loading does not trigger a save. */
  const stored = useRef<Project | undefined>(undefined);

  useEffect(() => {
    if (!link) return;
    const stop = onHostMessage((m) => {
      if (m.type === 'error') setError(m.message);
      if (m.type === 'navigate') navigate(parseHash(href(m.screen as ScreenId, m.param)).screen, m.param);
      if (m.type === 'project') {
        setError(undefined);
        // Nothing stored yet: start from the sample and save it on the first edit.
        const loaded = m.project ?? sampleProject();
        stored.current = loaded;
        setProject(loaded);
        setSource({ folder: m.folder, stored: m.project !== undefined });
      }
    });
    link.postMessage({ type: 'ready' });
    return stop;
  }, [link]);

  useEffect(() => {
    if (!link || !project || project === stored.current) return;
    const timer = setTimeout(() => {
      stored.current = project;
      link.postMessage({ type: 'save', project });
      setSource((src) => (src.folder ? { ...src, stored: true } : src));
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [link, project]);

  const store = useMemo<Store | null>(
    () => (project ? { project, source, update: (change) => setProject((p) => (p ? change(p) : p)) } : null),
    [project, source],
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
