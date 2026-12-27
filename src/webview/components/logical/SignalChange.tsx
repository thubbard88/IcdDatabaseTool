import { BindingEffect } from '../bindings/BindingEffect';
import { ReplacedNames } from '../bindings/ReplacedNames';
import { useEffect, useMemo, useRef, useState } from 'react';
import { changeProblems, editSignal, fixedFor, fixedIn, formOf, nameIsFixed, openFields, replaceProblem, replaceSignal, replacementOf } from '../../../core/editSignal';
import { same } from '../../../core/diff';
import { nextSignalId, type SignalForm } from '../../../core/newSignal';
import { useProject } from '../../model/store';
import { useEdit } from '../instances/SharedGate';
import type { Project, Signal } from '../../../core/model/types';
import { useUnfinished } from '../inspector/unfinished';
import { SignalDefinition } from '../NewSignal';
import { frameSignals } from '../../../core/frames';
import { Panel } from '../ui';
import './logical.css';
import { useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';

/** What will happen to a signal when its definition is changed, in words. */
export function wayText(p: Project, s: Signal): string {
  const fixed = fixedIn(p, s.id);
  return s.retiredBy ? 'This signal is retired, so its specification stays as it was.'
    : fixed ? `The specification is fixed, because it is in ${fixed}. A change makes a new signal and retires this one.${openFields(p, s).length ? ` The ${openFields(p, s).join(' and the ')} can still be given without a new signal.` : ''}`
    : 'Not committed yet, so the specification can still be edited.';
}

/**
 * Changes the definition of a signal: in place, or by a replacement that is
 * reviewed first. Which one depends on whether it is committed, never on who asks.
 */
export function SignalChange({ signal: s, carried, onClose, onDone }: {
  signal: Signal;
  /** Values brought along from where the change was asked for. */
  carried?: Partial<SignalForm>;
  onClose: () => void;
  /** Called after the edit with the ID that now holds the definition. */
  onDone: (id: string) => void;
}) {
  const { project: p } = useProject();
  const edit = useEdit();
  // What was typed, kept while the review is open so that Back loses nothing.
  const [form, setForm] = useState<SignalForm>();
  const [reviewing, setReviewing] = useState(false);
  useUnfinished(true);
  // What was typed before the review, or brought along, is not what the form opens with again.
  useUnapplied('signal', s.name, !!form || Object.keys(carried ?? {}).length > 0);
  // The form can stay open while the signal is changed elsewhere, or an edit of it is undone.
  const [began] = useState(s);
  const moved = !same(began, s) && <span className="callout warn" style={{ display: 'block', marginBottom: 8 }}>{s.name} has changed since you began this edit. What you apply is what the form says, so compare it first, or cancel and begin again.</span>;
  const initial = form ?? { ...formOf(s), ...carried };

  const fixed = fixedIn(p, s.id);
  const open = openFields(p, s);
  const inFrames = p.realizations.filter((r) => !r.example).flatMap((r) => r.frames.filter((f) => frameSignals(p, r, f).signalIds.includes(s.id)).map((f) => ({ rateHz: f.rateHz, bus: r.bus })));
  if (!fixed) {
    return (
      <SignalDefinition
        title={`Edit ${s.name}`} frames={inFrames} note={<span className="mono">{s.id}</span>} initial={initial} fixedName={nameIsFixed(p, s) ? s.name : undefined}
        intro={<>{moved}Every message, layout and software mapping that uses it keeps pointing at it.{nameIsFixed(p, s) ? '' : ' A new name is also written into layouts and into texts that name it. Names in code and software variables stay as they are.'}</>}
        problemsOf={(f) => changeProblems(p, s, f)} submit="Apply" notYet="Not changed yet. Fix the marked fields first." onCancel={onClose}
        onSubmit={(f) => {
          edit((q) => editSignal(q, s.id, f), () => onDone(s.id));
        }}
      />
    );
  }
  if (reviewing && form) {
    return (
      <Review
        project={p} signal={s} form={form} onBack={() => setReviewing(false)} onCancel={onClose}
        onReplace={(id) => {
          edit((q) => replaceSignal(q, s.id, form), () => onDone(id));
        }}
      />
    );
  }
  return (
    <SignalDefinition
      title={`Replace ${s.name}`} frames={inFrames} note={<>The new signal will be <span className="mono">{nextSignalId(p)}</span></>} initial={initial} fixedName={s.name}
      intro={<>{moved}{`Change what has to change. The next step shows what will follow the new signal and what needs attention. ${s.id} stays in the catalogue as retired.${open.length ? ` If only the ${open.join(' or the ')} is filled in, it is put on this signal and nothing is replaced.` : ''}`}</>}
      problemsOf={(f) => changeProblems(p, s, f)} submit="Review replacement" notYet="Fix the marked fields first." onCancel={onClose}
      onSubmit={(f) => {
        if (!fixedFor(p, s.id, f)) {
          edit((q) => editSignal(q, s.id, f), () => onDone(s.id));
          return;
        }
        const no = replaceProblem(p, s.id, f);
        if (no) return no;
        setForm(f);
        setReviewing(true);
      }}
    />
  );
}

/** The replacement before it happens: what changes, what follows, and what someone has to look at. */
function Review({ project, signal: s, form, onBack, onCancel, onReplace }: { project: Project; signal: Signal; form: SignalForm; onBack: () => void; onCancel: () => void; onReplace: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  const x = replacementOf(project, s.id, form);
  const after = useMemo(() => replaceSignal(project, s.id, form), [project, s.id, form]);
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
        <BindingEffect before={project} after={after} />
        <ReplacedNames names before={project} after={after} />
        <div className="row">
          <Editing><button type="button" className="btn primary" onClick={() => onReplace(x.id)}>Create {x.id} and retire {s.id}</button></Editing>
          <button type="button" className="btn" onClick={onBack}>Back</button>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </Panel>
  );
}
