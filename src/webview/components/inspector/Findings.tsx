import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { QUIET_MS } from '../../lib/analyst';
import type { About, FindingsAbout } from '../../lib/recordFindings';
import { drawnLate } from '../../lib/returnSpot';
import { Go, currentRoute } from '../../lib/router';
import { checksOf } from '../../lib/shared';
import { useProject } from '../../model/store';
import type { Project } from '../../model/types';
import { TargetLink } from '../review/Inspector';
import { Level } from '../ui';
import { Mark, Section } from './parts';

/** Listed before the rest is asked for. */
const FIRST = 10;

/**
 * The checks run over the whole project, which takes a quarter of a second in a large one. They wait for a pause, so that neither going
 * through a list nor typing is held up. Findings of an earlier version are never shown meanwhile. `useAnalysis` is not for here: the first
 * view that asks it waits for the results, which would hold up the first selection.
 */
export function Findings({ id, what, of }: { id: string; /** Such as "signal". */ what: string; of: (p: Project, id: string) => FindingsAbout }) {
  const { project } = useProject();
  const [all, setAll] = useState(false);
  const { screen } = currentRoute();
  const [checked, setChecked] = useState<Project>();
  const ready = checked === project || checksOf.known(project);
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setChecked(project), QUIET_MS);
    return () => clearTimeout(timer);
  }, [ready, project, id]);
  const found = useMemo(() => (ready ? of(project, id) : undefined), [ready, project, id, of]);
  useLayoutEffect(() => { if (found) drawnLate(); }, [found]);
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
