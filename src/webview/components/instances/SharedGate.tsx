import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { focusTitle } from '../../lib/content';
import { designOfStored, keptToShow } from '../../../core/stored/records';
import { definitionChanges, intoNewRevisions, intoWorking, inWork, labelFor, newerThan, type DefinitionChange } from '../../../core/instances/sharedChange';
import { reachOf } from '../../../core/instances/preview';
import { deviceName } from '../../../core/instances/values';
import type { Edited, InstanceDesign, NewId } from '../../../core/instances/types';
import { Go, navigate } from '../../lib/router';
import { list } from '../../../core/routing';
import { editRecords } from '../../../core/editRecords';
import { useOutcome } from '../../model/analysis';
import { Ctx, useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { Problems } from './Revisions';
import { alsoExpected, forSenderOnly } from '../../../core/expected/ownCopy';
import { receiversAfter } from '../../../core/expected/wireChanges';
import { trialIds } from '../../../core/instances/sharedEdit';
import { AlsoExpected, OWN_COPY } from './AlsoExpected';
import { changeAll, SharedReach } from './SharedEdit';
import './instances.css';
import { appliedAlone } from '../../lib/openEdits';
import { Editing } from '../readOnly/Editing';

/** Between the project that the screens read and the records behind it. */
export interface RecordsOf {
  read: (p: Project) => InstanceDesign;
  /** The project after an edit of its records. */
  edit: (p: Project, edit: (d: InstanceDesign, newId: NewId) => Edited) => { project: Project; result: Edited };
}
type Change = (p: Project) => Project;
/** The same edit for one LRU, where its interface lets it have a value of its own. `what` is that value: "frame ID". */
export interface OwnEdit { lru: string; what: string; change: Change; /** The page of the LRU sets it, so it is not set here. */ onPage?: boolean }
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
  return { update: gated, drop, asking: held && <Asking key={held.released.length ? 'released' : 'shared'} gated={gated} held={held} records={records} update={update} onRevised={onRevised} onClose={drop} /> };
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

function Asking({ gated, held, records, update, onRevised, onClose }: { gated: Edit; held: Held; records: RecordsOf; update: (change: Change) => unknown; onRevised?: (definition: string, revision: string) => void; onClose: () => void }) {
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
    return () => { if (back?.isConnected) back.focus(); after.current?.(); setTimeout(focusTitle); };
  }, []);
  const apply = () => {
    // A save of somebody else may have come in between. The edit is then made anew on what there is.
    if (update((p) => (p === held.from ? held.to : held.change(p))) !== false) after.current = held.then;
    onClose();
  };
  const expected = useMemo(() => (refused ? [] : alsoExpected(held.before, held.after)), [held, refused]);
  const refuse = useMemo(() => (expected.length ? receiversAfter(held.before, forSenderOnly(() => ({ design: held.after, problems: [], notes: [] }))(held.before, trialIds()).design).refuse : []), [held, expected]);
  const copyForSender = () => {
    // On top of the edit, so that all that it does besides stays.
    const change: Change = (p) => {
      const to = p === held.from ? held.to : held.change(p);
      return records.edit(p, forSenderOnly(() => ({ design: records.read(to), problems: [], notes: [] }))).project;
    };
    if (update(change) !== false) after.current = held.then;
    onClose();
  };
  const setOwn = (own: OwnEdit) => {
    if (update(own.change) !== false) after.current = held.then;
    onClose();
  };
  const show = (definition: string, revision: string) => {
    const inForm = !!asker.current?.closest('form');
    return () => { if (inForm) appliedAlone(); onRevised?.(definition, revision); };
  };
  const working = held.released.map((x) => inWork(x));
  const ready = refused && working.every((x) => x?.content);
  const has = ready && working.every((x) => x!.has);
  const [inThere, them] = [list(working.flatMap((x) => (x ? [x.revision.label] : []))), working.length === 1 ? 'it' : 'them'];
  const users = [...new Set(working.flatMap((x) => (x ? reachOf(held.before, x.revision.id).installations : [])))].map((id) => deviceName(held.before, id));
  const replaced = [...new Set(working.flatMap((x) => x?.replaced ?? []))];
  const newer = held.released.flatMap((x) => { const r = newerThan(x); return r ? [r.label] : []; });
  const changeWorking = () => {
    const then = show(held.released[0].definition.id, working[0]!.revision.id);
    if (has) { after.current = then; return onClose(); }
    const change = intoWorking(held.released, held.after);
    const { problems } = records.edit(held.from, change).result;
    if (problems.length) return setFailed(problems);
    onClose();
    const into: Change = (p) => records.edit(p, change).project;
    // Nobody is reached where nobody has it, so there is nothing to look over first.
    if (users.length) gated(into, then);
    else if (update(into) !== false) after.current = then;
  };
  const revise = () => {
    let result: Edited | undefined;
    update((p) => { const done = records.edit(p, intoNewRevisions(held.released, held.after)); result = done.result; return done.project; });
    if (result!.problems.length) return setFailed(result!.problems);
    const made = result!.design.definitions.find((x) => x.id === held.released[0].definition.id)!;
    after.current = show(made.id, made.revisions[made.revisions.length - 1].id);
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
          ? ready
            ? (
              <>
                <p>Nothing was changed. {has ? `${inThere} is in work and has this change already.` : `${inThere} ${working.length === 1 ? 'is' : 'are'} in work, and can take the change.`} {users.length ? `${list(users)} ${users.length === 1 ? 'has' : 'have'} ${them} already${has ? '' : ` and ${users.length === 1 ? 'changes' : 'change'} too, after a preview`}.` : `No LRU has ${them} yet.`}{replaced.length > 0 && !has && ` ${inThere} has another ${list(replaced)}, which your edit replaces.`}</p>
                <p>{has ? 'You can also make' : 'Or make'} {changes.length === 1 ? 'a new revision' : 'new revisions'}, {list(changes.map(labelFor))}, from {list(changes.map((x) => x.before.label))}. {changes.length === 1 ? 'It' : 'They'} would not have what is new in {inThere}.</p>
              </>
            )
            : <p>Nothing was changed. What the edit changes in {names} can go into {changes.length === 1 ? 'a new revision' : 'new revisions'}: {list(changes.map((x) => `${x.before.name} ${labelFor(x)}`))}. Nothing else of the edit is made, and no LRU uses {changes.length === 1 ? 'the new revision' : 'the new revisions'} until it is moved there.{newer.length > 0 && ` ${changes.length === 1 ? 'It' : 'They'} would not have what is new in ${list(newer)}.`}</p>
          : <><AlsoExpected cases={expected} refuse={refuse} /><SharedReach before={held.before} after={held.after} revisionIds={ids} outcome={outcome} projects={{ from: held.from, to: held.to }} /></>}
        {refused && working.map((x) => x?.why && <p key={x.revision.id}>{x.revision.label} is in work, but cannot take the change: {x.why}. To have both in {x.revision.label}, upgrade an LRU to it, and make the change at the message of that LRU.</p>)}
        {refused && held.own && <p>The description of {held.own.lru} lets it have its own {held.own.what}. The other LRUs then stay as they are.</p>}
        <Problems title="Nothing was changed" problems={failed} />
        <div className="row">
          <Editing>{ready && <button type="button" className="btn primary" onClick={changeWorking}>{has ? `Open ${inThere}` : `Change ${inThere}, which ${working.length === 1 ? 'is' : 'are'} in work`}</button>}
          {refused
            ? <button type="button" className={ready ? 'btn' : 'btn primary'} onClick={revise}>{changes.length === 1 ? `Make revision ${labelFor(changes[0])} with this change` : 'Make new revisions with this change'}</button>
            : <>{expected.length > 0 && <button type="button" className="btn primary" onClick={copyForSender}>{OWN_COPY}</button>}<button type="button" className={expected.length ? 'btn' : 'btn primary'} disabled={outcome.state === 'pending'} onClick={apply}>{changeAll(held.after, ids)}</button></>}</Editing>
          {refused && held.own && (held.own.onPage
            ? <Go className="btn" to="devices" param={held.own.lru} target={{ show: 'published' }} comeBack={{ label: 'the message' }} onClick={onClose}>Set it on {held.own.lru}</Go>
            : <Editing><button type="button" className="btn" onClick={() => setOwn(held.own!)}>Set for {held.own.lru}</button></Editing>)}
          <button type="button" className="btn" onClick={onClose}>{refused ? 'Close' : 'Back'}</button>
        </div>
      </div>
    </dialog>
  );
}
