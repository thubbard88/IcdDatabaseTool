import { useCallback, useMemo, useState } from 'react';
import { receiversBehind } from '../../../core/instances/adoption';
import { byInterface, moveWith } from '../../../core/instances/move';
import { trialIds } from '../../../core/instances/sharedEdit';
import type { InstanceDesign, MessageDefinition, PublishedMessage } from '../../../core/instances/types';
import { type Picks } from '../../../core/instances/upgrade';
import { definitionRevision, deviceName, messageOf } from '../../../core/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { plural } from '../../../core/routing';
import { useOutcome } from '../../model/analysis';
import { projectWith } from '../../../core/editRecords';
import { ChooseLrus } from './ChooseLrus';
import { ReceiversFirst } from './NextSteps';
import { partsOf, ReviewEnd, ReviewParts, useReviewBox } from './ReviewParts';
import { Touched } from './Touched';
import './installation.css';

const nameOf = (d: InstanceDesign, m: PublishedMessage) => (m.publisher ? deviceName(d, m.publisher) : m.id);

/** Moves LRUs without an interface to another revision of a message, with the review that an upgrade of an interface has. One edit. */
export function MoveReview({ view, definition, to, onDone, onCancel }: {
  view: InstanceView;
  definition: MessageDefinition;
  /** The revision to go to at first. */
  to: string;
  onDone: (said: string, revision: string) => void;
  onCancel: () => void;
}) {
  const { design, project } = view;
  const { revisions } = definition;
  const [target, setTarget] = useState(to);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [picks, setPicks] = useState<Picks>({});
  const [failed, setFailed] = useState<string[]>([]);
  const box = useReviewBox();

  const movable = design.messages.filter((m) => m.definition !== target && revisions.some((r) => r.id === m.definition) && !byInterface(design, m));
  const all = movable.map((m) => m.id).join(' ');
  const everyone = useCallback(() => {
    const done = moveWith(design, all ? all.split(' ') : [], target, {}, trialIds());
    return done.problems.length ? undefined : done.design;
  }, [design, all, target]);
  const chosen = movable.filter((m) => ticked.has(m.id));
  const key = chosen.map((m) => m.id).join(' ');
  const trial = useMemo(() => {
    const ids = key ? key.split(' ') : [];
    if (!ids.length) return undefined;
    const done = moveWith(design, ids, target, picks, trialIds());
    const messages = design.messages.filter((m) => ids.includes(m.id));
    const parts = partsOf(design, done, [...new Set(messages.flatMap((m) => m.publisher ?? []))]);
    // A message that no LRU sends has no changes to tell of, and may need a choice all the same.
    for (const { id } of messages.filter((m) => m.publisher === undefined)) {
      const records = new Set(design.realizations.filter((r) => r.messageId === id).flatMap((r) => [`encoding:${r.id}`, ...r.frames.map((f) => f.id)]));
      parts.push({ id, name: id, changes: [], misfits: [], ends: [], lost: done.notes.filter((n) => n.kind === 'value lost' && records.has(n.record)), choices: done.choices.filter((c) => records.has(c.key)) });
    }
    return { ...done, parts, behind: receiversBehind(done.design, done.design.messages.filter((m) => messageOf(design, m.id)?.definition !== m.definition)), project: projectWith(project, done.design) };
  }, [design, project, key, target, picks]);
  const outcome = useOutcome(project, trial?.project);

  const { name, label } = definitionRevision(design, target)!;
  const who = chosen.length === 1 ? nameOf(design, chosen[0]) : plural(chosen.length, 'LRU');
  const apply = () => {
    const done = view.run((d, newId) => moveWith(d, chosen.map((m) => m.id), target, picks, newId));
    setFailed(done.problems);
    if (!done.problems.length) onDone(`${who} ${chosen.length === 1 ? 'is' : 'are'} now on ${name} ${label}. Undo takes it back.`, target);
  };

  return (
    <section ref={box} tabIndex={-1} className="callout stack" style={{ marginBottom: 14 }} aria-label={`Move to another revision of ${name}`} onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
      <h3>Move to another revision of {name}</h3>
      <label className="field" style={{ maxWidth: 320 }}>
        <span>To revision</span>
        <select value={target} onChange={(e) => { setTarget(e.target.value); setPicks({}); }}>
          {revisions.map((r) => <option key={r.id} value={r.id}>{r.label}, {r.state}</option>)}
        </select>
      </label>
      {movable.length === 0 ? <p>Every LRU without a description is on {label} already.</p> : (
        <ChooseLrus
          view={view} label="LRUs to move" to={label} trial={everyone} ticked={ticked} onTicked={setTicked}
          rows={movable.map((m) => ({ id: m.id, name: nameOf(design, m), from: definitionRevision(design, m.definition)?.label, messages: [m.id] }))}
        />
      )}
      {trial && !trial.problems.length && <Touched from={project} to={trial.project} also={chosen.flatMap((m) => m.publisher ?? [])} />}
      {trial && <ReviewParts parts={trial.parts} picks={picks} onPicks={setPicks} />}
      {trial && <ReceiversFirst behind={trial.behind} />}
      <ReviewEnd
        trial={trial} outcome={outcome} failed={failed} stays="Buses, receivers and values set for one LRU stay."
        apply={`Move ${plural(chosen.length, 'LRU')}`} onApply={apply} onCancel={onCancel}
      />
    </section>
  );
}
