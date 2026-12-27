import { useEffect, useRef } from 'react';
import type { InstanceDesign, Note } from '../../../core/instances/types';
import { changesTogether, type Choice, type Picks, type Upgraded } from '../../../core/instances/upgrade';
import { deviceName } from '../../../core/instances/values';
import { list, plural } from '../../../core/routing';
import type { useOutcome } from '../../model/analysis';
import { Findings } from './Findings';
import { Problems } from './Revisions';
import '../guided/guided.css';
import './installation.css';
import { Editing } from '../readOnly/Editing';

/** What a review of LRUs that move to another revision has, whether an interface moves them or a message. */

export interface Part {
  /** ID of the first record that it tells of. */
  id: string;
  /** The LRUs, by name. */
  name: string;
  changes: string[];
  lost: Note[];
  choices: Choice[];
}

/** The review takes the focus and is read from its start. One that is longer than the window would else be opened in its middle. */
export function useReviewBox() {
  const box = useRef<HTMLElement>(null);
  useEffect(() => { box.current?.focus({ preventScroll: true }); box.current?.scrollIntoView?.({ block: 'start' }); }, []);
  return box;
}

/** An LRU that loses a value or needs a choice is told of on its own, and the others together where their changes are the same. */
export function partsOf(before: InstanceDesign, done: Upgraded, devices: string[]): Part[] {
  const lost = done.notes.filter((n) => n.kind === 'value lost');
  const apart = new Set([...done.choices, ...lost].map((x) => x.device));
  return changesTogether(before, done.design, devices, apart).map(({ devices: all, changes }) => ({
    id: all[0], name: list(all.map((x) => deviceName(before, x))), changes, lost: lost.filter((n) => n.device === all[0]), choices: done.choices.filter((c) => c.device === all[0]),
  }));
}

/** What changes, once for all LRUs that it is the same for, with what each has to choose. */
export function ReviewParts({ parts, picks, onPicks }: { parts: Part[]; picks: Picks; onPicks: (x: Picks) => void }) {
  return parts.map(({ id, name, changes, lost, choices }) => (
    <section key={id} aria-label={name} className="inst-each">
      <h4>{name}</h4>
      {changes.length > 0 && <ul className="edit-list">{changes.map((x, i) => <li key={i}>{x}</li>)}</ul>}
      {lost.map((n) => <p key={n.record} className="warn">{n.text}</p>)}
      {choices.map((c) => (
        <label key={c.key} className="field inst-choice">
          <span className="warn">{c.text}</span>
          <select value={picks[c.key] ?? ''} disabled={!c.options.length} onChange={(e) => onPicks({ ...picks, [c.key]: e.target.value })}>
            <option value="">{c.otherwise}</option>
            {c.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
      ))}
    </section>
  ));
}

/** What is open and settled afterwards, and the way to apply it, which stays in sight while the review is longer than the window. */
export function ReviewEnd({ trial, outcome, failed, stays, apply, onApply, onCancel }: {
  /** Nothing when no LRU is ticked. */
  trial?: { problems: string[] };
  outcome: ReturnType<typeof useOutcome>;
  /** Why it was refused when it was applied. */
  failed: string[];
  /** Says what the edit leaves alone. */
  stays: string;
  /** What the button says. */
  apply: string;
  onApply: () => void;
  onCancel: () => void;
}) {
  const fits = trial && !trial.problems.length;
  const errors = fits ? outcome.outcome?.comes.filter((f) => f.level === 'Error').length ?? 0 : 0;
  const waits = fits && outcome.state === 'pending';
  return (
    <>
      {fits && (
        <>
          <Findings of={outcome} />
          <p className="muted">{stays} LRUs that are not ticked stay as they are.</p>
        </>
      )}
      <Problems title="This cannot be done" problems={failed.length ? failed : trial?.problems ?? []} />
      <div className="as-bar">
        <Editing><button type="button" className="btn primary" disabled={!fits || waits} onClick={onApply}>{apply}</button></Editing>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        {errors > 0 && <span className="error">{plural(errors, 'error')} open after this</span>}
      </div>
    </>
  );
}
