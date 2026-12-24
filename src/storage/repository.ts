import type { Project } from '../webview/model/types';

/**
 * Where a project is kept. The extension talks to storage only through this
 * interface, so swapping JSON files for a SQL database means writing one new
 * class and changing the line in extension.ts that constructs it.
 */
export interface ProjectRepository {
  /** The stored project, or undefined when nothing has been saved yet. */
  load(): Promise<Project | undefined>;
  save(project: Project): Promise<void>;
  /** Calls back when the stored project changes from outside, e.g. a script or a git checkout. */
  watch?(onChange: (project: Project) => void): { dispose(): void };
}
