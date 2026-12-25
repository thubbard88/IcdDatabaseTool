import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { created, enterWord, wordEdit, type Place, type WordDraft } from '../../lib/descriptions/entry';
import { NEW_SUBSYSTEM } from '../../lib/editMessage';
import { trialIds } from '../../lib/instances/sharedEdit';
import type { Edited } from '../../lib/instances/types';
import { definitionRevision, interfaceRevision } from '../../lib/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { emptyForm, isNumeric } from '../../lib/newSignal';
import { applied } from '../../lib/openEdits';
import { Problems } from '../instances/Revisions';
import { SharedEdit } from '../instances/SharedEdit';
import { useChanged, useUnapplied } from '../Unapplied';
import { Field } from './Field';
import { SignalChoice } from './SignalChoice';

/** The key of the forms by which a word or a frame is entered. */
export const ENTRY_EDIT = 'description/entry';

/** What was applied: the output of the message, so that the next word can go into it, and whether another follows. */
export interface Added { output: string; another: boolean; said: string }

/** One word on a port, as the specification lists it, with the signal in it and the message it belongs to. */
export function WordForm({ view, place, message, onAdded, onClose }: {
  view: InstanceView; place: Place;
  /** InterfaceOutput.id to begin with: the message of the word before. */
  message?: string;
  onAdded: (x: Added) => void; onClose: () => void;
}) {
  const { design: d, project } = view;
  const r = place.revisionId ? interfaceRevision(d, place.revisionId) : undefined;
  const outputs = r?.outputs ?? [];
  const here = outputs.filter((o) => o.ports.includes(place.port.id));
  const [x, setX] = useState<WordDraft>(() => ({
    label: '', rate: '', sdi: '', ssm: '', first: '', last: '', scale: '',
    signal: { id: '', form: emptyForm(), values: '' },
    message: { output: message ?? (here.length === 1 ? here[0].id : ''), name: '', subsystem: project.subsystems.length === 1 ? project.subsystems[0].id : project.subsystems.length ? '' : NEW_SUBSYSTEM, newSubsystem: '' },
  }));
  const [tried, setTried] = useState(0);
  const [another, setAnother] = useState(false);
  const [preview, setPreview] = useState<ReturnType<typeof wordEdit>>();
  const [failed, setFailed] = useState<string[]>([]);
  const form = useRef<HTMLFormElement>(null);
  const title = `Add a word on ${place.port.id}`;
  useUnapplied('description/entry', title, useChanged(x));
  const set = (change: Partial<WordDraft>) => { setPreview(undefined); setFailed([]); setX((y) => ({ ...y, ...change })); };
  const setMessage = (change: Partial<WordDraft['message']>) => set({ message: { ...x.message, ...change } });
  const now = useMemo(() => enterWord(project, d, place, x, trialIds()), [project, d, place.type, place.port, place.revisionId, x]);
  const problems = tried ? now.problems : {};
  const list = now.result.problems.length ? [] : created(d, now.result.design);
  const signal = x.signal.id ? project.signals.find((s) => s.id === x.signal.id) : undefined;
  const numeric = isNumeric(signal?.type ?? x.signal.form.type);
  const installed = d.devices.filter((y) => y.interfaceRevision !== undefined && y.interfaceRevision === place.revisionId).length;
  // The first box that is wrong takes the focus, once it is marked.
  useEffect(() => { if (tried) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [tried]);

  const done = (result: Edited, next: boolean) => {
    applied(ENTRY_EDIT);
    const after = result.design.interfaces.flatMap((i) => i.revisions).flatMap((y) => y.outputs);
    const output = x.message.output || after.find((o) => !outputs.some((y) => y.id === o.id) && definitionRevision(result.design, o.definition)?.name === x.message.name.trim())?.id || '';
    onAdded({ output, another: next, said: `Added label ${x.label.trim()} on ${place.port.id}. Undo takes it back.` });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    // Enter in a box is Save.
    const next = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'another';
    setTried((n) => n + 1);
    setAnother(next);
    if (Object.keys(now.problems).length || now.result.problems.length) return;
    const edit = wordEdit(project, place, x);
    if (installed) return setPreview(() => edit);
    const result = view.run(edit);
    setFailed(result.problems);
    if (!result.problems.length) done(result, next);
  };
  return (
    <form ref={form} className="panel stack entry" aria-label={title} noValidate onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onClose(); }}>
      <div className="panel-head"><h2>{title}</h2><span className="note">{place.port.protocol}. Start from the word, as the specification lists it.</span></div>
      <div className="entry-fields">
        <Field label="Label, octal" problem={problems.label}>{(about) => <input {...about} autoFocus className="mono" placeholder="206" value={x.label} onChange={(e) => set({ label: e.target.value })} />}</Field>
        <Field label="Rate (Hz)" problem={problems.rate}>{(about) => <input {...about} inputMode="decimal" value={x.rate} onChange={(e) => set({ rate: e.target.value })} />}</Field>
        <Field label="SDI, bits 9–10" problem={problems.sdi}>{(about) => <input {...about} placeholder="00 = all receivers" value={x.sdi} onChange={(e) => set({ sdi: e.target.value })} />}</Field>
        <Field label="SSM, bits 30–31" problem={problems.ssm}>{(about) => <input {...about} placeholder={numeric ? '11 = normal operation' : '00 = normal operation'} value={x.ssm} onChange={(e) => set({ ssm: e.target.value })} />}</Field>
        <Field label="First data bit" problem={problems.first}>{(about) => <input {...about} inputMode="numeric" placeholder="11" value={x.first} onChange={(e) => set({ first: e.target.value })} />}</Field>
        {!numeric && <Field label="Last data bit" problem={problems.last}>{(about) => <input {...about} inputMode="numeric" placeholder="The first" value={x.last} onChange={(e) => set({ last: e.target.value })} />}</Field>}
        {numeric && <Field label="Scale, per count" problem={problems.scale}>{(about) => <input {...about} inputMode="decimal" placeholder={signal?.resolution ?? ''} value={x.scale} onChange={(e) => set({ scale: e.target.value })} />}</Field>}
      </div>
      <p className="muted">{numeric ? 'Encoding BNR: the data ends at bit 28, and bit 29 is the sign.' : 'Encoding discrete: bool and enum signals can share a word.'}</p>
      <SignalChoice signals={project.signals} value={x.signal} problems={problems} onChange={(y) => set({ signal: y })} />
      <div className="entry-fields">
        <Field label="Message it belongs to" problem={problems.message}>
          {(about) => (
            <select {...about} value={x.message.output} onChange={(e) => setMessage({ output: e.target.value })}>
              <option value="">New message</option>
              {outputs.map((o) => <option key={o.id} value={o.id}>{definitionRevision(d, o.definition)?.name ?? o.definition}</option>)}
            </select>
          )}
        </Field>
        {!x.message.output && <>
          <Field label="Name of the new message" problem={problems.messageName}>{(about) => <input {...about} value={x.message.name} onChange={(e) => setMessage({ name: e.target.value })} />}</Field>
          {project.subsystems.length > 0 && (
            <Field label="Subsystem" problem={problems.subsystem}>
              {(about) => (
                <select {...about} value={x.message.subsystem} onChange={(e) => setMessage({ subsystem: e.target.value })}>
                  <option value="">Choose a subsystem</option>
                  {project.subsystems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  <option value={NEW_SUBSYSTEM}>New subsystem</option>
                </select>
              )}
            </Field>
          )}
          {x.message.subsystem === NEW_SUBSYSTEM && <Field label="Name of the new subsystem" problem={problems.newSubsystem}>{(about) => <input {...about} value={x.message.newSubsystem} onChange={(e) => setMessage({ newSubsystem: e.target.value })} />}</Field>}
        </>}
      </div>
      {problems.word && <p className="error" role="alert">{problems.word}</p>}
      <div className="entry-preview" role="region" aria-label="What will be created">
        {list.length ? <><p><strong>Will be created:</strong></p><ul>{list.map((y) => <li key={y}>{y}</li>)}</ul></> : <p className="muted">What will be created is listed here once the word is complete.</p>}
        <p className="muted">Nothing is put on a bus.{!x.signal.id && ` The new signal takes its rate${numeric ? ' and resolution' : ''} from the word.`}</p>
      </div>
      {preview && place.revisionId && <SharedEdit view={view} revisionId={place.revisionId} edit={preview} onCancel={() => setPreview(undefined)} onApplied={(result) => done(result, another)} />}
      <Problems title="Nothing was changed" problems={failed} />
      <div className="row">
        <button type="submit" className="btn primary">Save</button>
        <button type="submit" className="btn" value="another">Save and add another</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
