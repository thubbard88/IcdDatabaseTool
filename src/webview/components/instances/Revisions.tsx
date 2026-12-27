import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { AnyRevision } from '../../../core/instances/edit';
import { nextLabel } from '../../../core/instances/labels';
import { release, releaseProblems, removeRevision, reviseFrom, revisionUses } from '../../../core/instances/revisions';
import type { Edited, InstanceDesign, InterfaceDefinition, MessageDefinition } from '../../../core/instances/types';
import type { InstanceView } from '../../lib/instances/view';
import { cleanName } from '../../../core/people';
import { list, plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import { UntilChecked } from '../UntilChecked';
import { leaving } from '../../lib/openEdits';
import { Ask } from '../logical/Ask';
import { NameField, useYourName } from '../YourName';
import './instances.css';
import '../narrowRows.css';
import { useUnapplied } from '../Unapplied';
import { localDay } from '../../../core/day';
import { Editing, useNoRelease } from '../readOnly/Editing';
import { useDone } from '../useDone';

/** Working or released, by whom and when. */
export function RevisionState({ revision: r }: { revision: AnyRevision }) {
  return r.state === 'working' ? <span className="warn">Working</span>
    : <><span className="ok">Released</span>{r.released && <span className="muted"> by {r.released.by}, {localDay(r.released.date)}</span>}</>;
}

/** Why something was not done. */
export function Problems({ title, problems }: { title: string; problems: string[] }) {
  return problems.length > 0 && (
    <div className="callout warn edit-ask" role="alert">
      <h3>{title}</h3>
      <ul className="edit-list">{problems.map((x) => <li key={x}>{x}</li>)}</ul>
    </div>
  );
}

type Open = { what: 'release' | 'revise' | 'remove'; id: string };

/** The revisions of a message definition or an interface, with what can be done with each. */
export function Revisions({ view, owner, selected, onSelect, onEdit, onGone, uses, actions, releaseWith = release, problemsOf = releaseProblems, releaseNote }: {
  view: InstanceView;
  owner: MessageDefinition | InterfaceDefinition;
  /** Revision.id */
  selected?: string;
  onSelect: (id: string) => void;
  /** Offered for a working revision. */
  onEdit?: (id: string) => void;
  /** The last revision was removed, and the record with it. */
  onGone?: () => void;
  /** Who uses a revision. Otherwise only how many do. */
  uses?: (r: AnyRevision) => ReactNode;
  /** More buttons for a revision. */
  actions?: (r: AnyRevision) => ReactNode;
  /** An interface can take the definitions it names along. These three then say so. */
  releaseWith?: (d: InstanceDesign, id: string, by: string, date: string) => Edited;
  problemsOf?: (d: InstanceDesign, id: string) => string[];
  releaseNote?: (r: AnyRevision) => ReactNode;
}) {
  const [open, setOpen] = useState<Open>();
  const [failed, setFailed] = useState<string[]>([]);
  const [said, setSaid] = useDone();
  const [notReleased, setNotReleased] = useState<string[]>([]);
  const asker = useRef<HTMLElement | null>(null);
  const line = useRef<HTMLParagraphElement>(null);
  const revisions: AnyRevision[] = owner.revisions;
  const at = revisions.find((r) => r.id === open?.id);
  const ask = (what: Open['what'], id: string, from: HTMLElement) => {
    leaving(() => {
      asker.current = from;
      setSaid('');
      setFailed([]);
      setNotReleased([]);
      setOpen(open?.what === what && open.id === id ? undefined : { what, id });
    }, 'release', 'revision');
  };
  const close = () => { setOpen(undefined); setFailed([]); setNotReleased([]); asker.current?.focus(); };
  const releaseNow = (id: string, by: string) => {
    setSaid('');
    setFailed([]);
    setNotReleased([]);
    view.release((d) => releaseWith(d, id, by, new Date().toISOString()), (how) => {
      if (!how.ok) return setNotReleased(how.problems);
      setOpen((x) => (x?.what === 'release' && x.id === id ? undefined : x));
      setSaid(`Released ${list(how.names)}, and saved.`);
      line.current?.focus();
    });
  };
  /** Carries out an edit. What stands in the way is shown, and the form stays. */
  const run = (edit: Parameters<InstanceView['run']>[0], text: string): Edited | undefined => {
    const done = view.run(edit);
    setFailed(done.problems);
    if (done.problems.length) return undefined;
    setOpen(undefined);
    setSaid(text);
    line.current?.focus();
    return done;
  };

  return (
    <div className="stack">
      <p ref={line} tabIndex={-1} aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}</p>
      <div className="nr">
        <table className="t" role="table" aria-label="Revisions">
          <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Revision</th><th scope="col" role="columnheader">State</th><th scope="col" role="columnheader">Used by</th><th scope="col" role="columnheader"><span className="sr-only">Change</span></th></tr></thead>
          <tbody role="rowgroup">
            {revisions.map((r) => {
              const from = revisions.find((x) => x.id === r.basedOn);
              const button = (what: Open['what'], label: string, name = label, look = 'btn') => (
                <button type="button" className={look} aria-label={`${name} ${r.label}`} aria-expanded={open?.what === what && open.id === r.id} onClick={(e) => ask(what, r.id, e.currentTarget)}>{label}</button>
              );
              const count = uses ? 0 : revisionUses(view.design, r.id).length;
              return (
                <tr key={r.id} role="row" className={r.id === selected ? 'selected' : undefined}>
                  <th scope="row" role="rowheader" className="nr-name">
                    <button type="button" className="btn" aria-pressed={r.id === selected} title={r.id} onClick={() => onSelect(r.id)}>{r.label}</button>
                    {r.basedOn && <span className="muted"> from {from?.label ?? r.basedOn}</span>}
                  </th>
                  <td role="cell" className="nr-state">
                    <RevisionState revision={r} />
                    {/* Final, so it stands with the state it ends and not among the edits. */}
                    <Editing>{r.state === 'working' && <div>{button('release', `Release revision ${r.label}`, 'Release revision', 'sig-link')}</div>}</Editing>
                  </td>
                  <td role="cell"><span className="nr-label" aria-hidden="true">Used by </span>{uses ? uses(r) : count ? plural(count, 'record') : <span className="muted">Not used</span>}</td>
                  <td role="cell">
                    <div className="row">
                      {r.state === 'working' ? (
                        <>
                          <Editing>{onEdit && <button type="button" className="btn" aria-label={`Edit ${r.label}`} onClick={() => onEdit(r.id)}>Edit</button>}</Editing>
                          {actions?.(r)}
                          <Editing>{button('remove', 'Remove')}</Editing>
                        </>
                      ) : <><Editing>{button('revise', 'New revision', 'New revision from')}</Editing>{actions?.(r)}</>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted rev-note">A working revision can be edited, and is removed only when nothing uses it. A released one is never changed or removed. To change something, make a new revision from it.</p>
      {at && open?.what === 'release' && (
        <ReleaseForm
          key={at.id} revision={at} problems={problemsOf(view.design, at.id)} note={releaseNote?.(at)} failed={notReleased} onCancel={close}
          onRelease={(by) => releaseNow(at.id, by)}
        />
      )}
      {at && open?.what === 'revise' && (
        <ReviseForm
          key={at.id} from={at} first={nextLabel(revisions, at.label)} onCancel={close}
          onMake={(label) => {
            const done = run((d, newId) => reviseFrom(d, at.id, label, newId), `Made revision ${label} from ${at.label}. Nothing uses it yet.`);
            const mine = done && [...done.design.definitions, ...done.design.interfaces].find((x) => x.id === owner.id);
            if (mine) onSelect(mine.revisions[mine.revisions.length - 1].id);
          }}
        />
      )}
      {at && open?.what === 'remove' && (revisionUses(view.design, at.id).length ? (
        <>
          <Problems title={`${at.name} ${at.label} cannot be removed while something uses it`} problems={revisionUses(view.design, at.id)} />
          <div className="row"><button type="button" className="btn" autoFocus onClick={close}>Close</button></div>
        </>
      ) : (
        <Ask
          title={`Remove ${at.name} ${at.label}?`} action="Remove" onCancel={close}
          onDo={() => {
            if (!run((d) => removeRevision(d, at.id), `Removed ${at.name} ${at.label}.`)) return;
            const left = revisions.filter((r) => r.id !== at.id);
            if (!left.length) onGone?.();
            else if (selected === at.id) onSelect(left[left.length - 1].id);
          }}
        >
          <p>Nothing uses it.{revisions.length === 1 && ` It is the only revision, so ${at.name} goes with it.`}</p>
        </Ask>
      ))}
      <Problems title="Nothing was changed" problems={failed} />
    </div>
  );
}

export function ReleaseForm({ revision: r, problems, note, failed, onRelease, onCancel }: { revision: AnyRevision; problems: string[]; note?: ReactNode; failed: string[]; onRelease: (by: string) => void; onCancel: () => void }) {
  const you = useYourName();
  const { saving } = useProject();
  const held = useNoRelease();
  const [tried, setTried] = useState(false);
  useUnapplied('release', `Release ${r.name} ${r.label}`, !you.known && you.typed !== '');
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLElement>('input:not([readonly]), button')?.focus(); }, []);
  const go = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    // The name is what is missing, so the keyboard goes where it is typed.
    if (you.problem) return void box.current?.querySelector<HTMLInputElement>('input')?.focus();
    you.remember();
    onRelease(cleanName(you.name));
  };
  return (
    <form ref={box} className="callout edit-ask" aria-label={`Release ${r.name} ${r.label}`} noValidate onSubmit={go} onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onCancel(); }}>
      <h3>Release {r.name} {r.label}</h3>
      {problems.length ? <Problems title="It cannot be released yet" problems={problems} /> : (
        <>
          <p>Its content is then final. Every LRU that uses it stays on it. Confirming saves the project at once, with every unsaved edit in it. A release cannot be undone.</p>
          {note}
          {held && <p className="warn">{held}</p>}
          <Editing><div className="row"><NameField label="Released by" you={you} /></div></Editing>
          {tried && you.problem && <p className="error" role="alert">{you.problem}</p>}
          {failed.map((x) => <p key={x} className="error" role="alert">{x}</p>)}
        </>
      )}
      <div className="row">
        {!problems.length && <UntilChecked><button type="submit" className="btn primary" disabled={saving || !!held} title={held}>Confirm release</button></UntilChecked>}
        <button type="button" className="btn" onClick={onCancel}>{problems.length ? 'Close' : 'Cancel'}</button>
      </div>
    </form>
  );
}

function ReviseForm({ from, first, onMake, onCancel }: { from: AnyRevision; first: string; onMake: (label: string) => void; onCancel: () => void }) {
  const [label, setLabel] = useState(first);
  useUnapplied('revision', `New revision from ${from.label}`, label !== first);
  return (
    <form
      className="callout edit-ask" aria-label={`New revision from ${from.label}`} onSubmit={(e) => { e.preventDefault(); if (label.trim()) onMake(label.trim()); }}
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onCancel(); }}
    >
      <h3>New revision from {from.name} {from.label}</h3>
      <p>It starts as a copy that can be edited. No LRU moves to it by itself.</p>
      <Editing><label className="field"><span>Label of the new revision</span><input type="text" autoFocus autoComplete="off" value={label} onChange={(e) => setLabel(e.target.value)} /></label></Editing>
      <div className="row">
        <Editing><button type="submit" className="btn primary" disabled={!label.trim()}>Make revision</button></Editing>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
