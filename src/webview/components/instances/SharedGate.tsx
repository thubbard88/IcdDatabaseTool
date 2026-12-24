import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { designOfStored, keptToShow } from '../../../storage/records';
import { definitionChanges, intoNewRevisions, labelFor, type DefinitionChange } from '../../lib/instances/sharedChange';
import type { Edited, InstanceDesign, NewId } from '../../lib/instances/types';
import { navigate } from '../../lib/router';
import { list } from '../../lib/routing';
import { editRecords } from '../../lib/editRecords';
import { useOutcome } from '../../model/analysis';
import { Ctx, useProject } from '../../model/store';
import type { Project } from '../../model/types';
import { Problems } from './Revisions';
import { changeAll, SharedReach } from './SharedEdit';
import './instances.css';
import { appliedAlone } from '../../lib/openEdits';

/** Between the project that the screens read and the records behind it. */
export interface RecordsOf {
  read: (p: Project) => InstanceDesign;
  /** The project after an edit of its records. */
  edit: (p: Project, edit: (d: InstanceDesign, newId: NewId) => Edited) => { project: Project; result: Edited };
}
type Change = (p: Project) => Project;
/** The same edit for one LRU, where its interface lets it have a value of its own. `what` is that value: "frame ID". */
export interface OwnEdit { lru: string; what: string; change: Change }
/** Carries out an edit, and `then` once it is made: at once, or when it was confirmed. True when it was made at once. `own` is offered beside a new revision. */
type Edit = (change: Change, then?: () => void, own?: OwnEdit) => boolean;

interface Held {
  change: Change;
  then?: () => void;
  own?: OwnEdit;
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
export function useSharedGate(update: (change: Change) => unknown, records: RecordsOf, onRevised?: (definition: string, revision: string) => void): { update: Edit; asking: ReactNode; drop: () => void } {
  const [held, setHeld] = useState<Held>();
  const drop = useCallback(() => setHeld(undefined), []);
  const gated = useCallback<Edit>((change, then, own) => {
    let stopped: Held | undefined;
    // Looked at from inside the edit, so that it is judged by the project as it is and not as it was last drawn.
    const done = update((from) => {
      const to = change(from);
      if (to === from) return from;
      const [before, after] = [records.read(from), records.read(to)];
      const found = definitionChanges(before, after);
      if (!found.released.length && !found.shared.length) return to;
      stopped = { change, then, own, from, to, before, after, ...found };
      return from;
    });
    if (stopped) setHeld(stopped);
    const made = !stopped && done !== false;
    if (made) then?.();
    return made;
  }, [update, records]);
  return { update: gated, drop, asking: held && <Asking held={held} records={records} update={update} onRevised={onRevised} onClose={drop} /> };
}

const RECORDS: RecordsOf = { read: (p) => designOfStored(keptToShow(p)), edit: editRecords };
const EditCtx = createContext<Edit | undefined>(undefined);

/** Puts the gate before `update` for everything below it. */
export function SharedGate({ children }: { children: ReactNode }) {
  const store = useProject();
  const { opening } = store;
  const { update, asking, drop } = useSharedGate(store.take, RECORDS, (definition, revision) => navigate('messages', undefined, { definition, revision }));
  // What was held belongs to a project that is no longer open.
  useEffect(() => drop, [opening, drop]);
  const gated = useMemo(() => ({ ...store, update }), [store, update]);
  return <Ctx.Provider value={gated}><EditCtx.Provider value={update}>{children}{asking}</EditCtx.Provider></Ctx.Provider>;
}

/** For a form that closes, or says what it did, once its edit is made. */
export function useEdit(): Edit {
  const { update } = useProject();
  const gated = useContext(EditCtx);
  return gated ?? ((change, then) => { const made = update(change) !== false; if (made) then?.(); return made; });
}

function Asking({ held, records, update, onRevised, onClose }: { held: Held; records: RecordsOf; update: (change: Change) => unknown; onRevised?: (definition: string, revision: string) => void; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const after = useRef<() => void>(undefined);
  const asker = useRef<HTMLElement>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const refused = held.released.length > 0;
  const changes = refused ? held.released : held.shared;
  const names = list(changes.map((x) => `${x.before.name} ${x.before.label}`));
  const outcome = useOutcome(held.from, refused ? undefined : held.to);
  const ids = useMemo(() => held.shared.map((x) => x.before.id), [held]);
  useEffect(() => {
    const back = asker.current = document.activeElement as HTMLElement | null;
    box.current?.showModal?.();
    head.current?.focus();
    // What follows can move the focus, which nothing outside takes while the dialog is open.
    return () => { if (back?.isConnected) back.focus(); after.current?.(); };
  }, []);
  const apply = () => {
    // A save of somebody else may have come in between. The edit is then made anew on what there is.
    if (update((p) => (p === held.from ? held.to : held.change(p))) !== false) after.current = held.then;
    onClose();
  };
  const setOwn = (own: OwnEdit) => {
    if (update(own.change) !== false) after.current = held.then;
    onClose();
  };
  const revise = () => {
    let result: Edited | undefined;
    update((p) => { const done = records.edit(p, intoNewRevisions(held.released, held.after)); result = done.result; return done.project; });
    if (result!.problems.length) return setFailed(result!.problems);
    const made = result!.design.definitions.find((x) => x.id === held.released[0].definition.id)!;
    const inForm = !!asker.current?.closest('form');
    after.current = () => { if (inForm) appliedAlone(); onRevised?.(made.id, made.revisions[made.revisions.length - 1].id); };
    onClose();
  };
  return (
    <dialog
      ref={box} open={'showModal' in HTMLDialogElement.prototype ? undefined : true}
      className="shared-ask shared-edit" aria-labelledby="shared-ask" onCancel={(e) => { e.preventDefault(); onClose(); }}
    >
      <div className="stack">
        <h3 id="shared-ask" ref={head} tabIndex={-1}>{refused ? `${names} ${changes.length === 1 ? 'is' : 'are'} released and cannot be changed` : `Change ${names} (working)`}</h3>
        {refused
          ? <p>Nothing was changed. What the edit changes in {names} can go into {changes.length === 1 ? 'a new revision' : 'new revisions'}: {list(changes.map((x) => `${x.before.name} ${labelFor(x)}`))}. Nothing else of the edit is made, and no LRU uses {changes.length === 1 ? 'the new revision' : 'the new revisions'} until it is moved there.</p>
          : <SharedReach before={held.before} after={held.after} revisionIds={ids} outcome={outcome} />}
        {refused && held.own && <p>The interface of {held.own.lru} lets it have its own {held.own.what}. The other LRUs then stay as they are.</p>}
        <Problems title="Nothing was changed" problems={failed} />
        <div className="row">
          {refused
            ? <button type="button" className="btn primary" onClick={revise}>{changes.length === 1 ? `Make revision ${labelFor(changes[0])} with this change` : 'Make new revisions with this change'}</button>
            : <button type="button" className="btn primary" disabled={outcome.state === 'pending'} onClick={apply}>{changeAll(held.after, ids)}</button>}
          {refused && held.own && <button type="button" className="btn" onClick={() => setOwn(held.own!)}>Set for {held.own.lru}</button>}
          <button type="button" className="btn" onClick={onClose}>{refused ? 'Close' : 'Do not change'}</button>
        </div>
      </div>
    </dialog>
  );
}
