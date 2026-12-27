import { useMemo } from 'react';
import { attentionOf, beforeReplacing } from '../../core/editSignal';
import { replacedBetween } from '../../core/replacedSignals';
import { useReports } from '../model/analysis';
import type { Project, Signal } from '../../core/model/types';

/** What the review of a replacement says needs attention, for one that waits to be committed. */
export function ReplacedAttention({ project, id }: { project: Project; id: string }) {
  const pair = useMemo(() => replacedBetween(project.committed, project).get(id), [project, id]);
  return pair ? <Attention project={project} {...pair} /> : null;
}

function Attention({ project, old, now }: { project: Project; old: Signal; now: Signal }) {
  const before = useMemo(() => beforeReplacing(project, old, now.id), [project, old, now]);
  const { state, reports, error } = useReports(before, project);
  const lines = useMemo(() => reports && attentionOf([before, reports[0]], [project, reports[1]], old, now), [before, project, reports?.[0], reports?.[1], old, now]);
  return (
    <div style={{ marginTop: 14 }} role="status">
      <h3 className={lines?.length ? 'warn' : undefined} style={{ fontSize: 14 }}>Needs attention afterwards</h3>
      {state === 'failed' ? <p className="error">The checks could not be run: {error}</p> : !lines ? <p className="muted">Checking…</p>
        : lines.length ? <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{lines.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="muted">Nothing found.</p>}
    </div>
  );
}
