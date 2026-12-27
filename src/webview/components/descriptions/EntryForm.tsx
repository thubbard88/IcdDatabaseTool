import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { unedited } from '../../lib/savedAs';
import { reachedBy, type Packed } from '../../lib/descriptions/repack';
import { created, type MessagePick, type WordDraft } from '../../lib/descriptions/entry';
import type { Place } from '../../../core/descriptions/waiting';
import type { FrameDraft } from '../../lib/descriptions/frameEntry';
import { alsoExpected } from '../../../core/expected/ownCopy';
import { carriersAfter, carriersOf } from '../../../core/expected/carriers';
import { NEW_SUBSYSTEM } from '../../../core/editMessage';
import { trialIds } from '../../../core/instances/sharedEdit';
import type { Edited, InstanceDesign, NewId } from '../../../core/instances/types';
import { definitionRevision } from '../../../core/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import type { Problems as FieldProblems } from '../../../core/newSignal';
import { applied } from '../../lib/openEdits';
import { Problems } from '../instances/Revisions';
import { SharedEdit } from '../instances/SharedEdit';
import { useChanged, useUnapplied } from '../Unapplied';
import { MessageFields } from './MessageFields';
import { Editing } from '../readOnly/Editing';

/** The key of the forms by which a word or a frame is entered. */
export const ENTRY_EDIT = 'description/entry';

/** What was applied: the output of the message, so that the next one can go into it, and whether another follows. */
export interface Added { output: string; another: boolean; said: string; keep?: Kept; /** The design with the edit. */ design: InstanceDesign }
export interface Kept { word?: Partial<WordDraft>; /** Whether that word held a number, which decides what its SSM means. */ numeric?: boolean; frame?: Partial<FrameDraft> }

/** The same fields put to another use: another title, another button, and another edit for what is typed. */
export interface EntryAs<T> {
  title?: string; note?: string;
  /** The text of the button that applies. With it there is no "Apply and add another". */
  save?: string;
  enter?: (d: InstanceDesign, newId: NewId, typed: T) => { problems: FieldProblems; result: Edited };
}

export interface EntryProps {
  view: InstanceView; place: Place;
  /** InterfaceOutput.id to begin with: the message of the one before. */
  message?: string;
  /** What the form before had that the next one keeps (Apply and add another). */
  keep?: Kept;
  /** What a duplicate or a change begins with, and what is said of it. */
  copy?: { word?: Partial<WordDraft>; frame?: Partial<FrameDraft>; note?: string };
  /** The word or frame that is changed. Its message stays, and nothing is created. */
  edits?: Packed;
  onAdded: (x: Added) => void; onClose: () => void;
  within?: Within;
  /** Before the fields and after them, where the form is of something that the unit expects. */
  head?: ReactNode; foot?: (problems: FieldProblems) => ReactNode;
}

/** Set where the fields are a part of a larger form that applies more than the entry. It says itself what will be created. */
export interface Within {
  /** What the one button says. */
  save: string;
  /** Why there is nothing to apply yet is told in `follows`. */
  blocked: boolean;
  /** Subsystem.id to begin with. */
  subsystem?: string;
  /** What follows from the entry. */
  follows: ReactNode;
  /** Told the edit of what is typed whenever that is complete, and undefined while it is not. Has to stay the same function. */
  onTyped: (edit: ((d: InstanceDesign, newId: NewId) => Edited) | undefined) => void;
}

/** The message to begin with: the one before, else the only one that goes through the port. */
export function firstMessage({ view: { design: d, project }, place, message, within }: Pick<EntryProps, 'view' | 'place' | 'message' | 'within'>): MessagePick {
  const here = place.revisionId ? carriersOf(d, place).filter((o) => o.ports.includes(place.port.id)) : [];
  return {
    output: message ?? (here.length === 1 ? here[0].id : ''), name: '', newSubsystem: '',
    subsystem: within?.subsystem ?? (project.subsystems.length === 1 ? project.subsystems[0].id : project.subsystems.length ? '' : NEW_SUBSYSTEM),
  };
}

/**
 * What the forms of a word and of a frame have in common: the message, the list of what will be created, and the three
 * buttons. The list is read from the very edit that is applied.
 */
export function EntryForm({ view, place, copy, edits, onAdded, onClose, within, head, foot, title: sends, note: said, what, pick, onPick, typed, check, edit: make, about, footnote, save, keep, children }: EntryProps & {
  title: string; note: string;
  /** Text of the button in place of "Apply". */
  save?: string;
  /** "label 206", "frame 0x18F" */
  what: string;
  pick: MessagePick; onPick: (x: MessagePick) => void;
  /** Everything typed. A change of it takes back a preview and a failure. */
  typed: unknown;
  check: (d: InstanceDesign, newId: NewId) => { problems: FieldProblems; result: Edited };
  /** The edit for what is typed now. */
  edit: () => (d: InstanceDesign, newId: NewId) => Edited;
  /** "word", "frame" */
  about: string;
  footnote: string;
  children: (problems: FieldProblems) => ReactNode;
}) {
  const { design: d, project } = view;
  const outputs = carriersOf(d, place);
  const { expects } = place;
  const title = expects ? `Enter what it expects on ${place.port.id}` : sends;
  const note = expects ? 'As its specification says. Nobody has to send it yet.' : said;
  const [tried, setTried] = useState(0);
  const [preview, setPreview] = useState<{ of: string; at: typeof project; edit: ReturnType<typeof make>; another: boolean }>();
  const [failed, setFailed] = useState<{ of: string; why: string[] }>();
  const form = useRef<HTMLFormElement>(null);
  const now = JSON.stringify([typed, expects]);
  const changed = useChanged([typed, expects]);
  useUnapplied('description/entry', title, changed);
  const tryOut = useMemo(() => check(d, trialIds()), [project, d, place.type, place.port, place.revisionId, now]);
  const problems = tried ? tryOut.problems : {};
  const complete = !Object.keys(tryOut.problems).length && !tryOut.result.problems.length;
  const onTyped = within?.onTyped;
  useEffect(() => { onTyped?.(complete ? make() : undefined); }, [onTyped, tryOut]);
  const list = tryOut.result.problems.length ? [] : created(d, tryOut.result.design);
  const installed = d.devices.some((y) => y.interfaceRevision !== undefined && y.interfaceRevision === place.revisionId);
  /** The revision whose change is looked over first. */
  const reached = !complete ? undefined : edits ? reachedBy(d, tryOut.result.design, edits) : installed || alsoExpected(d, tryOut.result.design).length ? place.revisionId : undefined;
  /** The boxes that are wrong, as the line at Apply names them. */
  const [open, setOpen] = useState<{ name: string; box: HTMLElement }[]>([]);
  useLayoutEffect(() => {
    const boxes = tried ? [...(form.current?.querySelectorAll<HTMLElement>('[aria-invalid="true"]') ?? [])] : [];
    const next = boxes.map((box) => {
      const row = box.closest('.entry-row');
      const of = row && [...form.current!.querySelectorAll('.entry-row')].indexOf(row) + 1;
      return { name: `${box.closest('label')?.querySelector('span')?.textContent ?? 'A box'}${of ? ` of signal ${of}` : ''}`, box };
    });
    if (next.length !== open.length || next.some((x, i) => x.box !== open[i].box || x.name !== open[i].name)) setOpen(next);
  });
  // What no box stands for.
  const other = tried && !open.length ? problems.word ?? problems.frame ?? tryOut.result.problems.join(' ') : '';
  // The first box that is wrong takes the focus, once it is marked.
  useEffect(() => { if (tried) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [tried]);

  const done = (result: Edited, another: boolean) => {
    applied(ENTRY_EDIT);
    const after = carriersAfter(result.design, place);
    // A message that waited for a description, or a new one, is a new output, which is known by its name.
    const name = pick.output ? definitionRevision(d, pick.output)?.name : pick.name.trim();
    const output = after.find((o) => o.id === pick.output)?.id ?? after.find((o) => !outputs.some((y) => y.id === o.id) && definitionRevision(result.design, o.definition)?.name === name)?.id ?? '';
    onAdded({ output, another, design: result.design, said: `${edits ? 'Changed' : 'Added'} ${what} on ${place.port.id}. Undo takes it back.`, ...(another ? { keep } : {}) });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (edits && !changed) return onClose();
    // Enter in a box is Apply.
    const another = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'another';
    setTried((n) => n + 1);
    if (Object.keys(tryOut.problems).length || tryOut.result.problems.length) return;
    const edit = make();
    if (reached !== undefined) return setPreview({ of: now, at: project, edit, another });
    const result = view.run(edit);
    setFailed({ of: now, why: result.problems });
    if (!result.problems.length) done(result, another);
  };
  return (
    <form ref={form} className={within ? 'stack' : 'panel stack entry'} aria-label={title} noValidate onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onClose(); }}>
      {!within && <div className="panel-head"><h2>{title}</h2><span className="note">{note}</span></div>}
      {copy?.note && <p className="callout">{copy.note}</p>}
      {head}
      {children(problems)}
      {!edits && <MessageFields view={view} place={place} pick={pick} problems={problems} onChange={onPick} onlyNew={!!within} />}
      {foot?.(problems)}
      {(problems.word || problems.frame) && <p className="error" role="alert">{problems.word ?? problems.frame}</p>}
      {within ? within.follows : !edits && <div className="entry-preview" role="region" aria-label="What will be created">
        {list.length ? <><p><strong>Will be created:</strong></p><ul>{list.map((y) => <li key={y}>{y}</li>)}</ul></> : <p className="muted">What will be created is listed here once the {about} is complete.</p>}
        <p className="muted">Nothing is put on a bus.{footnote}</p>
      </div>}
      {/* A change of the project takes it back too: the edit was made for the signals that were there. */}
      {preview?.of === now && unedited(preview.at, project) && reached !== undefined && <SharedEdit view={view} revisionId={reached} edit={preview.edit} onCancel={() => setPreview(undefined)} onApplied={(result) => done(result, preview.another)} />}
      <Problems title="Nothing was changed" problems={failed?.of === now ? failed.why : []} />
      {(open.length > 0 || other) && (
        <p className="error" role="status">
          Not applied. {other || <>To mend: {open.map((x, i) => <Fragment key={i}>{i > 0 && ', '}<button type="button" className="sig-link" onClick={() => x.box.focus()}>{x.name}</button></Fragment>)}</>}
        </p>
      )}
      <div className="row">
        <Editing><button type="submit" className="btn primary" disabled={within?.blocked}>{within?.save ?? save ?? 'Apply'}</button>
        {!within && !save && <button type="submit" className="btn" value="another">Apply and add another</button>}</Editing>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
