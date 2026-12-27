import type { Project, Role } from '../../core/model/types';
import type { Target } from '../../core/places';
import { deviceById, messageById, publishersOf, roleOf } from '../../core/routing';

/** The cell being looked at. Without a device, the message as a whole. */
export interface Inspected {
  messageId: string;
  device?: string;
  /** Realization a link pointed at, to be marked. */
  realization?: string;
}

/** The cell an address points at, and what is no longer as a link says. `device` is a cell somebody chose, so it claims no role. */
export function openTarget(p: Project, param: string | undefined, target: Target | undefined): { at?: Inspected; notes: string[] } {
  if (!target || !(target.message || target.device || target.publisher || target.receiver || target.realization)) return { notes: [] };
  const notes: string[] = [];
  const realization = p.realizations.find((r) => r.id === target.realization);
  if (target.realization && !realization) notes.push(`${target.realization} no longer exists.`);
  const named = target.message ?? param;
  const m = messageById(p, named ?? realization?.messageId ?? '');
  if (!m) return { notes: [...notes, named ? `Message ${named} no longer exists. Choose another in the matrix.` : 'The message it belonged to is not known. Choose one in the matrix.'] };
  const cell = (id: string | undefined, role?: Role, verb?: string) => {
    if (!id) return undefined;
    if (!deviceById(p, id)) notes.push(`${id} is no longer an LRU in this project.`);
    else if (role && roleOf(p, m.id, id) !== role) notes.push(`${id} ${verb} ${m.name}.`);
    return deviceById(p, id)?.id;
  };
  const own = cell(target.device);
  const publisher = cell(target.publisher, 'P', 'no longer publishes');
  const receiver = cell(target.receiver, 'S', 'is no longer a receiver of');
  const pubs = publishersOf(p, m);
  const device = own ?? receiver ?? publisher ?? (target.realization && !target.device && !target.receiver && !target.publisher && pubs.length === 1 ? pubs[0] : undefined);
  return { at: { messageId: m.id, ...(device ? { device } : {}), ...(realization ? { realization: realization.id } : {}) }, notes };
}
