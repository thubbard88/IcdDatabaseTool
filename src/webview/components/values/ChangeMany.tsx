import { BindingEffect } from '../bindings/BindingEffect';
import { ReplacedNames } from '../bindings/ReplacedNames';
import { useMemo, useState } from 'react';
import { changeMany, manyAttention, SHARED, type SharedKey } from '../../../core/editSignals';
import { DELAY_HELP } from '../../lib/hints';
import { list, plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import { useEdit } from '../instances/SharedGate';
import type { Message, Signal } from '../../../core/model/types';
import { calledWithSource } from '../../../core/sources';
import { useChanged, useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';

/** Sets one needed value on several signals of a message, as one edit. */
export function ChangeMany({ message, signals, onClose, onDone }: { message: Message; signals: Signal[]; onClose: () => void; onDone: (text: string) => void }) {
  const { project: p } = useProject();
  const edit = useEdit();
  const [key, setKey] = useState<SharedKey>('rateHz');
  const [value, setValue] = useState('');
  const [off, setOff] = useState<string[]>([]);
  const [reviewing, setReviewing] = useState(false);
  useUnapplied('many', 'Set rate or delay of several signals', useChanged([key, value, off]));
  const ids = useMemo(() => signals.map((s) => s.id).filter((id) => !off.includes(id)), [signals, off]);
  const change = useMemo(() => changeMany(p, ids, key, value), [p, ids, key, value]);
  const attention = useMemo(() => (reviewing ? manyAttention(p, ids, key, value) : []), [reviewing, p, ids, key, value]);
  const { label, unit } = SHARED.find((x) => x.key === key)!;
  const doing = change.rows.filter((r) => r.way);
  const replaced = doing.filter((r) => r.way === 'replace');
  const typed = value.trim() !== '';
  const set = (act: () => void) => { act(); setReviewing(false); };
  return (
    <form
      className="values many" aria-label="Set rate or delay of several signals" noValidate onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
      onSubmit={(e) => {
        e.preventDefault();
        if (change.problem || !doing.length) return;
        if (!reviewing) return setReviewing(true);
        edit((q) => changeMany(q, ids, key, value).project, () => onDone(`${label} needed is now ${value.trim()} ${unit} for ${list(doing.map((r) => r.name))}.${replaced.length ? ` New signals: ${list(replaced.map((r) => r.newId!))}.` : ''} What each bus sends is unchanged.`));
      }}
    >
      <h3>Set rate or delay of several signals in {calledWithSource(p, message)}</h3>
      <p className="secondary">This changes the logical layer: what the signals need, in every message that holds them. The rate each bus sends at is set apart, under Edit on a signal.</p>
      <Editing><div className="values-fields">
        <label className="field">
          <span>What to change</span>
          <select value={key} onChange={(e) => set(() => setKey(e.target.value as SharedKey))}>{SHARED.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>
        </label>
        <div className="field">
          <label className="field">
            <span>New value ({unit})</span>
            <input type="text" autoFocus autoComplete="off" value={value} aria-invalid={typed && !!change.problem} aria-describedby="many-problem" onChange={(e) => set(() => setValue(e.target.value))} />
          </label>
          {typed && change.problem ? <span id="many-problem" className="error">{change.problem}</span> : <span id="many-problem" className="field-help muted">{key === 'latencyMs' ? DELAY_HELP : ''}</span>}
        </div>
      </div>
      <div className="scroll-x">
        <table className="t" aria-label="Signals to change" style={{ minWidth: 460 }}>
          <thead><tr><th scope="col">Signal</th><th scope="col">{label} now</th><th scope="col">What happens</th></tr></thead>
          <tbody>
            {signals.map((s) => {
              const row = change.rows.find((r) => r.id === s.id);
              return (
                <tr key={s.id}>
                  <th scope="row"><label className="values-check"><input type="checkbox" checked={!off.includes(s.id)} onChange={(e) => set(() => setOff(e.target.checked ? off.filter((x) => x !== s.id) : [...off, s.id]))} />{s.name}</label></th>
                  <td>{key === 'rateHz' && s.onChange ? 'On change' : s[key] === undefined ? 'Not set' : `${s[key]} ${unit}`}</td>
                  <td>{!row ? 'Left as it is' : row.way === 'edit' ? 'Edited in place' : row.way === 'replace' ? <>Committed, so <span className="mono">{row.newId}</span> replaces it</> : typed ? row.why : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div></Editing>
      {reviewing && (
        <div className="stack" role="group" aria-label="Review">
          <BindingEffect before={p} after={change.project} />
          <ReplacedNames before={p} after={change.project} />
          <h4 className={attention.length ? 'warn' : undefined}>Needs attention afterwards</h4>
          {attention.length === 0 ? <p className="muted">Nothing found.</p> : attention.map((a) => (
            <div key={a.name}><strong>{a.name}</strong><ul className="values-list">{a.lines.map((x) => <li key={x}>{x}</li>)}</ul></div>
          ))}
        </div>
      )}
      <div className="row">
        <Editing><button type="submit" className="btn primary" disabled={!!change.problem || !doing.length}>{reviewing ? `Change ${plural(doing.length, 'signal')}` : 'Review the change'}</button></Editing>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        {replaced.length > 0 && <span className="muted">{plural(replaced.length, 'committed signal')} will be retired and replaced. All of it is one undo step.</span>}
      </div>
    </form>
  );
}
