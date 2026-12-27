import { useState } from 'react';
import { allTargets } from '../../../core/bindings/data';
import type { Many } from '../../../core/bindings/edit';
import { occupantOf, placesOf } from '../../../core/bindings/follow';
import { canBeEverywhere, moveNames, onEveryPath, removeNames, swapNames, together } from '../../../core/bindings/moveNames';
import type { SignalPath } from '../../../core/bindings/paths';
import { pathText } from '../../../core/bindings/pathText';
import { rowText } from '../../../core/bindings/rows';
import { isBinding, nameText, targetOf, type Name, type Waiting } from '../../../core/bindings/waiting';
import { plural } from '../../../core/routing';
import type { Project } from '../../../core/model/types';
import { ChipGroup } from '../ui';
import { Editing } from '../readOnly/Editing';

/** One edit of names, what it did in words, and the names it was about. `to` is where to go from there. */
export type ActOnNames = (make: (p: Project) => Many, done: string, of: Name[], to?: { path: SignalPath; target: string }) => void;

/** With more paths than this, they are picked from a list and not pressed. */
const BUTTONS = 4;

/** "CAN1 · CAN-A · 0x18F", with who sends it where the paths are from several. */
function choiceText(p: Project, path: SignalPath, all: SignalPath[]): string {
  const from = new Set(all.map((x) => x.subscriptionId)).size > 1 ? placesOf(p, path.device).get(path.key)?.row.from : undefined;
  return pathText(p, path) + (from === undefined ? '' : ` from ${from}`);
}

/**
 * The names of one signal that nobody has assigned to a path: at the head of the signal in the grid, where the keyboard
 * passes over them, and again in the inspector, where it does not.
 */
export function WaitingNames({ project: p, waiting, onAct, passed, inCell }: { project: Project; waiting: Waiting[]; onAct: ActOnNames; passed?: boolean; /** In the cell of its own column, which says the rest. */ inCell?: boolean }) {
  return <Editing><ul className="bd-waiting">{waiting.map((x, i) => <One key={isBinding(x.record) ? x.record.id : `v${i}`} project={p} waiting={x} onAct={onAct} tabIndex={passed ? -1 : undefined} inCell={inCell} />)}</ul></Editing>;
}

function One({ project: p, waiting: x, onAct, tabIndex, inCell }: { project: Project; waiting: Waiting; onAct: ActOnNames; tabIndex?: number; inCell?: boolean }) {
  const { record, choices, free, missing } = x;
  const [picked, setPicked] = useState('');
  const name = nameText(record);
  const target = targetOf(record);
  const targetName = allTargets(p).find((t) => t.id === target)?.name ?? target;
  // Where nothing carries the signal, the name can go to any other path of the LRU, by a choice of the reader.
  const others = choices.length ? [] : [...placesOf(p, p.devices.find((d) => d.id === x.lru)?.uid ?? x.lru).values()].filter((v) => !occupantOf(p, record, v));
  const assign = (path: SignalPath, text: string) => onAct((q) => moveNames(q, [{ name: record, to: path }]), `Assigned ${name} to ${text}`, [record], { path, target });
  const taken = choices.filter((c) => !free.includes(c));
  const to = [...free, ...others.map((v) => v.path)].find((c) => c.key === picked);
  return (
    <li>
      <div>
        <span aria-hidden="true">?</span> <span className="mono">{name}</span> {inCell ? '' : `of ${targetName} `}{choices.length
          ? inCell ? 'is not assigned to a path' : <>is not assigned: could be for {choices.map((c) => choiceText(p, c, choices)).join(' or ')}</>
          : 'waits: nothing carries this signal here yet'}
      </div>
      {missing.map((m) => <div key={`${m.frameId} ${m.port}`} className="bd-detail">{[m.portName, m.bus].filter(Boolean).join(' · ')} would be a path too, but a fault in the wiring takes it away. {m.reason}</div>)}
      <div className="row">
        {free.length <= BUTTONS && free.map((c) => <button key={c.key} type="button" className="btn" tabIndex={tabIndex} aria-label={`Assign ${name} to ${choiceText(p, c, choices)}`} onClick={() => assign(c, choiceText(p, c, choices))}>Assign to {choiceText(p, c, choices)}</button>)}
        {free.length > BUTTONS && (
          <select tabIndex={tabIndex} aria-label={`Assign ${name} to`} value={to ? picked : ''} onChange={(e) => setPicked(e.target.value)}>
            <option value="">Assign to…</option>
            {free.map((c) => <option key={c.key} value={c.key}>{choiceText(p, c, choices)}</option>)}
          </select>
        )}
        {others.length > 0 && (
          <select tabIndex={tabIndex} aria-label={`Move ${name} to`} value={to ? picked : ''} onChange={(e) => setPicked(e.target.value)}>
            <option value="">Move to…</option>
            {others.map((v) => <option key={v.path.key} value={v.path.key}>{rowText(v.row)}, {pathText(p, v.path)}</option>)}
          </select>
        )}
        {to && <button type="button" className="btn primary" tabIndex={tabIndex} onClick={() => assign(to, pathText(p, to))}>{others.length ? 'Move' : 'Assign'}</button>}
        {canBeEverywhere(p, x) && <button type="button" className="btn" tabIndex={tabIndex} aria-label={`Use ${name} on every path`} onClick={() => onAct((q) => onEveryPath(q, x), `${name} is used on ${choices.length} paths`, [record], { path: choices[0], target })}>Use on every path</button>}
        {taken.map((c) => {
          const by = occupantOf<Name>(p, record, c);
          return by && <button key={c.key} type="button" className="btn" tabIndex={tabIndex} aria-label={`Use ${name} instead of ${nameText(by)} on ${choiceText(p, c, choices)}`} onClick={() => onAct((q) => swapNames(q, record, by), `${name} is used instead of ${nameText(by)}, which is not assigned now`, [record], { path: c, target })}>Use instead of {nameText(by)}</button>;
        })}
        <button type="button" className="btn" tabIndex={tabIndex} aria-label={`Remove ${name}`} onClick={() => onAct((q) => removeNames(q, [record]), `Removed ${name}`, [record])}>Remove</button>
      </div>
    </li>
  );
}

const SCOPES = ['This LRU', 'All LRUs'] as const;

/** Above the grid: how many names wait, and the way to assign those together that have one free path on a bus. */
export function AssignAll({ project: p, device, waiting, shown, onShow, onAct }: {
  project: Project; device: string; waiting: Waiting[];
  /** Whether the grid lists only their signals. */
  shown: boolean; onShow: () => void; onAct: ActOnNames;
}) {
  const [open, setOpen] = useState(false);
  const here = waiting.filter((x) => x.lru === device);
  const [picked, setPicked] = useState<(typeof SCOPES)[number]>();
  const scope = picked ?? (here.length ? 'This LRU' : 'All LRUs');
  const of = scope === 'This LRU' ? here : waiting;
  const ways = open ? together(p, of) : [];
  const elsewhere = waiting.length - here.length;
  return (
    <section className="callout warn stack" aria-label="Names that are not assigned">
      <p>
        <strong>{here.length ? `${plural(here.length, 'name')} of ${device} ${here.length === 1 ? 'is' : 'are'} not assigned to a path` : `${plural(elsewhere, 'name')} at other LRUs ${elsewhere === 1 ? 'is' : 'are'} not assigned to a path`}</strong>
        {here.length > 0 && elsewhere > 0 && `, and ${elsewhere} at other LRUs`}. A name is for one path: one signal in one frame at one port. Nobody has said yet which one these are for.
      </p>
      <div className="row">
        <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>Assign these names…</button>
        {here.length > 0 && !shown && <button type="button" className="btn" onClick={onShow}>Show only these</button>}
      </div>
      {open && (
        <div className="stack">
          {elsewhere > 0 && here.length > 0 && <ChipGroup label="Names of" options={SCOPES} value={scope} onChange={setPicked} />}
          {ways.length === 0 && <p>None of them has exactly one free path on a bus. Assign them one by one, at the head of their signal.</p>}
          {ways.map(({ by, name, moves, left }) => {
            const where = by === 'bus' ? `on ${name}` : `from ${name}`;
            return (
              <div key={`${by} ${name}`} className="row">
                <Editing><button type="button" className="btn" onClick={() => onAct((q) => moveNames(q, moves), `Assigned ${plural(moves.length, 'name')} to the path ${where}`, moves.map((m) => m.name))}>Assign {moves.length} to the path {where}</button></Editing>
                <span>{left === 0 ? 'None is left over.' : `${left} ${left === 1 ? 'stays' : 'stay'} open: ${left === 1 ? 'it has' : 'they have'} no free path ${where}, or several.`}</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
