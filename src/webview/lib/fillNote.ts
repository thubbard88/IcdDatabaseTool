import type { Project } from '../../core/model/types';
import { proposeAssignment } from '../../core/autoAssign';
import { frameWord } from '../../core/frames';
import { busByName, list, messageById } from '../../core/routing';

/**
 * What can become of an empty frame on this bus. Only auto-assign can
 * fill one, and it picks the buses itself, so on a bus it would not pick the
 * frame stays empty. Better said before it is made than after.
 */
export function fillNote(p: Project, messageId: string, bus: string): { text: string; fills: boolean } {
  const { realizations, empty } = proposeAssignment(p, messageId, { replace: true });
  const start = 'This makes one frame with no layout. Only auto-assign can give it one, ';
  if (realizations.some((r) => r.realization.bus === bus)) {
    const others = realizations.flatMap((r) => (r.realization.bus === bus ? [] : r.replaces.map((id) => `${id} on ${r.realization.bus}`)));
    return { fills: true, text: `${start}with “Replace the frames already on these buses” ticked.${others.length ? ` That also redoes ${list(others)}.` : ''}` };
  }
  if (empty) return { fills: false, text: `${start}and it cannot now. ${empty}` };
  const picks = list(realizations.map((r) => r.realization.bus));
  return { fills: false, text: `${start}and it would not use ${bus} for ${messageById(p, messageId)?.name ?? messageId}: it picks ${picks}. The ${frameWord(busByName(p, bus))} on ${bus} would stay empty.` };
}
