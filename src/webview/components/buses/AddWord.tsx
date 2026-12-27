import { useId, useRef, useState, type FormEvent } from 'react';
import { addWord, addedWord, rateFor, wordNote, wordProblems, wordsWith } from '../../lib/addWord';
import { addressWords } from '../../../core/protocols';
import type { ScheduleRule } from '../../../core/protocols';
import { list, messageById, publishersOf, realizationsOn, signalById } from '../../../core/routing';
import { calledWithSource } from '../../../core/sources';
import { useProject } from '../../model/store';
import type { Bus } from '../../../core/model/types';
import { useEdit } from '../instances/SharedGate';
import { useChanged, useUnapplied } from '../Unapplied';
import './wordSchedule.css';
import { Editing } from '../readOnly/Editing';

/** One more word on a bus, for a message that there is. `onNew` leads to a message that there is not. */
export function AddWord({ bus, rule, onNew, onAdded, onClose }: { bus: Bus; rule: ScheduleRule; onNew: () => void; onAdded: (at: { realization: string; frame: string }) => void; onClose: () => void }) {
  const { project: p } = useProject();
  const edit = useEdit();
  const uid = useId();
  const box = useRef<HTMLFormElement>(null);
  const here = new Set(realizationsOn(p, bus.name).map((r) => r.messageId));
  const onBus = p.messages.filter((m) => here.has(m.id));
  const others = p.messages.filter((m) => !here.has(m.id) && m.signalIds.length > 0);
  const [messageId, setMessageId] = useState(onBus.length === 1 ? onBus[0].id : '');
  const [label, setLabel] = useState('');
  const [rate, setRate] = useState<string>();
  const [signalIds, setSignalIds] = useState<string[]>([]);
  const [tried, setTried] = useState(false);
  useUnapplied('word', rule.add, useChanged([messageId, label, rate, signalIds]));
  const m = messageById(p, messageId);
  const words = wordsWith(p, bus, messageId);
  const shownRate = rate ?? String(rateFor(p, signalIds) ?? '');
  const problems = wordProblems(p, bus, { messageId, label, rate: shownRate, signalIds });
  const word = { messageId, label, rateHz: Number(shownRate), signalIds };
  const note = m && signalIds.length && !problems.signals ? wordNote(p, bus, word) : undefined;
  const id = addressWords(bus);
  const say = (k: keyof typeof problems) => tried && problems[k] ? <span id={`${uid}${k}`} className="error" role="alert">{problems[k]}</span> : null;
  const about = (k: keyof typeof problems) => ({ 'aria-invalid': tried && !!problems[k], 'aria-describedby': tried && problems[k] ? `${uid}${k}` : undefined });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.keys(problems).length) {
      const first = (['message', 'label', 'rate', 'signals'] as const).find((k) => problems[k]);
      box.current?.querySelector<HTMLElement>(`[data-part="${first}"]`)?.focus();
      return;
    }
    const at = addedWord(addWord(p, bus.name, word), bus.name, messageId);
    edit((q) => addWord(q, bus.name, word), () => at && onAdded(at));
  };
  return (
    <form ref={box} className="ws-add" onSubmit={submit} noValidate aria-label={rule.add}>
      <h3>{rule.add}</h3>
      <Editing><div className="row" style={{ alignItems: 'flex-start', gap: '12px 16px' }}>
        <label className="field">
          <span>Logical message</span>
          <select autoFocus data-part="message" value={messageId} onChange={(e) => { setMessageId(e.target.value); setSignalIds([]); }} {...about('message')}>
            <option value="">Choose a message</option>
            {onBus.length > 0 && <optgroup label={`On ${bus.name}`}>{onBus.map((x) => <option key={x.id} value={x.id}>{calledWithSource(p, x)}</option>)}</optgroup>}
            {others.length > 0 && <optgroup label="Not on this bus yet">{others.map((x) => <option key={x.id} value={x.id}>{calledWithSource(p, x)}</option>)}</optgroup>}
          </select>
          {say('message')}
        </label>
        <label className="field" style={{ flex: '0 1 150px' }}>
          <span>{rule.idTitle}</span>
          <input data-part="label" className="mono" value={label} placeholder={id.placeholder} onChange={(e) => setLabel(e.target.value)} {...about('label')} />
          {say('label')}
        </label>
        <label className="field" style={{ flex: '0 1 130px' }}>
          <span>Rate (Hz)</span>
          <input data-part="rate" inputMode="decimal" value={shownRate} onChange={(e) => setRate(e.target.value)} {...about('rate')} />
          {say('rate')}
        </label>
      </div>
      {m && (
        <fieldset className="ws-signals">
          <legend>Signals in this {rule.unit}</legend>
          {m.signalIds.map((s, i) => (
            <label key={s}>
              <input type="checkbox" data-part={i ? undefined : 'signals'} checked={signalIds.includes(s)} onChange={(e) => setSignalIds(e.target.checked ? m.signalIds.filter((x) => x === s || signalIds.includes(x)) : signalIds.filter((x) => x !== s))} />
              <span>{signalById(p, s)?.name ?? s}{words.has(s) && <span className="muted">, already in {list(words.get(s)!)}</span>}</span>
            </label>
          ))}
          {say('signals')}
        </fieldset>
      )}</Editing>
      {m && !publishersOf(p, m).length && <p className="warn">Nobody publishes {m.name} yet, so the word has no transmitter.</p>}
      {note && <p className="warn" role="status">{note}</p>}
      <div className="row">
        <Editing><button type="submit" className="btn primary">Add {rule.unit}</button></Editing>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <Editing><button type="button" className="btn" onClick={onNew}>For a new message, step by step</button></Editing>
      </div>
    </form>
  );
}
