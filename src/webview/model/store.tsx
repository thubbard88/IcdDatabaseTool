import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { sampleProject } from './sample';
import type { Project } from './types';

/**
 * Holds the working copy in memory. Screens read `project` and change it with
 * `update`. A storage backend would replace the seed and persist updates.
 */
interface Store {
  project: Project;
  update: (change: (p: Project) => Project) => void;
}

const Ctx = createContext<Store | null>(null);

export function ProjectProvider({ children, initial }: { children: ReactNode; initial?: Project }) {
  const [project, setProject] = useState<Project>(() => initial ?? sampleProject());
  const store = useMemo<Store>(() => ({ project, update: (change) => setProject((p) => change(p)) }), [project]);
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useProject(): Store {
  const store = useContext(Ctx);
  if (!store) throw new Error('useProject must be used inside ProjectProvider');
  return store;
}
