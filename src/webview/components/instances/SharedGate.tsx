import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { definitionChanges, intoNewRevisions, labelFor, type DefinitionChange } from '../../lib/instances/sharedChange';
import type { Edited, InstanceDesign, NewId } from '../../lib/instances/types';
import { list } from '../../lib/routing';
import type { Project } from '../../model/types';
import { Problems } from './Revisions';
import { changeAll, SharedReach } from './SharedEdit';
import './instances.css';

/** Between the project that the screens read and the records behind it. */
export interface RecordsOf {
  read: (p: Project) => InstanceDesign;
  /** The project after an edit of its records. */
  edit: (p: Project, edit: (d: InstanceDesign, newId: NewId) => Edited) => { project: Project; result: Edited };
}
type Change = (p: Project) => Project;

interface Held {
  change: Change;
  from: Project;
  to: Project;
  before: InstanceDesign;
  after: InstanceDesign;
  released: DefinitionChange[];
  shared: DefinitionChange[];
}

/**
 * The `update` that screens and workflows are given. An edit that changes a definition others share waits until its
 * reach was shown and confirmed. One that changes a released revision is not made: a new revision can take it. Every
 * other edit goes straight through. `update` gives true when the edit was made at once. Records are edited past it, as
 * their own screens show the same preview.
 */
export function useSharedGate(update: (change: Change) => unknown, records: RecordsOf): { update: (change: Change) => boolean; asking: ReactNode } {
  const [held, setHeld] = useState<Held>();
  const gated = useCallback((change: Change): boolean => {
    let stopped: Held | undefined;
    // Looked at from inside the edit, so that it is judged by the project as it is and not as it was last drawn.
    const done = update((from) => {
      const to = change(from);
      if (to === from) return from;
      const [before, after] = [records.read(from), records.read(to)];
      const found = definitionChanges(before, after);
      if (!found.released.length && !found.shared.length) return to;
      stopped = { change, from, to, before, after, ...found };
      return from;
    });
    if (stopped) setHeld(stopped);
    return !stopped && done !== false;
  }, [update, records]);
  return { update: gated, asking: held && <Asking held={held} records={records} update={update} onClose={() => setHeld(undefined)} /> };
}

function Asking({ held, records, update, onClose }: { held: Held; records: RecordsOf; update: (change: Change) => unknown; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const refused = held.released.length > 0;
  const changes = refused ? held.released : held.shared;
  const names = list(changes.map((x) => `${x.before.name} ${x.before.label}`));
  const ids = useMemo(() => held.shared.map((x) => x.before.id), [held]);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    box.current?.showModal?.();
    head.current?.focus();
    return () => { if (back?.isConnected) back.focus(); };
  }, []);
  const apply = () => {
    // A save of somebody else may have come in between. The edit is then made anew on what there is.
    update((p) => (p === held.from ? held.to : held.change(p)));
    onClose();
  };
  const revise = () => {
    let problems: string[] = [];
    update((p) => { const done = records.edit(p, intoNewRevisions(held.released)); problems = done.result.problems; return done.project; });
    if (problems.length) setFailed(problems); else onClose();
  };
  return (
    <dialog
      ref={box} open={'showModal' in HTMLDialogElement.prototype ? undefined : true}
      className="shared-ask shared-edit" aria-labelledby="shared-ask" onCancel={(e) => { e.preventDefault(); onClose(); }}
    >
      <div className="stack">
        <h3 id="shared-ask" ref={head} tabIndex={-1}>{refused ? `${names} ${changes.length === 1 ? 'is' : 'are'} released and cannot be changed` : `Change ${names} (working)`}</h3>
        {refused
          ? <p>Nothing was changed. The change can go into {changes.length === 1 ? 'a new revision' : 'new revisions'}: {list(changes.map((x) => `${x.before.name} ${labelFor(x)}`))}. No LRU uses it until it is moved there.</p>
          : <SharedReach before={held.before} after={held.after} revisionIds={ids} />}
        <Problems title="Nothing was changed" problems={failed} />
        <div className="row">
          {refused
            ? <button type="button" className="btn primary" onClick={revise}>{changes.length === 1 ? `Make revision ${labelFor(changes[0])} with this change` : 'Make new revisions with this change'}</button>
            : <button type="button" className="btn primary" onClick={apply}>{changeAll(held.after, ids)}</button>}
          <button type="button" className="btn" onClick={onClose}>{refused ? 'Close' : 'Do not change'}</button>
        </div>
      </div>
    </dialog>
  );
}
