import { useId, useState } from 'react';
import { enterWord, fullCode, joinedWord, SDI_USUAL, ssmUsual, wordEdit, type MessagePick, type Place, type WordDraft } from '../../lib/descriptions/entry';
import type { InstanceView } from '../../lib/instances/view';
import { emptyForm, isNumeric, type Problems } from '../../lib/newSignal';
import { EntryForm, firstMessage, type EntryAs, type EntryProps } from './EntryForm';
import { Field } from './Field';
import { unstatedText } from './Required';
import { SignalChoice } from './SignalChoice';
import { Editing } from '../readOnly/Editing';

export const emptyWord = (message: MessagePick, begin?: Partial<WordDraft>): WordDraft =>
  ({ label: '', rate: '', sdi: '', ssm: '', first: '', last: '', scale: '', signal: { id: '', form: emptyForm(), values: '' }, message, ...begin });

/** The boxes of one ARINC 429 word and of the signal in it. It has no form of its own, so that any form can hold it. */
export function WordFields({ view, place, value: x, onChange, problems }: { view: InstanceView; place: Place; value: WordDraft; onChange: (x: Partial<WordDraft>) => void; problems: Problems }) {
  const { project } = view;
  const signal = x.signal.id ? project.signals.find((s) => s.id === x.signal.id) : undefined;
  const numeric = isNumeric(signal?.type ?? x.signal.form.type);
  const lists = useId();
  /** A box for two bits and their meaning: the usual ones are offered, and others can be typed. */
  const code = (part: 'sdi' | 'ssm', label: string, usual: string[]) => (
    <Field label={label} problem={problems[part]} hint="Two bits = meaning">
      {(about) => <>
        <input {...about} list={lists + part} placeholder={usual[0]} value={x[part]} onChange={(e) => onChange({ [part]: e.target.value })} onBlur={(e) => { const full = fullCode(part, e.target.value, numeric); if (full !== e.target.value) onChange({ [part]: full }); }} />
        <datalist id={lists + part}>{usual.map((y) => <option key={y} value={y} />)}</datalist>
      </>}
    </Field>
  );
  return (
    <>
      <Editing><div className="entry-fields">
        <Field label="Label, octal" problem={problems.label}>{(about) => <input {...about} autoFocus className="mono" placeholder="206" value={x.label} onChange={(e) => onChange({ label: e.target.value })} />}</Field>
        <Field label="Rate (Hz)" problem={problems.rate}>{(about) => <input {...about} inputMode="decimal" value={x.rate} onChange={(e) => onChange({ rate: e.target.value })} />}</Field>
        {code('sdi', 'SDI, bits 9–10', SDI_USUAL)}
        {code('ssm', 'SSM, bits 30–31', ssmUsual(numeric))}
        <Field label="First data bit" problem={problems.first}>{(about) => <input {...about} inputMode="numeric" placeholder="11" value={x.first} onChange={(e) => onChange({ first: e.target.value })} />}</Field>
        {!numeric && <Field label="Last data bit" problem={problems.last}>{(about) => <input {...about} inputMode="numeric" placeholder="The first" value={x.last} onChange={(e) => onChange({ last: e.target.value })} />}</Field>}
        {numeric && <Field label="Scale, per count" problem={problems.scale}>{(about) => <input {...about} inputMode="decimal" placeholder={signal?.resolution ?? ''} value={x.scale} onChange={(e) => onChange({ scale: e.target.value })} />}</Field>}
      </div></Editing>
      <p className="muted">{numeric ? 'Encoding BNR: the data ends at bit 28, and bit 29 is the sign.' : 'Encoding discrete: bool and enum signals can share a word.'}</p>
      <SignalChoice view={view} place={place} message={x.message} wire={{
        at: `word, label ${x.label.trim()}`, bits: x.first.trim() ? (numeric ? `bits ${x.first.trim()}–28 and sign bit 29` : `bits ${x.first.trim()}–${x.last.trim() || x.first.trim()}`) : '',
        scale: numeric ? x.scale.trim() || signal?.resolution || '' : '', offset: '', rate: x.rate.trim(),
        other: [x.sdi.trim() && `SDI ${x.sdi.trim()}`, x.ssm.trim() && `SSM ${x.ssm.trim()}`].filter(Boolean).join(', '),
      }} value={x.signal} problems={problems} onChange={(y) => onChange({ signal: y })} />
    </>
  );
}

/** One word on a port, as the specification lists it, with the signal in it and the message it belongs to. */
export function WordForm(props: EntryProps & { as?: EntryAs<WordDraft> }) {
  const { view, place, as } = props;
  const { project } = view;
  const [typed, setX] = useState<WordDraft>(() => emptyWord(firstMessage(props), { ...props.keep?.word, ...props.copy?.word }));
  // SDI and SSM that were kept from the word before, and have not been touched since.
  const [kept, setKept] = useState(!!props.keep?.word);
  const set = (change: Partial<WordDraft>) => {
    if ('sdi' in change || 'ssm' in change) setKept(false);
    setX((y) => ({ ...y, ...change }));
  };
  // A word that is joined has its SDI and SSM already, so what was kept is taken out of the boxes.
  const x = kept && joinedWord(view.design, place, typed) ? { ...typed, sdi: '', ssm: '' } : typed;
  const enter = as?.enter;
  return (
    <EntryForm
      {...props} title={as?.title ?? `Add a word on ${place.port.id}`} note={as?.note ?? `${place.port.protocol}. Start from the word, as the specification lists it.`} save={as?.save}
      about="word" what={`label ${x.label.trim()}`} typed={x} pick={x.message} onPick={(message) => set({ message })}
      check={(design, newId) => (enter ? enter(design, newId, x) : enterWord(project, design, place, x, newId))}
      edit={() => (enter ? (design, newId) => enter(design, newId, x).result : wordEdit(project, place, x))}
      keep={{ word: { rate: x.rate, sdi: x.sdi, ssm: x.ssm } }}
      footnote={unstatedText(x.signal.id ? [] : [x.signal.form])}
    >
      {(problems) => <WordFields view={view} place={place} value={x} onChange={set} problems={problems} />}
    </EntryForm>
  );
}
