import type { Project } from '../webview/model/types';

/** Messages between the webview and the extension host. */
export type ToHost =
  | { type: 'ready' }
  | { type: 'save'; project: Project }
  /** The working copy while it has unsaved edits, or nothing once it is clean. Lets the host warn if the panel is closed. */
  | { type: 'draft'; project?: Project }
  /** Write a report or CSV where the user chooses. */
  | { type: 'export'; name: string; text: string };
export type ToWebview =
  /** `project` is absent when nothing is stored yet; the webview then starts from the sample. */
  | { type: 'project'; project?: Project; folder?: string }
  /** Put back unsaved edits from a panel that was closed. */
  | { type: 'restore'; project: Project }
  /** Show this screen, from the side bar. */
  | { type: 'navigate'; screen: string; param?: string }
  | { type: 'error'; message: string };
