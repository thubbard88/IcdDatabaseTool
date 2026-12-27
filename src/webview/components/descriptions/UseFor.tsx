import { useMemo, useState } from 'react';
import { takeIn, takeInText } from '../../../core/descriptions/takeIn';
import { projectWith } from '../../../core/editRecords';
import { pinInterface } from '../../../core/instances/installations';
import { inTurn, trialIds } from '../../../core/instances/sharedEdit';
import type { Edited, InstalledDevice, InstanceDesign, InterfaceRevision, NewId } from '../../../core/instances/types';
import type { InstanceView } from '../../lib/instances/view';
import { list } from '../../../core/routing';
import { useOutcome } from '../../model/analysis';
import { partsOf, ReviewEnd, ReviewParts, useReviewBox } from '../instances/ReviewParts';

const NO_PICKS = {};

/** Puts LRUs of this hardware, that are installed without a specification, on this one. One edit. */
export function UseFor({ view, revision, devices, onDone, onCancel }: {
  view: InstanceView; revision: InterfaceRevision; devices: InstalledDevice[]; onDone: (said: string) => void; onCancel: () => void;
}) {
  const { design, project } = view;
  const [off, setOff] = useState<string[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const box = useReviewBox();
  const chosen = devices.filter((x) => !off.includes(x.id));
  const key = chosen.map((x) => x.id).join(' ');
  /** What they send and read now goes into the specification, unless that is not wanted: else each of it is an error. */
  const [without, setWithout] = useState(false);
  const lacks = useMemo(() => (key ? takeIn(design, revision.id, key.split(' '), trialIds()) : undefined), [design, revision.id, key]);
  const adding = !without && !!lacks?.adds.length;
  const edit = useMemo(() => (d: InstanceDesign, newId: NewId): Edited => {
    const ids = key ? key.split(' ') : [];
    const first = adding ? takeIn(d, revision.id, ids, newId) : { design: d, problems: [], notes: [], revision };
    if (first.problems.length) return first;
    const { problems, design: next, notes } = inTurn(ids.map((id) => (x, give) => pinInterface(x, id, first.revision.id, give)))(first.design, newId);
    return problems.length ? { design: d, problems, notes: [] } : { design: next, problems, notes: [...first.notes, ...notes] };
  }, [key, revision, adding]);
  const trial = useMemo(() => {
    if (!key) return undefined;
    const done = { ...edit(design, trialIds()), choices: [] };
    return { ...done, parts: partsOf(design, done, key.split(' ')), project: projectWith(project, done.design) };
  }, [design, project, key, edit]);
  const outcome = useOutcome(project, trial?.project);
  const title = `${revision.name} ${revision.label}`;
  const gets = adding && lacks ? `${lacks.revision.name} ${lacks.revision.label}` : title;
  const names = list(chosen.map((x) => x.name ?? x.id));
  const apply = () => {
    const done = view.run(edit);
    setFailed(done.problems);
    if (!done.problems.length) onDone(`${names} ${chosen.length === 1 ? 'has' : 'have'} ${gets} now. Undo takes it back.`);
  };
  return (
    <section ref={box} tabIndex={-1} className="callout stack" aria-label={`Use ${title} for`} onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
      <fieldset className="inst-set">
        <legend>Use {title} for</legend>
        {devices.map((x) => (
          <label key={x.id} className="inst-tick">
            <input type="checkbox" checked={!off.includes(x.id)} onChange={(e) => setOff(e.target.checked ? off.filter((y) => y !== x.id) : [...off, x.id])} />
            <span>{x.name ?? x.id}</span>
          </label>
        ))}
      </fieldset>
      {lacks && lacks.adds.length > 0 && (
        <div>
          <label className="inst-tick"><input type="checkbox" checked={!without} onChange={(e) => setWithout(!e.target.checked)} /><span>{takeInText(design, revision, chosen.map((x) => x.id))}</span></label>
          {adding && <ul className="edit-list" aria-label={`Added to ${gets}`}>{lacks.adds.map((x) => <li key={x}>{x}</li>)}</ul>}
        </div>
      )}
      {trial && <ReviewParts parts={trial.parts} picks={NO_PICKS} onPicks={() => {}} />}
      {trial && trial.notes.filter((n) => n.kind !== 'value lost').map((n) => <p key={`${n.kind} ${n.record}`} className="warn">{n.text}</p>)}
      <ReviewEnd
        trial={trial} outcome={outcome} failed={failed} stays="Wiring, messages and sources stay."
        apply={chosen.length === 1 ? `Use it for ${names}` : `Use it for ${chosen.length} LRUs`} onApply={apply} onCancel={onCancel}
      />
    </section>
  );
}
