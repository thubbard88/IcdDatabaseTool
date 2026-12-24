import { useEffect, useRef, useState } from 'react';
import {
  changeProblems, clearLeftovers, deleteSignal, editSignal, fixedIn, formOf, leftoverMappings, nameIsFixed, replaceProblem, replaceSignal, replacementOf, signalReferences,
} from '../../lib/editSignal';
import { nextSignalId, type SignalForm } from '../../lib/newSignal';
import { navigate } from '../../lib/router';
import { plural } from '../../lib/routing';
import { useProject } from '../../model/store';
import type { Project, Signal } from '../../model/types';
import { SignalDefinition } from '../NewSignal';
import { Panel } from '../ui';
import { Ask } from './Ask';

/** Edits, replaces or deletes the signal its page is about. Which of the first two depends on whether it is committed. */
export function SignalEditor({ signal: s }: { signal: Signal }) {
  const { project: p, update } = useProject();
  const [open, setOpen] = useState<'edit' | 'replace' | 'delete'>();
  // What was typed, kept while the review is open so that Back loses nothing.
  const [form, setForm] = useState<SignalForm>();
  const [reviewing, setReviewing] = useState(false);
  const asker = useRef<HTMLElement | null>(null);
  const fixed = fixedIn(p, s.id);
  const start = (what: typeof open, from: HTMLElement) => {
    asker.current = from;
    setForm(undefined);
    setReviewing(false);
    setOpen(open === what ? undefined : what);
  };
  const close = () => {
    setOpen(undefined);
    asker.current?.focus();
  };
  const way = fixed ? 'replace' : 'edit';
  const leftover = open === 'delete' ? leftoverMappings(p, s.id).length : 0;

  return (
    <div className="edit-bar">
      <div className="edit-bar-head">
        <p className="secondary">
          {s.retiredBy ? 'This signal is retired, so its specification stays as it was.'
            : fixed ? `The specification is fixed, because it is in ${fixed}. A change makes a new signal and retires this one.`
            : 'Not committed yet, so the specification can still be edited.'}
        </p>
        <div className="row">
          {!s.retiredBy && <button type="button" className="btn" aria-expanded={open === way} onClick={(e) => start(way, e.currentTarget)}>{fixed ? 'Replace signal' : 'Edit definition'}</button>}
          <button type="button" className="btn" aria-expanded={open === 'delete'} onClick={(e) => start('delete', e.currentTarget)}>Delete signal</button>
        </div>
      </div>

      {open === 'edit' && way === 'edit' && (
        <SignalDefinition
          title={`Edit ${s.name}`} note={<span className="mono">{s.id}</span>} initial={formOf(s)} fixedName={nameIsFixed(p, s) ? s.name : undefined}
          intro={`Every message, layout and software mapping that uses it keeps pointing at it.${nameIsFixed(p, s) ? '' : ' A new name is also written into layouts and into texts that name it. Names in code and software variables stay as they are.'}`}
          problemsOf={(f) => changeProblems(p, s, f)} submit="Apply" notYet="Not changed yet. Fix the marked fields first." onCancel={close}
          onSubmit={(f) => {
            update((q) => editSignal(q, s.id, f));
            close();
          }}
        />
      )}
      {open === 'replace' && way === 'replace' && !reviewing && (
        <SignalDefinition
          title={`Replace ${s.name}`} note={<>The new signal will be <span className="mono">{nextSignalId(p)}</span></>} initial={form ?? formOf(s)} fixedName={s.name}
          intro={`Change what has to change. The next step shows what will follow the new signal and what needs attention. ${s.id} stays in the catalogue as retired.`}
          problemsOf={(f) => changeProblems(p, s, f)} submit="Review replacement" notYet="Fix the marked fields first." onCancel={close}
          onSubmit={(f) => {
            const no = replaceProblem(p, s.id, f);
            if (no) return no;
            setForm(f);
            setReviewing(true);
          }}
        />
      )}
      {open === 'replace' && way === 'replace' && reviewing && form && (
        <Review
          project={p} signal={s} form={form} onBack={() => setReviewing(false)} onCancel={close}
          onReplace={(id) => {
            update((q) => replaceSignal(q, s.id, form));
            navigate('signals', id);
          }}
        />
      )}
      {open === 'delete' && (
        <Ask
          title={`Delete ${s.name}?`} refused={`${s.name} cannot be deleted`} references={signalReferences(p, s.id)} action="Confirm deletion" onCancel={close}
          onDo={() => {
            update((q) => deleteSignal(q, s.id));
            navigate('signals');
          }}
        >
          {leftover > 0 ? (
            <div className="row">
              <button type="button" className="btn" onClick={() => update((q) => clearLeftovers(q, s.id))}>Clear {plural(leftover, 'software mapping')}</button>
              <span className="secondary">No message holds this signal, so no LRU uses {leftover === 1 ? 'it' : 'them'} any more.</span>
            </div>
          ) : signalReferences(p, s.id).length === 0 && <p>Nothing refers to it. {s.id} is never used again.</p>}
        </Ask>
      )}
    </div>
  );
}

/** The replacement before it happens: what changes, what follows, and what someone has to look at. */
function Review({ project, signal: s, form, onBack, onCancel, onReplace }: { project: Project; signal: Signal; form: SignalForm; onBack: () => void; onCancel: () => void; onReplace: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  const x = replacementOf(project, s.id, form);
  if (!x) return <p className="callout warn">The project changed, so this replacement no longer applies. <button type="button" className="btn" onClick={onBack}>Back</button></p>;
  const lines = (xs: string[]) => <ul className="edit-list">{xs.map((t) => <li key={t}>{t}</li>)}</ul>;
  return (
    <Panel title={`Replace ${s.name}: review`} note={<span className="mono">{s.id} → {x.id}</span>}>
      <div ref={box} tabIndex={-1} className="edit-review" role="group" aria-label="Review of the replacement" onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
        <div>
          <h3>What changes</h3>
          <div className="scroll-x">
            <table className="t edit-table" style={{ minWidth: 420 }}>
              <thead><tr><th scope="col" style={{ width: '30%' }}>Field</th><th scope="col">{s.id}, retired</th><th scope="col">{x.id}, new</th></tr></thead>
              <tbody>{x.spec.map((r) => <tr key={r.label}><th scope="row">{r.label}</th><td>{r.before}</td><td>{r.after}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
        <div>
          <h3>Follows the new signal</h3>
          {x.follows.length ? lines(x.follows) : <p className="muted">Nothing uses this signal yet.</p>}
        </div>
        <div>
          <h3 className={x.attention.length ? 'warn' : undefined}>Needs attention afterwards</h3>
          {x.attention.length ? lines(x.attention) : <p className="muted">Nothing found.</p>}
        </div>
        <div className="row">
          <button type="button" className="btn primary" onClick={() => onReplace(x.id)}>Create {x.id} and retire {s.id}</button>
          <button type="button" className="btn" onClick={onBack}>Back</button>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </Panel>
  );
}
