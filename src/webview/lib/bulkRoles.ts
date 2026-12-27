import type { Project, Role } from '../../core/model/types';
import { setOnPage } from './editPlaces';
import { editRecords } from '../../core/editRecords';
import { planReceivers, setRolesAt, type RoleAt } from '../../core/instances/roles';
import type { InstanceDesign } from '../../core/instances/types';
import { deviceById, roleOf } from '../../core/lookup';
import { cellKey, setRoles, type BulkChange, type RoleCellId } from '../../core/roleEdit';
import { carrierBuses } from '../../core/routing';
import { newUnavailable, whyNot } from '../../core/subscribeGuard';

/** A role as the records name its LRU, with the input that was chosen for it. */
export const roleAt = (p: Project, c: RoleCellId & { input?: string }): RoleAt =>
  ({ messageId: c.messageId, device: deviceById(p, c.device)?.uid ?? c.device, ...(c.input === undefined ? {} : { input: c.input }) });

/**
 * One role for many cells, as Apply makes it: each row says what becomes of its cell, and `project` is the result. A
 * receiver gets the input of its description as on its Receives page. `picked` are the inputs chosen here, by cell.
 */
export function planRoles(p: Project, d: InstanceDesign, cells: RoleCellId[], role: Role, picked: Readonly<Record<string, string>> = {}): BulkChange {
  const why = cells.map((c) => setOnPage(p, d, c.messageId, c.device, role));
  const at = cells.map((c) => roleAt(p, { ...c, input: picked[cellKey(c)] }));
  // Only those are tried that would become receivers, so that none of the others takes an input away.
  const tried = role !== 'S' ? [] : cells.flatMap((c, i) => (why[i] === undefined && roleOf(p, c.messageId, c.device) !== 'S' && whyNot(p, c.messageId, c.device) === undefined ? [i] : []));
  const planned = new Map(planReceivers(d, tried.map((i) => at[i])).map((x, k) => [tried[k], x]));
  for (const [i, x] of planned) why[i] = x.why;

  for (;;) {
    const change = setRoles(p, cells, role, why);
    const doing = change.rows.flatMap((r, i) => (r.why ? [] : [{ ...at[i], input: planned.get(i)?.input }]));
    const after = doing.length ? editRecords(p, (x) => setRolesAt(x, doing, role)).project : p;
    // An input can take a message at fewer ports than its LRU. What the store would not take is refused here.
    const left = newUnavailable(p, after);
    if (left.length) {
      for (const x of left) why[cells.findIndex((c) => c.messageId === x.messageId && c.device === x.device)] = x.why;
      continue;
    }
    const rows = change.rows.map((r, i) => {
      const x = planned.get(i);
      return { ...r, buses: !r.why && role ? carrierBuses(after, r.messageId, r.device) : [], input: x?.input, inputs: x?.inputs?.map(({ id, name }) => ({ id, name })) };
    });
    return { ...change, project: after, rows, pending: role ? rows.filter((r) => !r.why && !r.buses.length).length : 0 };
  }
}
