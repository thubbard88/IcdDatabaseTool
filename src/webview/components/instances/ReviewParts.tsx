import { useEffect, useRef } from 'react';
import type { InstanceDesign, Note } from '../../../core/instances/types';
import { otherEnds, type OtherEnd } from '../../../core/instances/upgradeEnds';
import { changesTogether, type Choice, type Picks, type Upgraded } from '../../../core/instances/upgrade';
import { deviceName } from '../../../core/instances/values';
import { list, plural } from '../../../core/routing';
import type { useOutcome } from '../../model/analysis';
import { Findings } from './Findings';
import { Problems } from './Revisions';
import '../guided/guided.css';
import './installation.css';
import { Editing } from '../readOnly/Editing';

/** Other ends that are listed. The rest are counted. */
const ENDS = 30;

/** What a review of LRUs that move to another revision has, whether an interface moves them or a message. */

export interface Part {
  /** ID of the first record that it tells of. */
  id: string;
  /** The LRUs, by name. */
  name: string;
  changes: string[];
  lost: Note[];
  /** What no longer fits once it has moved: the harness, or the levels at the other end. */
  misfits: Note[];
  /** The LRUs at the other end of what changes, and whether they still fit. Those that do not come first. */
  ends: OtherEnd[];
  choices: Choice[];
}

/** The review takes the focus and is read from its start. One that is longer than the window would else be opened in its middle. */
export function useReviewBox() {
  const box = useRef<HTMLElement>(null);
  useEffect(() => { box.current?.focus({ preventScroll: true }); box.current?.scrollIntoView?.({ block: 'start' }); }, []);
  return box;
}

/**
 * An LRU that loses a value, no longer fits or needs a choice is told of on its own, and the others together where their
 * changes are the same. While something has to be chosen first, it is told of what the upgrade does otherwise.
 */
export function partsOf(before: InstanceDesign, done: Upgraded, devices: string[]): Part[] {
  const lost = done.notes.filter((n) => n.kind === 'value lost');
  const misfits = done.notes.filter((n) => n.kind === 'contact' || n.kind === 'levels');
  const ends = otherEnds(before, done.trial ?? done.design, devices);
  const weight = (x: OtherEnd) => (x.fits === false ? 0 : x.fits === undefined ? 1 : 2);
  const apart = new Set([...done.choices, ...lost, ...misfits].map((x) => x.device));
  return changesTogether(before, done.trial ?? done.design, devices, apart).map(({ devices: all, changes }) => ({
    id: all[0], name: list(all.map((x) => deviceName(before, x))), changes, lost: lost.filter((n) => n.device === all[0]), misfits: misfits.filter((n) => n.device === all[0]), choices: done.choices.filter((c) => c.device === all[0]),
    ends: ends.filter((x) => all.includes(x.device)).sort((a, b) => weight(a) - weight(b)),
  }));
}

/** What changes, once for all LRUs that it is the same for, with what each has to choose. */
export function ReviewParts({ parts, picks, onPicks }: { parts: Part[]; picks: Picks; onPicks: (x: Picks) => void }) {
  return parts.map(({ id, name, changes, lost, misfits, ends, choices }) => (
    <section key={id} aria-label={name} className="inst-each">
      <h4>{name}</h4>
      {changes.length > 0 && <ul className="edit-list">{changes.map((x, i) => <li key={i}>{x}</li>)}</ul>}
      {ends.length > 0 && <ul className="edit-list" aria-label={`The other end at ${name}`}>{ends.slice(0, ENDS).map((x) => <li key={x.text} className={x.fits ? undefined : 'warn'}>{x.text}</li>)}{ends.length > ENDS && <li className="muted">And {ends.length - ENDS} more{ends[ENDS].fits ? ' that fit' : ''}.</li>}</ul>}
      {lost.map((n) => <p key={n.record} className="warn">{n.text}</p>)}
      {misfits.length > 0 && <><p className="warn">No longer fits:</p><ul className="edit-list" aria-label={`No longer fits at ${name}`}>{misfits.map((n, i) => <li key={i} className="warn">{n.text}</li>)}</ul></>}
      {choices.map((c) => (
        <label key={c.key} className="field inst-choice">
          <span className="warn">{c.text}</span>
          <select value={picks[c.key] ?? ''} disabled={!c.options.length} required={c.required} onChange={(e) => onPicks({ ...picks, [c.key]: e.target.value })}>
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
  trial?: { problems: string[]; /** Something has to be chosen first. */ trial?: InstanceDesign };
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
      <Problems title={!failed.length && trial?.trial ? 'Choose this first' : 'This cannot be done'} problems={failed.length ? failed : trial?.problems ?? []} />
      <div className="as-bar">
        <Editing><button type="button" className="btn primary" disabled={!fits || waits} onClick={onApply}>{apply}</button></Editing>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        {errors > 0 && <span className="error">{plural(errors, 'error')} open after this</span>}
      </div>
    </>
  );
}
