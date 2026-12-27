import { isShared } from './sharedChange';
import type { InstanceDesign, RevisionHead, Subscription } from './types';

/**
 * What the owner decided on 2026-12-24, each in one place. See section 10 of docs/design/redundancy.md. The fourth, how
 * new IDs are numbered, is not here: whoever calls an edit passes in what gives them.
 */

/** 1. One input takes one source, so an input that has one is taken. It is in values.ts, as a merge needs it without the edits that are loaded here. */
export { inputIsTaken } from './values';

/** 2. A baseline can be released with working revisions in it. It holds an exact copy, so this only warns. */
export const WORKING_IN_BASELINE = 'Warning' as const;
export function workingRevisionsInUse(d: InstanceDesign): { level: typeof WORKING_IN_BASELINE; revisions: string[] } {
  const used = new Set([
    ...d.messages.map((m) => m.definition),
    ...d.devices.flatMap((x) => (x.interfaceRevision === undefined ? [] : [x.interfaceRevision])),
  ]);
  // Every message of an older project has a working definition of its own, and that says nothing.
  const all: RevisionHead[] = [...d.definitions.filter((x) => isShared(d, x)).flatMap((x) => x.revisions), ...d.interfaces.flatMap((x) => x.revisions)];
  const revisions = all.filter((r) => r.state === 'working' && used.has(r.id)).map((r) => r.id);
  return { level: WORKING_IN_BASELINE, revisions };
}

/**
 * 3. Stale and lost are judged for each source by itself. Gives the subscriptions of a receiver that carry a signal, in
 * the groups that are judged together.
 */
export function judgedTogether(d: InstanceDesign, device: string, signalId: string): Subscription[][] {
  const holds = new Set(d.definitions.flatMap((x) => x.revisions).filter((r) => r.signalIds.includes(signalId)).map((r) => r.id));
  const messages = new Set(d.messages.filter((m) => holds.has(m.definition)).map((m) => m.id));
  return d.subscriptions.filter((s) => s.device === device && messages.has(s.messageId)).map((s) => [s]);
}
