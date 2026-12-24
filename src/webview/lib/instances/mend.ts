import { newIdFor } from './present';
import { moveFrames } from './settle';
import type { InstanceDesign } from './types';

/**
 * A design put together from two people's work can have a frame in a definition that one of its transmissions does not
 * list, or the other way round. Each lists what its encoding has, as after an edit of the definition. The same design
 * when there is nothing to mend.
 */
export function mended(d: InstanceDesign): InstanceDesign {
  const revisions = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)));
  const messages = new Map(d.messages.map((m) => [m.id, m]).reverse() as [string, (typeof d.messages)[number]][]);
  const taken = new Set(d.realizations.flatMap((r) => r.frames.map((f) => f.id)));
  const newId = newIdFor(() => { throw new Error('Only frames are numbered here.'); }, taken);
  let changed = false;
  const realizations = d.realizations.map((r) => {
    const revision = revisions.get(messages.get(r.messageId)?.definition ?? '');
    const encoding = revision?.encodings.find((e) => e.id === r.encodingId);
    if (!revision || !encoding) return r;
    if (encoding.frames.length === r.frames.length && encoding.frames.every((f, i) => f.id === r.frames[i].of)) return r;
    changed = true;
    const next = { ...r };
    moveFrames(d, next, revision, newId, []);
    return next;
  });
  return changed ? { ...d, realizations } : d;
}
