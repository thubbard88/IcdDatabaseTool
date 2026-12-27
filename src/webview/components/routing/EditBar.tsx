import { BindingEffect } from '../bindings/BindingEffect';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cellKey, consequences, roleLabel, ROLES, type BulkChange, type BulkRow, type RoleCellId } from '../../../core/roleEdit';
import { list, messageById, plural } from '../../../core/routing';
import type { Project, Role } from '../../../core/model/types';
import { ChipGroup } from '../ui';
import { Editing } from '../readOnly/Editing';

/** Stays at the lower edge of the window while the matrix is in view. */
export function Bar({ label, onEscape, children }: { label: string; onEscape: () => void; children: ReactNode }) {
  const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onEscape(); } };
  return <div className="edit-bar" role="group" aria-label={label} onKeyDown={onKeyDown}>{children}</div>;
}

/** What a role takes away or breaks, asked before it is set. */
export function ConfirmRole({ project, cell, role, name = messageById(project, cell.messageId)?.name, onApply, onCancel }: { project: Project; name?: string; cell: RoleCellId; role: Role; onApply: () => void; onCancel: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current!.focus({ preventScroll: true }), []);
  const lines = consequences(project, cell, role);
  return (
    <Bar label="Confirm the role" onEscape={onCancel}>
      <h3 ref={heading} tabIndex={-1} aria-describedby="role-consequences">{role ? `Set ${cell.device} to ${roleLabel(role)}` : `Remove the role of ${cell.device}`} in {name}?</h3>
      <ul id="role-consequences">{lines.map((x) => <li key={x}>{x}</li>)}</ul>
      <div className="row">
        <Editing><button type="button" className="btn primary" onClick={onApply}>{role ? `Set to ${roleLabel(role)}` : 'Remove the role'}</button></Editing>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </Bar>
  );
}

const rank = (r: BulkRow) => (!r.why ? 0 : r.same ? 2 : 1);
const NOW: Record<Role, string> = { '': 'None', P: 'Publish', S: 'Receive' };

/** Sets one role on all selected cells, after showing each of them and what becomes of it. */
export function BulkRoles({ project, cells, hidden, withHidden, onWithHidden, plan, nameOf = (r) => r.name, onApply, onCancel }: {
  project: Project;
  /** Selected and in the matrix as it is filtered. */
  cells: RoleCellId[];
  /** Selected, but hidden by a filter. */
  hidden: RoleCellId[];
  withHidden: boolean;
  onWithHidden: (on: boolean) => void;
  /** What one Apply would do with each cell, and with the inputs chosen here. */
  plan: (cells: RoleCellId[], role: Role, inputs: Record<string, string>) => BulkChange;
  /** What to call a message that shares its name. */
  nameOf?: (r: BulkRow) => string;
  onApply: (change: BulkChange, role: Role) => void;
  onCancel: () => void;
}) {
  const [chosen, setRole] = useState<Role>();
  const [inputs, setInputs] = useState<Record<string, string>>({});
  // A message has one publisher, so two cells of one message cannot both be it.
  const picked = [...cells, ...(withHidden ? hidden : [])];
  const roles = new Set(picked.map((c) => c.messageId)).size < picked.length ? ROLES.filter((r) => r.value !== 'P') : ROLES;
  const role = roles.some((r) => r.value === chosen) ? chosen : undefined;
  const change = useMemo(() => {
    const all = withHidden ? [...cells, ...hidden] : cells;
    return role === undefined ? undefined : plan(all, role, inputs);
  }, [cells, hidden, withHidden, role, plan, inputs]);
  const shown = cells.length;
  const behind = useMemo(() => new Set(hidden.map(cellKey)), [hidden]);
  // What changes comes first, then what is refused.
  const rows = useMemo(() => [...(change?.rows ?? [])].sort((a, b) => rank(a) - rank(b)), [change]);
  return (
    <Bar label="Change several roles" onEscape={onCancel}>
      <div className="row" style={{ gap: '8px 16px' }}>
        <h3 aria-live="polite">{plural(shown + hidden.length, 'cell')} selected</h3>
        {/* Nothing is pressed until a role is chosen. */}
        <ChipGroup<Role | 'x'> label="Set them all to" options={roles} value={role ?? 'x'} onChange={(r) => setRole(r as Role)} />
        <button type="button" className="btn" onClick={onCancel}>Clear the selection</button>
      </div>
      {hidden.length > 0 && (
        <label className="row warn" style={{ fontSize: 13 }}>
          <input type="checkbox" checked={withHidden} onChange={(e) => onWithHidden(e.target.checked)} />
          The filters hide {hidden.length} of them. {withHidden ? 'They are included and marked below.' : 'They are left out. Include them.'}
        </label>
      )}
      {change && role !== undefined && (
        <>
          <p aria-live="polite">
            {[`${plural(change.changed, 'cell')} ${change.changed === 1 ? 'changes' : 'change'}${change.pending ? `, ${change.pending} of them pending until wiring carries the message` : ''}`, `${change.same} already ${change.same === 1 ? 'has' : 'have'} this role`, `${change.refused} refused`].join(' · ')}
          </p>
          <div className="edit-bar-list" role="region" aria-label="Cells and what happens to them" tabIndex={0}>
            <table className="t">
              <thead><tr><th scope="col">Message</th><th scope="col">LRU</th><th scope="col">Now</th><th scope="col">What happens</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={cellKey(r)}>
                    <th scope="row">{nameOf(r)}{behind.has(cellKey(r)) && <span className="warn"> (hidden)</span>}</th>
                    <td>{r.device}</td>
                    <td>{NOW[r.before]}</td>
                    <td>
                      {r.same ? <span className="muted">{r.why}</span> : r.why ? <span className="warn">Refused. {r.why}</span> : !role ? 'Role removed' : r.buses.length ? `${NOW[role]}, on ${list(r.buses)}` : `${NOW[role]}, pending`}
                      {r.inputs?.length === 1 && !r.why && `, for ${r.inputs[0].name}`}
                      {r.inputs && r.inputs.length > 1 && (
                        <label className="row">
                          Need
                          <select aria-label={`Need of ${r.device} for ${nameOf(r)}`} value={r.input ?? ''} onChange={(e) => setInputs({ ...inputs, [cellKey(r)]: e.target.value })}>
                            <option value="" disabled>Choose a need</option>
                            {r.inputs.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                          </select>
                        </label>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <BindingEffect before={project} after={change.project} />
          <div className="row">
            <button type="button" className="btn primary" disabled={!change.changed} title={change.changed ? undefined : 'None of these cells can change to this role'} onClick={() => onApply(change, role)}>
              {role ? `Set ${plural(change.changed, 'cell')} to ${roleLabel(role)}` : `Remove ${plural(change.changed, 'role')}`}
            </button>
            <span className="muted" style={{ fontSize: 13 }}>One undo step.</span>
          </div>
        </>
      )}
    </Bar>
  );
}
