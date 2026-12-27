import { Fragment, useId, useState } from 'react';
import { enterWord, fullCode, joinedWord, keptSsm, SDI_USUAL, ssmUsual, wordEdit, type MessagePick, type WordDraft } from '../../lib/descriptions/entry';
import type { Place } from '../../../core/descriptions/waiting';
import type { InstanceView } from '../../lib/instances/view';
import { emptyForm, isNumeric, type Problems } from '../../../core/newSignal';
import { EntryForm, firstMessage, type EntryAs, type EntryProps } from './EntryForm';
import type { Project } from '../../../core/model/types';
import { Field } from './Field';
import { unstatedText } from './Required';
import { SignalChoice } from './SignalChoice';
import { Editing } from '../readOnly/Editing';

export const emptyWord = (message: MessagePick, begin?: Partial<WordDraft>): WordDraft =>
  ({ label: '', rate: '', sdi: '', ssm: '', first: '', last: '', scale: '', signal: { id: '', form: emptyForm(), values: '' }, message, ...begin });

/** Whether the word holds a number, which is sent as BNR. */
const isNumber = (p: Project, x: WordDraft) => isNumeric((x.signal.id ? p.signals.find((s) => s.id === x.signal.id)?.type : undefined) ?? x.signal.form.type);

/** The boxes of one ARINC 429 word and of the signal in it. It has no form of its own, so that any form can hold it. */
export function WordFields({ view, place, value: x, onChange, problems }: { view: InstanceView; place: Place; value: WordDraft; onChange: (x: Partial<WordDraft>) => void; problems: Problems }) {
  const { project } = view;
  const signal = x.signal.id ? project.signals.find((s) => s.id === x.signal.id) : undefined;
  const numeric = isNumber(project, x);
  const lists = useId();
  /** A box for two bits and their meaning: the usual ones are offered, and others can be typed. */
  const code = (part: 'sdi' | 'ssm', label: string, usual: string[]) => {
    // Bits typed alone are told apart by the encoding, which can still change. So they stay as typed, with their meaning under them.
    const full = fullCode(part, x[part], numeric);
    return <Field label={label} problem={problems[part]} hint={full === x[part] ? 'Two bits = meaning' : full}>
      {(about) => <>
        <input {...about} list={lists + part} placeholder={usual[0]} value={x[part]} onChange={(e) => onChange({ [part]: e.target.value })} />
        <datalist id={lists + part}>{usual.map((y) => <option key={y} value={y} />)}</datalist>
      </>}
    </Field>;
  };
  return (
    <>
      <Editing><div className="entry-fields">
        <Field label="Label, octal" problem={problems.label}>{(about) => <input {...about} autoFocus className="mono" placeholder="206" value={x.label} onChange={(e) => onChange({ label: e.target.value })} />}</Field>
        <Field label="Rate (Hz)" problem={problems.rate}>{(about) => <input {...about} inputMode="decimal" value={x.rate} onChange={(e) => onChange({ rate: e.target.value })} />}</Field>
        {code('sdi', 'SDI, bits 9–10', SDI_USUAL)}
        {code('ssm', 'SSM, bits 30–31', ssmUsual(numeric))}
        <Field label="First data bit" problem={problems.first}>{(about) => <input {...about} inputMode="numeric" placeholder="11" value={x.first} onChange={(e) => onChange({ first: e.target.value })} />}</Field>
        {!numeric && <Field label="Last data bit" problem={problems.last}>{(about) => <input {...about} inputMode="numeric" placeholder="The first" value={x.last} onChange={(e) => onChange({ last: e.target.value })} />}</Field>}
        {x.others?.map((o, i) => {
          const name = project.signals.find((s) => s.id === o.id)?.name ?? o.id;
          const move = (change: Partial<typeof o>) => onChange({ others: x.others!.map((y) => (y === o ? { ...y, ...change } : y)) });
          return (
            <Fragment key={o.id}>
              <Field label={`First data bit of ${name}`} problem={problems[`other${i}.first`]}>{(about) => <input {...about} inputMode="numeric" value={o.first} onChange={(e) => move({ first: e.target.value })} />}</Field>
              <Field label={`Last data bit of ${name}`} problem={problems[`other${i}.last`]}>{(about) => <input {...about} inputMode="numeric" placeholder="The first" value={o.last} onChange={(e) => move({ last: e.target.value })} />}</Field>
            </Fragment>
          );
        })}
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

type KeptPart = 'rate' | 'sdi' | 'ssm';

/** One word on a port, as the specification lists it, with the signal in it and the message it belongs to. */
export function WordForm(props: EntryProps & { as?: EntryAs<WordDraft> }) {
  const { view, place, as } = props;
  const { project } = view;
  const [typed, setX] = useState<WordDraft>(() => emptyWord(firstMessage(props), { ...props.keep?.word, ...props.copy?.word }));
  // What was kept from the word before and has not been typed since.
  const [kept, setKept] = useState<KeptPart[]>(props.keep?.word ? ['rate', 'sdi', 'ssm'] : []);
  const set = (change: Partial<WordDraft>) => {
    setKept((y) => y.filter((part) => !(part in change)));
    setX((y) => ({ ...y, ...change }));
  };
  const numeric = isNumber(project, typed);
  const was = props.keep?.numeric ?? numeric;
  // A flag that joins a word has its rate, SDI and SSM already. In any other word, a kept SSM follows the encoding.
  const joins = !numeric && !!joinedWord(view.design, place, typed);
  const x: WordDraft = { ...typed, ...Object.fromEntries(kept.map((part) => [part, joins ? '' : part === 'ssm' ? keptSsm(typed.ssm, was, numeric) : typed[part]])) };
  const enter = as?.enter;
  return (
    <EntryForm
      {...props} title={as?.title ?? `Add a word on ${place.port.id}`} note={as?.note ?? `${place.port.protocol}. Start from the word, as the specification lists it.`} save={as?.save}
      about="word" what={`label ${x.label.trim()}`} typed={x} pick={x.message} onPick={(message) => set({ message })}
      check={(design, newId) => (enter ? enter(design, newId, x) : enterWord(project, design, place, x, newId))}
      edit={() => (enter ? (design, newId) => enter(design, newId, x).result : wordEdit(project, place, x))}
      keep={{ word: { rate: typed.rate, sdi: typed.sdi, ssm: fullCode('ssm', typed.ssm, kept.includes('ssm') ? was : numeric) }, numeric: kept.includes('ssm') ? was : numeric }}
      footnote={unstatedText(x.signal.id ? [] : [x.signal.form])}
    >
      {(problems) => <WordFields view={view} place={place} value={x} onChange={set} problems={problems} />}
    </EntryForm>
  );
}
