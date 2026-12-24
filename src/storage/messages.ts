import type { Project } from '../webview/model/types';

/** Messages between the webview and the extension host. */
export type ToHost =
  | { type: 'ready' }
  | { type: 'save'; project: Project }
  /** Write a report or CSV where the user chooses. */
  | { type: 'export'; name: string; text: string };
export type ToWebview =
  /** `project` is absent when nothing is stored yet; the webview then starts from the sample. */
  | { type: 'project'; project?: Project; folder?: string }
  /** Show this screen, from the side bar. */
  | { type: 'navigate'; screen: string; param?: string }
  | { type: 'error'; message: string };
