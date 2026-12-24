import type { Project } from '../webview/model/types';

/** Messages between the webview and the extension host. */
export type ToHost = { type: 'ready' } | { type: 'save'; project: Project };
export type ToWebview =
  /** `project` is absent when nothing is stored yet; the webview then starts from the sample. */
  | { type: 'project'; project?: Project; folder?: string }
  | { type: 'error'; message: string };
