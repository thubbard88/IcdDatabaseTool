import type { ToWebview } from '../storage/messages';
import type { Kind } from './explorerFindings';
import type { Node } from './sidebarTree';

/** What the context menu of the side bar asks the workbench to open. The forms and previews are the workbench's own. */
export type Action = 'add' | 'edit' | 'delete';

export interface Asked {
  action: Action;
  kind: Kind;
  /** What it is about: a device's name, a bus's name, a message or signal ID. Absent for Add. */
  param?: string;
}

/**
 * Where the workbench has such a form: Add for a device, bus, message and signal; Edit for a message and a signal; Delete for a
 * device, message and signal, each with its preview. No form duplicates a record, so Duplicate is not offered.
 */
export function actionFor(action: Action, node: Node): Asked | undefined {
  const kind = action === 'add' ? node.adds ?? node.ref?.kind : node.ref?.kind;
  if (!kind) return undefined;
  if (action === 'edit' && kind !== 'message' && kind !== 'signal') return undefined;
  // A bus is deleted at once, with no question to look at first, so the menu does not offer it.
  if (action === 'delete' && kind === 'bus') return undefined;
  if (action === 'add') return { action, kind };
  // A device and a bus are named on their screens, a message and a signal by ID.
  const param = kind === 'message' || kind === 'signal' ? node.ref?.id : node.open?.param;
  return param === undefined ? undefined : { action, kind, param };
}

export const actionMessage = (a: Asked): Extract<ToWebview, { type: 'action' }> => ({ type: 'action', ...a });
