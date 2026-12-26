import { useMemo, useState } from 'react';
import type { Many } from '../../lib/bindings/edit';
import { allTargets } from '../../lib/bindings/data';
import { lastName, occupantOf, placesOf, setAside, toSuccessor, untargeted, variablesAside, keyOf, type Aside as AsideOf, type Free, type Value } from '../../lib/bindings/follow';
import { chooseAgain } from '../../lib/bindings/choosePaths';
import { bindingsOfDiscrete, discreteEnds, discreteRows } from '../../lib/bindings/discretes';
import { changeBinding } from '../../lib/bindings/edit';
import { matchNames, moveNames, removeNames, swapNames } from '../../lib/bindings/moveNames';
import { nameWhere, pathText } from '../../lib/bindings/pathText';
import { rowText } from '../../lib/bindings/rows';
import { isBinding, nameText, targetOf, waitingNames, type Name } from '../../lib/bindings/waiting';
import { list, plural } from '../../lib/routing';
import type { Target } from '../../lib/router';
import { useProject } from '../../model/store';
import type { Project, SignalBinding } from '../../model/types';
import { Ask } from '../logical/Ask';
import { Panel } from '../ui';
import { useArrival } from '../useArrival';
import { namesChanged, useSaid } from './useSaid';
import { Editing } from '../readOnly/Editing';

/**
 * The names whose path is not in the design now, below the grid, for all LRUs: signal bindings and the variables of
 * flight software in one list, grouped by why, each with its fix (docs/design/signal-bindings.md, section 11, Set aside).
 * Every fix is an ordinary edit, which Undo takes back. A name that waits for a path of its value is at its signal instead.
 */

type Aside = AsideOf<Name>;
export const asideNames = (p: Project): Aside[] => {
  const waiting = new Set(waitingNames(p).map((x) => x.record));
  return ([...setAside(p), ...untargeted(p), ...variablesAside(p)] as Aside[]).filter((x) => !waiting.has(x.binding));
};

/** "2 signal bindings", "1 software variable", or "3 names" of both. */
const many = (all: Name[]) => plural(all.length, all.every(isBinding) ? 'signal binding' : all.some(isBinding) ? 'name' : 'software variable');
const keyOfName = (x: Name) => (isBinding(x) ? x.id : JSON.stringify([x.device, x.signalId, x.subscriptionId, x.frameId, x.port, x.variable]));
const anotherOne = (x: Name) => (isBinding(x) ? 'Another binding' : 'Another variable');
const signalName = (p: Project, id: string) => p.signals.find((s) => s.id === id)?.name ?? p.removedIds?.[id] ?? id;
/** An LRU that is gone is called by what it was last called, with its ID: by the last commit, what was removed since, or the old names. */
function lruName(p: Project, id: string): string {
  const here = p.devices.find((d) => (d.uid ?? d.id) === id)?.id;
  if (here !== undefined) return here;
  const was = lastName(p, id);
  return was ? `${was} (${id})` : id;
}
const targetName = (p: Project, id: string) => allTargets(p).find((t) => t.id === id)?.name ?? id;
const discreteOf = (x: Name) => (isBinding(x) ? x.discreteId : undefined);
const subjectName = (p: Project, x: Name) => { const id = discreteOf(x); return id === undefined ? signalName(p, x.signalId) : discreteEnds(p).get(id)?.discrete.name ?? id; };
const calledAs = (p: Project, x: Aside) => `${lruName(p, x.binding.device)} · ${subjectName(p, x.binding)} · ${targetName(p, targetOf(x.binding))}`;
/** What else the record says, so that nobody removes it unseen. */
const detailOf = (x: Name) => [x.type, x.unit, x.requirement, !isBinding(x) && x.simulation && `simulation: ${x.simulation}`].filter(Boolean).join(' · ');

interface Group {
  key: string;
  title: string;
  items: Aside[];
}
const ORDER = ['replaced', 'taken', 'source-gone', 'unassigned', 'frame-gone', 'port-gone', 'not-chosen', 'signal-gone', 'not-handled', 'discrete-gone', 'discrete-rewired', 'lru-gone', 'target-gone'] as const;
/** With the IDs where the successor kept the name. */
function replacedBy(p: Project, from: string, to: string): string {
  const [a, b] = [signalName(p, from), signalName(p, to)];
  return a === b ? `${a} (${from}) was replaced by ${b} (${to})` : `${a} was replaced by ${b}`;
}
/** One group for each reason, and for a replaced signal and a gone LRU one for each. */
function groupsOf(p: Project, all: Aside[]): Group[] {
  const groups = new Map<string, Group>();
  for (const x of [...all].sort((a, b) => ORDER.indexOf(a.reason) - ORDER.indexOf(b.reason))) {
    const { device, signalId } = x.binding;
    const [key, title] = x.reason === 'replaced' ? [`replaced ${signalId}`, replacedBy(p, signalId, x.successor!)]
      : x.reason === 'lru-gone' ? [`lru ${device}`, `The LRU ${lruName(p, device)} is gone`]
        : [x.reason, { taken: 'Another name is in its place', 'source-gone': 'The source is gone, and the LRU has other sources of the signal', 'unassigned': 'Not assigned to a path yet', 'frame-gone': 'The frame is gone, or no longer carries the signal', 'port-gone': 'The port is gone, or is not on the bus', 'not-chosen': 'The path is not chosen in Routing', 'signal-gone': 'The signal is gone', 'not-handled': 'The LRU no longer sends or receives it', 'target-gone': 'Its endpoint is not there', 'discrete-gone': 'The discrete is gone', 'discrete-rewired': 'The discrete no longer joins this LRU' }[x.reason]];
    const group = groups.get(key) ?? { key, title, items: [] };
    group.items.push(x);
    groups.set(key, group);
  }
  return [...groups.values()];
}

interface Question { title: string; action: string; names: Name[]; make: (p: Project) => Many; done: string }
type Act = (make: (p: Project) => Many, done: string, of: Name[]) => void;

export function SetAside({ target }: { target?: Target }) {
  const { project, update } = useProject();
  const at = useArrival<HTMLDivElement>(target, target?.show === 'aside' || target?.show === 'lost');
  const all = useMemo(() => asideNames(project), [project]);
  const [asking, setAsking] = useState<Question>();
  const [status, setStatus] = useSaid();
  // A question about names that are not set aside any more, as after Undo, is not asked.
  const stale = !!asking && !asking.names.every((name) => all.some((x) => x.binding === name));
  if (stale) setAsking(undefined);
  if (!all.length && !status) return null;

  const act: Act = (make, done, of) => {
    const made = make(project);
    update((p) => make(p).project);
    setAsking(undefined);
    setStatus([made.done ? `${done}. Undo takes it back.` : '', made.refused].filter(Boolean).join(' '), made.done ? namesChanged(of) : undefined);
    // The button that was pressed is gone.
    requestAnimationFrame(() => at.current?.focus());
  };
  /** At once for one, and after a question with the number for several. */
  const remove = (items: Aside[]) => {
    const names = items.map((x) => x.binding);
    const make = (p: Project) => removeNames(p, names);
    const done = `Removed ${many(names)}`;
    if (names.length === 1) act(make, done, names);
    else setAsking({ title: `Remove ${many(names)}?`, action: `Remove ${names.length}`, names, make, done });
  };

  return (
    <Editing>
    <div ref={at} tabIndex={-1} role="region" aria-label="Set aside">
      <Panel title={`Set aside (${all.length})`} note={all.length ? 'Names of every LRU whose path is not in the design now. They are kept until you move or remove them here.' : undefined}>
        <p role="status" className="muted">{status}</p>
        {asking && !stale && (
          <Ask title={asking.title} action={asking.action} onCancel={() => setAsking(undefined)} onDo={() => act(asking.make, asking.done, asking.names)}>
            <p>Undo takes it back until you save.</p>
          </Ask>
        )}
        {groupsOf(project, all).map((g) => <GroupOf key={g.key} project={project} group={g} act={act} ask={setAsking} remove={remove} />)}
      </Panel>
    </div>
    </Editing>
  );
}

/** The LRU still has the value, by another path. */
const MOVED = ['unassigned', 'frame-gone', 'port-gone', 'not-chosen'];

function GroupOf({ project: p, group: { title, items }, act, ask, remove }: { project: Project; group: Group; act: Act; ask: (q: Question) => void; remove: (items: Aside[]) => void }) {
  const [first] = items;
  const rows = <ul className="bd-aside">{items.map((x) => <Row key={keyOfName(x.binding)} project={p} aside={x} act={act} remove={remove} />)}</ul>;
  // Several of one target can want the same value: the first gets it.
  const moves = items.flatMap((x) => { const to = toSuccessor(x as AsideOf); return to ? [{ name: x.binding, to }] : []; });
  // Those that have one path left, together. Never by itself.
  const left = MOVED.includes(first.reason) ? items.flatMap((x) => (x.to.length === 1 ? [{ name: x.binding, to: x.to[0] }] : [])) : [];
  return (
    <section className="bd-group" aria-label={title}>
      <h3>{title} ({items.length})</h3>
      <div className="row">
        {moves.length > 1 && <button type="button" className="btn" onClick={() => ask({ title: `Move ${many(moves.map((m) => m.name))} to ${signalName(p, first.successor!)}?`, action: `Move ${moves.length}`, names: moves.map((m) => m.name), make: (q) => moveNames(q, moves), done: `Moved ${many(moves.map((m) => m.name))}` })}>Move all {moves.length} to {signalName(p, first.successor!)}</button>}
        {left.length > 1 && <button type="button" className="btn" onClick={() => ask({ title: `Move ${many(left.map((m) => m.name))}, each to the one path of its signal that is free?`, action: `Move ${left.length}`, names: left.map((m) => m.name), make: (q) => moveNames(q, left), done: `Moved ${many(left.map((m) => m.name))}` })}>Move all {left.length} that have one free path</button>}
        {items.length > 1 && <button type="button" className="btn" onClick={() => remove(items)}>Remove all {items.length}</button>}
      </div>
      {first.reason === 'lru-gone' && <ToAnotherLru project={p} items={items} act={act} />}
      {/* The bindings of a gone LRU are one thing to deal with, and are listed on demand. */}
      {first.reason === 'lru-gone' && items.length > 3 ? <details><summary>The {many(items.map((x) => x.binding))}</summary>{rows}</details> : rows}
    </section>
  );
}

/** "[Mach] from ADC-L", with the path where the value has several. */
function placeText(p: Project, v: Free): string {
  const several = [...placesOf(p, v.device).values()].filter((x) => x.signalId === v.signalId && x.subscriptionId === v.subscriptionId).length > 1;
  return rowText(v.row) + (several ? ` on ${pathText(p, v.path)}` : '');
}

/** All of a gone LRU to another, by signal and source, in one edit. It says first how many find their value there. */
function ToAnotherLru({ project: p, items, act }: { project: Project; items: Aside[]; act: Act }) {
  const [picked, setPicked] = useState('');
  const names = items.map((x) => x.binding);
  // Those where most find their value come first: after a replacement is taken back, that is the LRU that came back.
  const offered = p.devices.map((d) => ({ uid: d.uid ?? d.id, name: d.id, moves: matchNames(p, names, d.uid ?? d.id) }))
    .filter((x) => x.moves.length).sort((a, b) => b.moves.length - a.moves.length);
  const to = offered.find((x) => x.uid === picked);
  if (!offered.length) return <p className="muted">No other LRU has a free value of the same signal and source.</p>;
  const n = to?.moves.length ?? 0;
  return (
    <div className="stack">
      <label className="row">Move to another LRU
        <select value={to ? picked : ''} onChange={(e) => setPicked(e.target.value)}>
          <option value="">Choose…</option>
          {offered.map((x) => <option key={x.uid} value={x.uid}>{x.name}: {x.moves.length} of {names.length}</option>)}
        </select>
      </label>
      {to && (
        <div className="row">
          <span>{n} of {names.length} {n === 1 ? 'finds its value' : 'find their value'} on {to.name}. {names.length - n === 0 ? 'None stays set aside.' : `${names.length - n} ${names.length - n === 1 ? 'stays' : 'stay'} set aside.`}</span>
          <button type="button" className="btn primary" onClick={() => act((q) => moveNames(q, to.moves), `Moved ${many(to.moves.map((m) => m.name))} to ${to.name}`, to.moves.map((m) => m.name))}>Move {n}</button>
        </div>
      )}
    </div>
  );
}

function Row({ project: p, aside: x, act, remove }: { project: Project; aside: Aside; act: Act; remove: (items: Aside[]) => void }) {
  const { binding: b, reason } = x;
  const name = calledAs(p, x);
  const move = (to: Free | Value) => act((q) => moveNames(q, [{ name: b, to }]), `Moved ${nameText(b)} to ${'path' in to ? placeText(p, to) : rowText(to.row)}`, [b]);
  const next = toSuccessor(x as AsideOf);
  // Where nothing is offered to press, any value of the LRU that is free can be picked.
  const picking = reason === 'signal-gone' || reason === 'not-handled' || ((reason === 'replaced' || reason === 'source-gone') && !x.to.length);
  const moved = MOVED.includes(reason);
  const detail = detailOf(b);
  const was = b.frameId === undefined ? undefined : nameWhere(p, b);
  return (
    <li data-binding={isBinding(b) ? b.id : undefined}>
      <div>{name} <span className="mono">{nameText(b)}</span></div>
      {was && <div className="bd-detail">Was on {was}</div>}
      {detail && <div className="bd-detail">{detail}</div>}
      {x.occupied.length > 0 && <div className="bd-note">{anotherOne(b)} is in its place: {list(x.occupied.map((o) => nameText(o.by)))}</div>}
      <div className="row">
        {reason === 'not-chosen' && <button type="button" className="btn" aria-label={`Choose its path again: ${name}`} onClick={() => act((q) => chooseAgain(q, b), `The path of ${nameText(b)} is chosen again`, [b])}>Choose its path again</button>}
        {next && <button type="button" className="btn" aria-label={`Move to ${rowText(next.row)}: ${name}`} onClick={() => move(next)}>Move to {signalName(p, next.signalId)}</button>}
        {reason === 'replaced' && !next && x.to.map((v) => <button key={keyOf(v)} type="button" className="btn" aria-label={`Move to ${placeText(p, v)}: ${name}`} onClick={() => move(v)}>Move to {signalName(p, v.signalId)} on {pathText(p, v.path)}</button>)}
        {moved && x.to.map((v) => <button key={keyOf(v)} type="button" className="btn" aria-label={`Move to the path ${pathText(p, v.path)}: ${name}`} onClick={() => move(v)}>Move to the path {pathText(p, v.path)}</button>)}
        {reason === 'source-gone' && x.to.map((v) => <button key={keyOf(v)} type="button" className="btn" aria-label={`Use the one from ${v.row.from}${placeText(p, v).slice(rowText(v.row).length)}: ${name}`} onClick={() => move(v)}>Use the one from {v.row.from}{placeText(p, v).slice(rowText(v.row).length)}</button>)}
        {(reason === 'taken' || moved) && !x.to.length && x.occupied.map(({ by }) => <button key={keyOfName(by)} type="button" className="btn" aria-label={`Use this one instead of ${nameText(by)}: ${name}`} onClick={() => act((q) => swapNames(q, b, by), `${nameText(b)} is used instead of ${nameText(by)}, which is set aside`, [b])}>Use this one instead{x.occupied.length > 1 ? ` of ${nameText(by)}` : ''}</button>)}
        {picking && <Picker project={p} aside={x} name={name} onMove={move} />}
        {discreteOf(b) !== undefined && <DiscretePicker project={p} binding={b as SignalBinding} name={name} act={act} />}
        <button type="button" className="btn" aria-label={`Remove: ${name}`} onClick={() => remove([x])}>Remove</button>
      </div>
    </li>
  );
}

/** The discretes of the LRU that have no name in this target yet. */
function DiscretePicker({ project: p, binding: b, name, act }: { project: Project; binding: SignalBinding; name: string; act: Act }) {
  const [picked, setPicked] = useState('');
  const lru = p.devices.find((d) => (d.uid ?? d.id) === b.device)?.id;
  const free = lru === undefined ? [] : discreteRows(p, lru).filter((r) => r.discrete.id !== b.discreteId && !bindingsOfDiscrete(p, b.target, r).length);
  const to = free.find((r) => r.discrete.id === picked);
  if (!free.length) return null;
  const move = () => act((q) => {
    const made = changeBinding(q, b.id, { discreteId: picked });
    return made.refused === undefined ? { project: made.project, done: 1 } : { project: q, done: 0, refused: made.refused };
  }, `Moved ${b.path} to ${to!.discrete.name}`, [b]);
  return (
    <>
      <select aria-label={`Move to: ${name}`} value={to ? picked : ''} onChange={(e) => setPicked(e.target.value)}>
        <option value="">Move to…</option>
        {free.map((r) => <option key={r.key} value={r.discrete.id}>{r.discrete.name} ({r.role.toLowerCase()}, {r.where})</option>)}
      </select>
      {to && <button type="button" className="btn" onClick={move}>Move</button>}
    </>
  );
}

/** The signal of a binding, and those that took its place. */
function lineOf(p: Project, id: string): Set<string> {
  const line = new Set<string>();
  for (let next: string | undefined = id; next && !line.has(next); next = p.signals.find((s) => s.id === next)?.retiredBy) line.add(next);
  return line;
}

/** Paths of the same signal or its successor first, and the others only when they are asked for. */
function Picker({ project: p, aside: { binding: b }, name, onMove }: { project: Project; aside: Aside; name: string; onMove: (to: Free) => void }) {
  const [picked, setPicked] = useState('');
  const [all, setAll] = useState(false);
  const free = [...placesOf(p, b.device).entries()].filter(([, v]) => !occupantOf<Name>(p, b, v));
  if (!free.length) return <span className="muted">No path of {lruName(p, b.device)} is free.</span>;
  const line = lineOf(p, b.signalId);
  const related = free.filter(([, v]) => line.has(v.signalId));
  const others = free.filter(([, v]) => !line.has(v.signalId));
  const offered = all ? [...related, ...others] : related;
  const to = offered.find(([key]) => key === picked)?.[1];
  const option = ([key, v]: [string, Free]) => <option key={key} value={key}>{placeText(p, v)} ({v.row.role.toLowerCase()})</option>;
  return (
    <>
      {!related.length && <span className="muted">No value of {signalName(p, b.signalId)} is free at {lruName(p, b.device)}.</span>}
      {offered.length > 0 && (
        <select aria-label={`Move to: ${name}`} value={to ? picked : ''} onChange={(e) => setPicked(e.target.value)}>
          <option value="">Move to…</option>
          {related.map(option)}
          {all && others.length > 0 && <optgroup label="Other values">{others.map(option)}</optgroup>}
        </select>
      )}
      {!all && others.length > 0 && <button type="button" className="btn" aria-label={`Other values: ${name}`} onClick={() => setAll(true)}>Other values</button>}
      {to && <button type="button" className="btn" onClick={() => onMove(to)}>Move</button>}
    </>
  );
}
