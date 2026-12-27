import { useLayoutEffect, useMemo, useState } from 'react';
import type { About, FindingsAbout } from '../../lib/recordFindings';
import { drawnLate } from '../../lib/returnSpot';
import { Go, currentRoute } from '../../lib/router';
import { AnalysisNote, useAnalysis } from '../../model/analysis';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { TargetLink } from '../review/Inspector';
import { Level } from '../ui';
import { Mark, Section } from './parts';

/** Listed before the rest is asked for. */
const FIRST = 10;

/** In a large project the checks run in a pause, so that neither going through a list nor typing is held up. Findings of an earlier version are never shown here. */
export function Findings({ id, what, of }: { id: string; /** Such as "signal". */ what: string; of: (p: Project, id: string) => FindingsAbout }) {
  const { project } = useProject();
  const [all, setAll] = useState(false);
  const { screen } = currentRoute();
  const { state } = useAnalysis(true);
  const found = useMemo(() => (state === 'current' ? of(project, id) : undefined), [state, project, id, of]);
  useLayoutEffect(() => { if (found) drawnLate(); }, [found]);
  if (state === 'failed') return <Section title="Findings"><AnalysisNote /></Section>;
  if (!found) return <Section title="Findings"><p className="muted">Checking…</p></Section>;
  const one = ({ finding: f, accepted }: About) => (
    <li key={f.id}>
      <Level level={f.level} />{accepted && <span className="muted"> Accepted</span>} {f.text}
      <div className="row">
        {f.targets.length === 1 && f.targets[0].screen !== screen && <TargetLink project={project} finding={f} target={f.targets[0]} name={`inspector:${f.id}`} onLeave={() => {}}>{f.targets[0].action === 'Open' ? `Open ${f.targets[0].label}` : f.targets[0].action}</TargetLink>}
        <Go to="checks" target={{ finding: f.id }} aria-label={`Show in Checks: ${f.item}`}>Show in Checks</Go>
      </div>
    </li>
  );
  return (
    <Section title="Findings" note={<Mark kind="computed" title="Worked out by the workbench from the whole project" />}>
      {found.own.length ? <ul className="inspector-list" aria-label={`Findings about this ${what}`}>{(all ? found.own : found.own.slice(0, FIRST)).map(one)}</ul> : <p className="muted">The checks find nothing about this {what}.</p>}
      {!all && found.own.length > FIRST && <button type="button" className="btn" onClick={() => setAll(true)}>Show all {found.own.length} findings</button>}
      {found.inherited.map((x) => (
        <div key={x.message}>
          <p className="secondary">About {x.message} as a whole</p>
          <ul className="inspector-list" aria-label={`Findings about ${x.message}`}>{x.found.map(one)}</ul>
        </div>
      ))}
    </Section>
  );
}
