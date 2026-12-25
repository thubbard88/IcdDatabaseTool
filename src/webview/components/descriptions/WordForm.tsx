import { useState } from 'react';
import { enterWord, wordEdit, type WordDraft } from '../../lib/descriptions/entry';
import { emptyForm, isNumeric } from '../../lib/newSignal';
import { EntryForm, firstMessage, type EntryProps } from './EntryForm';
import { Field } from './Field';
import { SignalChoice } from './SignalChoice';
import { Editing } from '../readOnly/Editing';

/** One word on a port, as the specification lists it, with the signal in it and the message it belongs to. */
export function WordForm(props: EntryProps) {
  const { view, place } = props;
  const { project } = view;
  const [x, setX] = useState<WordDraft>(() => ({ label: '', rate: '', sdi: '', ssm: '', first: '', last: '', scale: '', signal: { id: '', form: emptyForm(), values: '' }, message: firstMessage(props), ...props.copy?.word }));
  const set = (change: Partial<WordDraft>) => setX((y) => ({ ...y, ...change }));
  const signal = x.signal.id ? project.signals.find((s) => s.id === x.signal.id) : undefined;
  const numeric = isNumeric(signal?.type ?? x.signal.form.type);
  return (
    <EntryForm
      {...props} title={`Add a word on ${place.port.id}`} note={`${place.port.protocol}. Start from the word, as the specification lists it.`}
      about="word" what={`label ${x.label.trim()}`} typed={x} pick={x.message} onPick={(message) => set({ message })}
      check={(design, newId) => enterWord(project, design, place, x, newId)} edit={() => wordEdit(project, place, x)}
      footnote={x.signal.id ? '' : ` The new signal takes its rate${numeric ? ' and resolution' : ''} from the word.`}
    >
      {(problems) => <>
        <Editing><div className="entry-fields">
          <Field label="Label, octal" problem={problems.label}>{(about) => <input {...about} autoFocus className="mono" placeholder="206" value={x.label} onChange={(e) => set({ label: e.target.value })} />}</Field>
          <Field label="Rate (Hz)" problem={problems.rate}>{(about) => <input {...about} inputMode="decimal" value={x.rate} onChange={(e) => set({ rate: e.target.value })} />}</Field>
          <Field label="SDI, bits 9–10" problem={problems.sdi}>{(about) => <input {...about} placeholder="00 = all receivers" value={x.sdi} onChange={(e) => set({ sdi: e.target.value })} />}</Field>
          <Field label="SSM, bits 30–31" problem={problems.ssm}>{(about) => <input {...about} placeholder={numeric ? '11 = normal operation' : '00 = normal operation'} value={x.ssm} onChange={(e) => set({ ssm: e.target.value })} />}</Field>
          <Field label="First data bit" problem={problems.first}>{(about) => <input {...about} inputMode="numeric" placeholder="11" value={x.first} onChange={(e) => set({ first: e.target.value })} />}</Field>
          {!numeric && <Field label="Last data bit" problem={problems.last}>{(about) => <input {...about} inputMode="numeric" placeholder="The first" value={x.last} onChange={(e) => set({ last: e.target.value })} />}</Field>}
          {numeric && <Field label="Scale, per count" problem={problems.scale}>{(about) => <input {...about} inputMode="decimal" placeholder={signal?.resolution ?? ''} value={x.scale} onChange={(e) => set({ scale: e.target.value })} />}</Field>}
        </div></Editing>
        <p className="muted">{numeric ? 'Encoding BNR: the data ends at bit 28, and bit 29 is the sign.' : 'Encoding discrete: bool and enum signals can share a word.'}</p>
        <SignalChoice view={view} wire={{
          at: `word, label ${x.label.trim()}`, bits: x.first.trim() ? (numeric ? `bits ${x.first.trim()}–28 and sign bit 29` : `bits ${x.first.trim()}–${x.last.trim() || x.first.trim()}`) : '',
          scale: numeric ? x.scale.trim() || signal?.resolution || '' : '', offset: '', rate: x.rate.trim(),
          other: [x.sdi.trim() && `SDI ${x.sdi.trim()}`, x.ssm.trim() && `SSM ${x.ssm.trim()}`].filter(Boolean).join(', '),
        }} value={x.signal} problems={problems} onChange={(y) => set({ signal: y })} />
      </>}
    </EntryForm>
  );
}
