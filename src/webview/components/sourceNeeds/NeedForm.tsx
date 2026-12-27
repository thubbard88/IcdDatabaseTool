import { useId, useRef, useState, type FormEvent } from 'react';
import { setSourceNeed, sourceNeedProblems, type NeedProblems, type SourceNeedFields } from '../../../core/sourceNeeds';
import { LOSS_KINDS } from '../../../core/sourceLoss';
import type { LossKind, SourceNeed } from '../../../core/model/types';
import { KIND_WORDS } from '../../lib/sourceNeeds';
import { useProject } from '../../model/store';
import { Editing } from '../readOnly/Editing';
import { applied } from '../../lib/openEdits';
import { useUnapplied } from '../Unapplied';

/** What the form is for: a need that is there, or a new one, where one of the two ends is still to be chosen. */
export interface Asked {
  need?: SourceNeed;
  signalId?: string;
  receiver?: string;
  /** What can be chosen for the end that is open. */
  choice?: { field: 'signalId' | 'receiver'; label: string; options: { value: string; text: string }[] };
  /** Named in the heading of the form. */
  what: string;
}

/** Which form it is, for what closes it on the page it stands on. */
export const needKey = (asked: Asked): string => `need ${asked.need?.id ?? 'new'} ${asked.what}`;

const number = (text: string) => (text.trim() ? Number(text) : NaN);

/** Sets or changes one need. One press is one Undo. */
export function NeedForm({ asked, onDone, onCancel }: { asked: Asked; onDone: (entered: boolean) => void; onCancel: () => void }) {
  const { project, update } = useProject();
  const { need, choice } = asked;
  const [chosen, setChosen] = useState('');
  const [nominal, setNominal] = useState(need ? String(need.nominal) : '');
  const [minimum, setMinimum] = useState(need ? String(need.minimum) : '');
  const [apart, setApart] = useState(!!need?.separateBuses);
  const [losses, setLosses] = useState<readonly LossKind[]>(need?.losses ?? LOSS_KINDS);
  const [problems, setProblems] = useState<NeedProblems>({});
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  const key = needKey(asked);
  const typed = JSON.stringify([chosen, nominal, minimum, apart, losses]);
  const [first] = useState(typed);
  useUnapplied(key, `Need for sources: ${asked.what}`, typed !== first);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const fields: SourceNeedFields = {
      signalId: asked.signalId ?? chosen, receiver: asked.receiver ?? chosen,
      nominal: number(nominal), minimum: number(minimum), separateBuses: apart, losses: [...losses], ...(need?.own ? { own: need.own } : {}),
    };
    const wrong = sourceNeedProblems(project, fields);
    setProblems(wrong);
    if (Object.keys(wrong).length) {
      // Once it is marked.
      setTimeout(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
      return;
    }
    const next = setSourceNeed(project, fields).project!;
    applied(key);
    if (next === project) return onDone(false);
    if (update((p) => setSourceNeed(p, fields).project ?? p)) onDone(true);
  };

  const wrong = (field: keyof NeedProblems) => ({ 'aria-invalid': !!problems[field], 'aria-describedby': problems[field] ? `${id}-${field}` : undefined });
  const why = (field: keyof NeedProblems) => problems[field] && <span id={`${id}-${field}`} className="error" role="alert">{problems[field]}</span>;
  // Said above the buttons where it has no field of its own.
  const above = [problems[choice?.field === 'signalId' ? 'receiver' : 'signalId'], problems.own, problems.losses].filter(Boolean);
  const number_ = (field: 'nominal' | 'minimum', label: string, value: string, set: (v: string) => void, first?: boolean) => (
    <div className="field">
      <label htmlFor={`${id}-i-${field}`}>{label}</label>
      <input id={`${id}-i-${field}`} type="text" inputMode="numeric" size={6} autoFocus={first} value={value} onChange={(e) => set(e.target.value)} {...wrong(field)} />
      {why(field)}
    </div>
  );

  return (
    <form ref={form} className="stack" aria-label={`Need for sources: ${asked.what}`} noValidate onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }}>
      <Editing>
        <div className="row">
          {choice && (
            <div className="field">
              <label htmlFor={`${id}-i-choice`}>{choice.label}</label>
              <select id={`${id}-i-choice`} autoFocus value={chosen} onChange={(e) => setChosen(e.target.value)} {...wrong(choice.field)}>
                <option value="">Choose…</option>
                {choice.options.map((o) => <option key={o.value} value={o.value}>{o.text}</option>)}
              </select>
              {why(choice.field)}
            </div>
          )}
          {number_('nominal', 'Sources while nothing is lost', nominal, setNominal, !choice)}
          {number_('minimum', 'Sources left after any one loss', minimum, setMinimum)}
        </div>
        <label><input type="checkbox" checked={apart} onChange={(e) => setApart(e.target.checked)} /> <span>While nothing is lost, each source needs a bus of its own</span></label>
        <p className="muted">All three losses ticked is the usual choice.</p>
        <fieldset className="row src-losses">
          <legend>Losses to look at</legend>
          {LOSS_KINDS.map((k) => (
            <label key={k}><input type="checkbox" checked={losses.includes(k)} onChange={(e) => setLosses(LOSS_KINDS.filter((x) => (x === k ? e.target.checked : losses.includes(x))))} /> Loss of {KIND_WORDS[k]}</label>
          ))}
        </fieldset>
      </Editing>
      {above.map((x) => <p key={x} className="error" role="alert">{x}</p>)}
      <div className="row">
        <Editing><button type="submit" className="btn primary">{need ? 'Change the need' : 'Add the need'}</button></Editing>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
