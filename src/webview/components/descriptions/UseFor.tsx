import { useMemo, useState } from 'react';
import { projectWith } from '../../lib/editRecords';
import { pinInterface } from '../../lib/instances/installations';
import { inTurn, trialIds } from '../../lib/instances/sharedEdit';
import type { InstalledDevice, InterfaceRevision } from '../../lib/instances/types';
import type { InstanceView } from '../../lib/instances/view';
import { list } from '../../lib/routing';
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
  const edit = useMemo(() => inTurn((key ? key.split(' ') : []).map((id) => (d, newId) => pinInterface(d, id, revision.id, newId))), [key, revision.id]);
  const trial = useMemo(() => {
    if (!key) return undefined;
    const done = { ...edit(design, trialIds()), choices: [] };
    return { ...done, parts: partsOf(design, done, key.split(' ')), project: projectWith(project, done.design) };
  }, [design, project, key, edit]);
  const outcome = useOutcome(project, trial?.project);
  const title = `${revision.name} ${revision.label}`;
  const names = list(chosen.map((x) => x.name ?? x.id));
  const apply = () => {
    const done = view.run(edit);
    setFailed(done.problems);
    if (!done.problems.length) onDone(`${names} ${chosen.length === 1 ? 'has' : 'have'} ${title} now. Undo takes it back.`);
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
      {trial && <ReviewParts parts={trial.parts} picks={NO_PICKS} onPicks={() => {}} />}
      {trial && trial.notes.filter((n) => n.kind !== 'value lost').map((n) => <p key={`${n.kind} ${n.record}`} className="warn">{n.text}</p>)}
      <ReviewEnd
        trial={trial} outcome={outcome} failed={failed} stays="Wiring, messages and sources stay."
        apply={chosen.length === 1 ? `Use it for ${names}` : `Use it for ${chosen.length} LRUs`} onApply={apply} onCancel={onCancel}
      />
    </section>
  );
}
