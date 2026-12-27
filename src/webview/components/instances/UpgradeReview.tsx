import { useCallback, useMemo, useState } from 'react';
import { receiversBehind } from '../../../core/instances/adoption';
import { trialIds } from '../../../core/instances/sharedEdit';
import { upgradeWith, type Picks } from '../../../core/instances/upgrade';
import { deviceName, interfaceRevision, messageOf } from '../../../core/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { plural } from '../../../core/routing';
import { useOutcome } from '../../model/analysis';
import { projectWith } from '../../../core/editRecords';
import { HowTo } from '../HowTo';
import { ChooseLrus } from './ChooseLrus';
import { ReceiversFirst } from './NextSteps';
import { AffectedBy } from '../library/AffectedBy';
import { partsOf, ReviewEnd, ReviewParts, useReviewBox } from './ReviewParts';
import { RevisionChanges, Touched } from './Touched';
import './installation.css';

/** Moves installations of one interface to another revision of it: what changes for each, what no longer fits, and what the person has to choose. One edit. */
export function UpgradeReview({ view, interfaceId, devices, to, onDone, onCancel }: {
  view: InstanceView;
  /** InterfaceDefinition.id */
  interfaceId: string;
  /** The LRUs that are ticked at first: the one whose page the review was opened on. Without any, none is. */
  devices?: string[];
  /** The revision to go to. Without one, the newest. */
  to?: string;
  onDone: (said: string) => void;
  onCancel: () => void;
}) {
  const { design, project } = view;
  const revisions = design.interfaces.find((x) => x.id === interfaceId)?.revisions ?? [];
  const pinned = design.devices.filter((x) => revisions.some((r) => r.id === x.interfaceRevision));
  const [target, setTarget] = useState(to ?? revisions.at(-1)?.id ?? '');
  const movable = pinned.filter((x) => x.interfaceRevision !== target);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(devices));
  const [picks, setPicks] = useState<Picks>({});
  const [failed, setFailed] = useState<string[]>([]);
  const box = useReviewBox();

  const all = movable.map((x) => x.id).join(' ');
  const everyone = useCallback(() => {
    const done = upgradeWith(design, all ? all.split(' ') : [], target, {}, trialIds());
    return done.trial ?? (done.problems.length ? undefined : done.design);
  }, [design, all, target]);
  const chosen = movable.filter((x) => ticked.has(x.id)).map((x) => x.id);
  const key = chosen.join(' ');
  const trial = useMemo(() => {
    const ids = key ? key.split(' ') : [];
    if (!ids.length) return undefined;
    const done = upgradeWith(design, ids, target, picks, trialIds());
    return { ...done, parts: partsOf(design, done, ids), behind: receiversBehind(done.design, done.design.messages.filter((m) => messageOf(design, m.id)?.definition !== m.definition)), project: projectWith(project, done.design) };
  }, [design, project, key, target, picks]);
  const outcome = useOutcome(project, trial?.project);

  const label = interfaceRevision(design, target)?.label ?? target;
  const name = interfaceRevision(design, target)?.name ?? interfaceId;
  const apply = () => {
    const done = view.run((d, newId) => upgradeWith(d, chosen, target, picks, newId));
    setFailed(done.problems);
    if (!done.problems.length) onDone(`${chosen.length === 1 ? `${deviceName(design, chosen[0])} is` : `${plural(chosen.length, 'LRU')} are`} now on ${name} ${label}. Undo takes it back.`);
  };

  return (
    <section
      ref={box} tabIndex={-1} className="callout stack" aria-label={`Upgrade LRUs: ${name}`}
      onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
    >
      <h3>Upgrade LRUs: {name}</h3>
      <div><HowTo page="upgrade.md" /></div>
      <label className="field" style={{ maxWidth: 320 }}>
        <span>To revision</span>
        <select value={target} onChange={(e) => { setTarget(e.target.value); setPicks({}); }}>
          {revisions.map((r) => <option key={r.id} value={r.id}>{r.label}, {r.state}</option>)}
        </select>
      </label>
      {movable.length === 0 ? <p>Every LRU with this description is on {label} already.</p> : (
        <ChooseLrus
          view={view} label="LRUs to upgrade" to={label} trial={everyone} ticked={ticked} onTicked={setTicked}
          rows={movable.map((x) => ({ id: x.id, lru: x.id, name: x.name ?? x.id, from: interfaceRevision(design, x.interfaceRevision)?.label, messages: design.messages.filter((m) => m.publisher === x.id).map((m) => m.id) }))}
        />
      )}
      {trial && <RevisionChanges design={design} from={chosen.flatMap((id) => design.devices.find((x) => x.id === id)?.interfaceRevision ?? [])} to={target} />}
      {trial && <ReviewParts parts={trial.parts} picks={picks} onPicks={setPicks} />}
      {trial && !trial.problems.length && <Touched from={project} to={trial.project} also={chosen} />}
      {trial && <ReceiversFirst behind={trial.behind} />}
      {trial && !trial.problems.length && <AffectedBy before={design} after={trial.design} title="What else this affects" />}
      <ReviewEnd
        trial={trial} outcome={outcome} failed={failed} stays={`Wiring, sources that still fit and values set here stay${trial?.choices.length ? ', unless you chose otherwise above' : ''}.`}
        apply={`Upgrade ${plural(chosen.length, 'LRU')}`} onApply={apply} onCancel={onCancel}
      />
    </section>
  );
}
