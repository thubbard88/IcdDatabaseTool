import { useMemo, useState } from 'react';
import type { Signal } from '../../../../core/model/types';
import { changeRequirements, REQUIREMENTS, stored, without, type ReqCells, type ReqKey } from '../../../../core/descriptions/table/requirements';
import { applied } from '../../../lib/openEdits';
import { plural, signalById } from '../../../../core/routing';
import { useProject } from '../../../model/store';
import { BindingEffect } from '../../bindings/BindingEffect';
import { ReplacedNames } from '../../bindings/ReplacedNames';
import { Editing } from '../../readOnly/Editing';
import { useUnapplied } from '../../Unapplied';
import { ENTRY_EDIT } from '../EntryForm';
import { Grid, type GridColumn } from './Grid';

const WIDTH: Record<ReqKey, number> = { rateHz: 6, resolution: 8, latencyMs: 6, endToEndMs: 6, description: 28 };

/** What the signals of a description require, all in one table. Apply is one edit. */
export function RequirementTable({ signalIds, onClose, onDone }: { signalIds: string[]; onClose: () => void; onDone: (said: string) => void }) {
  const { project, update } = useProject();
  const [typed, setTyped] = useState<Record<string, ReqCells>>({});
  // A signal that is replaced on Apply takes its place in the description, so the rows are read as they are now.
  const signals = signalIds.map((id) => signalById(project, id)).filter((s): s is Signal => !!s && !s.retiredBy);
  const change = useMemo(() => changeRequirements(project, typed), [project, typed]);
  const bad = Object.keys(change.problems).length;
  useUnapplied(ENTRY_EDIT, 'Requirements', change.changed.length + bad > 0, onClose);
  const columns: GridColumn<ReqKey>[] = REQUIREMENTS.map((x) => ({ ...x, width: WIDTH[x.key], wrap: x.key === 'description' }));
  const apply = () => {
    if (!update((p) => changeRequirements(p, typed).project)) return;
    applied(ENTRY_EDIT);
    onDone(`Changed ${plural(change.changed.length, 'signal')}. Undo takes it back.`);
  };
  return (
    <section className="panel stack" aria-label="Requirements of the signals" onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onClose(); }}>
      <div className="panel-head"><h2>Requirements of the signals</h2><span className="note">What the aircraft requires, for every LRU that uses them</span></div>
      <Editing>
        <Grid
          label="Requirements of the signals" first="Signal" begin columns={columns}
          rows={signals.map((s) => ({ key: s.id, name: s.name, ...(change.replaced.includes(s.name) ? { note: 'Will be replaced' } : {}) }))}
          cell={(row, col) => {
            const s = signalById(project, row.key)!;
            const why = without(s, col);
            return why ? { value: '', text: why } : { value: typed[s.id]?.[col] ?? stored(s, col), problem: change.problems[s.id]?.[col] };
          }}
          onChange={(edits) => setTyped((was) => edits.reduce((next, e) => ({ ...next, [e.row]: { ...next[e.row], [e.col]: e.value } }), was))}
        />
      </Editing>
      {change.replaced.length > 0 && <div className="callout warn">
        <p>{change.replaced.length === 1 ? '1 signal is' : `${change.replaced.length} signals are`} committed, so a new signal takes the place of each, as on its own page. Messages, receivers, names in software and requirements go to the new one, as listed here. The old one is retired. Old commits and baselines keep it.</p>
        <BindingEffect before={project} after={change.project} />
        <ReplacedNames before={project} after={change.project} />
      </div>}
      {bad > 0 && <p className="error" role="status">{plural(bad, 'row has', 'rows have')} a problem.</p>}
      <div className="row">
        <Editing><button type="button" className="btn primary" disabled={bad > 0 || !change.changed.length} onClick={apply}>Apply to {plural(change.changed.length, 'signal')}</button></Editing>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </section>
  );
}
