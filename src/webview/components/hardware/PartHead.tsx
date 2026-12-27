import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { chooseMode, keepAsOwn } from '../../../core/instances/hardwareUse';
import type { Edited, InstanceDesign } from '../../../core/instances/types';
import { changesOf } from '../../../core/instances/upgrade';
import type { Here } from '../../lib/hardware/here';
import { leaving } from '../../lib/openEdits';
import { useInstances } from '../../model/instances';
import { useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';
import { DescriptionLink } from './Whom';
import '../analog/analog.css';
import './hardware.css';

const FORM = 'hardwareUse';

/** Says which part of the description an LRU has at a place and in which mode, with the ways to another mode and out of the description. */
export function PartHead({ here, label }: { here: Here; /** What this place is called: "J1", "the source". */ label: string }) {
  const [open, setOpen] = useState<'mode' | 'own'>();
  const opener = useRef<HTMLButtonElement>(null);
  const was = useRef(false);
  const heading = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (was.current && !open && (document.activeElement === document.body || !document.activeElement)) (opener.current?.isConnected ? opener.current : heading.current)?.focus();
    was.current = !!open;
  }, [open]);
  const { part, mode, modes, device } = here;
  const toggle = (what: 'mode' | 'own') => (e: { currentTarget: HTMLButtonElement }) => { const from = e.currentTarget; leaving(() => { opener.current = from; setOpen(open === what ? undefined : what); }, FORM); };
  return (
    <div className="hw-head">
      <p ref={heading} tabIndex={-1}>
        {part ? <>It is <strong>{part.name}</strong> in <DescriptionLink here={here} />{mode && modes.length > 1 ? <>, in the mode <strong>{mode.name}</strong></> : null}.</>
          : <span className="error">It is a part that <DescriptionLink here={here} /> does not have. Checks says what to do.</span>}
      </p>
      {part && (
        <Editing><div className="row">
          {modes.length > 1 && <button type="button" className="btn" aria-expanded={open === 'mode'} aria-label={`Change mode of ${label} at ${device}`} onClick={toggle('mode')}>Change mode</button>}
          <button type="button" className="btn" aria-expanded={open === 'own'} aria-label={`Keep the values of ${label} as own data of ${device}`} onClick={toggle('own')}>Keep as own data</button>
        </div></Editing>
      )}
      {open === 'mode' && <ModeForm here={here} label={label} onClose={() => setOpen(undefined)} />}
      {open === 'own' && <OwnForm here={here} label={label} onClose={() => setOpen(undefined)} />}
    </div>
  );
}

function ModeForm({ here, label, onClose }: { here: Here; label: string; onClose: () => void }) {
  const view = useInstances();
  const [to, setTo] = useState('');
  const [failed, setFailed] = useState<string[]>([]);
  useUnapplied(FORM, `Mode of ${label}`, to !== '', onClose);
  const edit = (d: InstanceDesign): Edited => chooseMode(d, here.at, to);
  const trial = useMemo(() => (to ? chooseMode(view.design, here.at, to) : undefined), [view.design, here.at, to]);
  const id = view.project.devices.find((x) => x.id === here.device);
  const changes = trial && id ? changesOf(view.design, trial.design, id.uid ?? id.id) : [];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!to) { setFailed(['Choose a mode.']); return; }
    const done = view.run(edit);
    if (done.problems.length) setFailed(done.problems); else onClose();
  };
  return (
    <form className="an-form" aria-label={`Mode of ${label}`} noValidate onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <Editing>
        <label className="field"><span>Mode</span>
          <select autoFocus value={to} onChange={(e) => { setFailed([]); setTo(e.target.value); }}>
            <option value="">Choose</option>
            {here.modes.filter((m) => m.id !== here.mode?.id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        {to && (changes.length ? <ul className="edit-list" aria-label="What changes">{changes.map((x) => <li key={x}>{x}</li>)}</ul> : <p>No value changes.</p>)}
        <p className="muted">Only for {here.device}. What is set here stays.</p>
        {failed.map((x) => <p key={x} className="error" role="alert">{x}</p>)}
        <div className="row"><button type="submit" className="btn primary">Apply</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </Editing>
    </form>
  );
}

function OwnForm({ here, label, onClose }: { here: Here; label: string; onClose: () => void }) {
  const view = useInstances();
  const [failed, setFailed] = useState<string[]>([]);
  const trial = useMemo(() => keepAsOwn(view.design, here.at), [view.design, here.at]);
  const apply = () => { const done = view.run((d) => keepAsOwn(d, here.at)); if (done.problems.length) setFailed(done.problems); else onClose(); };
  const problems = failed.length ? failed : trial.problems;
  return (
    <div className="an-form" role="group" aria-label={`Keep ${label} as own data`} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <p>Every value stays as it is now, and {here.device} has it for itself. A change of the description does not reach it any more.</p>
      {problems.map((x) => <p key={x} className="error" role="alert">{x}</p>)}
      <div className="row">
        {!problems.length && <Editing><button type="button" className="btn primary" autoFocus onClick={apply}>Keep as own data</button></Editing>}
        <button type="button" className="btn" autoFocus={problems.length > 0} onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
