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
import { readFigure } from '../../../lib/bulk/signals';
import { sharedRevisions } from '../../../lib/bulk/plan';
import { list } from '../../../../core/routing';
import { Grid, type GridColumn } from './Grid';

const UNIT: Partial<Record<ReqKey, string>> = { rateHz: 'Hz', latencyMs: 'ms', endToEndMs: 'ms' };
/** A figure with its own unit after it is read as the figure. With another unit it is left as typed, and `other` says why. */
function inUnits(typed: Record<string, ReqCells>, signalOf: (id: string) => Signal | undefined): { read: Record<string, ReqCells>; other: Record<string, ReqCells> } {
  const [read, other]: Record<string, ReqCells>[] = [{}, {}];
  for (const [id, cells] of Object.entries(typed)) for (const [k, text] of Object.entries(cells) as [ReqKey, string][]) {
    // Without a letter there is no unit to read, and an empty box takes the value away.
    const got = k !== 'description' && /[a-z°%]/i.test(text) ? readFigure(text, UNIT[k] ?? signalOf(id)?.unit) : undefined;
    if (got && 'problem' in got) other[id] = { ...other[id], [k]: got.problem };
    else read[id] = { ...read[id], [k]: got ? got.value : text };
  }
  return { read, other };
}

const WIDTH: Record<ReqKey, number> = { rateHz: 6, resolution: 8, latencyMs: 6, endToEndMs: 6, description: 28 };

/** What the signals of a description require, all in one table. Apply is one edit. */
export function RequirementTable({ signalIds, unlisted = 0, onClose, onDone }: { signalIds: string[]; /** Of these, how many the search or a filter hides on the page. */ unlisted?: number; onClose: () => void; onDone: (said: string) => void }) {
  const { project, update } = useProject();
  const [typed, setTyped] = useState<Record<string, ReqCells>>({});
  // A signal that is replaced on Apply takes its place in the description, so the rows are read as they are now.
  const signals = signalIds.map((id) => signalById(project, id)).filter((s): s is Signal => !!s && !s.retiredBy);
  const { read, other } = useMemo(() => inUnits(typed, (id) => signalById(project, id)), [project, typed]);
  const change = useMemo(() => changeRequirements(project, read), [project, read]);
  const bad = new Set([...Object.keys(change.problems), ...Object.keys(other)]).size;
  const shared = useMemo(() => sharedRevisions(project, change.project), [project, change]);
  useUnapplied(ENTRY_EDIT, 'Requirements', change.changed.length + bad > 0, onClose);
  const columns: GridColumn<ReqKey>[] = REQUIREMENTS.map((x) => ({ ...x, width: WIDTH[x.key], wrap: x.key === 'description' }));
  const apply = () => {
    if (!update((p) => changeRequirements(p, read).project)) return;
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
            return why ? { value: '', text: why } : { value: typed[s.id]?.[col] ?? stored(s, col), problem: other[s.id]?.[col] ?? change.problems[s.id]?.[col], ...(typed[s.id]?.[col] !== undefined && typed[s.id]![col]!.trim() !== stored(s, col) ? { was: stored(s, col) || 'empty' } : {}) };
          }}
          onChange={(edits) => setTyped((was) => edits.reduce((next, e) => ({ ...next, [e.row]: { ...next[e.row], [e.col]: e.value } }), was))}
        />
      </Editing>
      {unlisted > 0 && <p className="warn">The search or a filter hides {unlisted} of these {signals.length} signals on the page. All are listed here.</p>}
      {shared.length > 0 && <p className="callout warn">This changes {plural(shared.length, 'shared revision')}: {shared.map((x) => `${x.name}, which ${list(x.lrus)} ${x.lrus.length === 1 ? 'has' : 'have'}`).join('; ')}.</p>}
      {change.replaced.length > 0 && <div className="callout warn">
        <p>{change.replaced.length === 1 ? '1 signal is' : `${change.replaced.length} signals are`} committed, so a new signal takes the place of each, as on its own page. Messages, receivers, names in software and requirements go to the new one, as listed here. The old one is retired. Old commits and baselines keep it.</p>
        <BindingEffect before={project} after={change.project} />
        <ReplacedNames before={project} after={change.project} />
      </div>}
      {bad > 0 && <div className="row">
        <p className="error" role="status">{plural(bad, 'row has', 'rows have')} a problem.</p>
        <button type="button" className="btn" onClick={() => setTyped((was) => Object.fromEntries(Object.entries(was).filter(([id]) => !change.problems[id] && !other[id])))}>Leave {bad === 1 ? 'this row' : 'these rows'} as {bad === 1 ? 'it was' : 'they were'}</button>
      </div>}
      <div className="row">
        <Editing><button type="button" className="btn primary" disabled={bad > 0 || !change.changed.length} onClick={apply}>Apply to {plural(change.changed.length, 'signal')}</button></Editing>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </section>
  );
}
