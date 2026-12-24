import { useDeferredValue, useLayoutEffect, useMemo, useState } from 'react';
import type { About, FindingsAbout } from '../../lib/recordFindings';
import { drawnLate } from '../../lib/returnSpot';
import { Go, routeNow } from '../../lib/router';
import { useProject } from '../../model/store';
import type { Project } from '../../model/types';
import { TargetLink } from '../review/Inspector';
import { Level } from '../ui';
import { Mark, Section } from './parts';

/** Listed before the rest is asked for. */
const FIRST = 10;

/** The checks run over the whole project, which can take a moment in a large one. The rest is shown meanwhile, and findings of an earlier version never are. */
export function Findings({ id, what, of }: { id: string; /** Such as "signal". */ what: string; of: (p: Project, id: string) => FindingsAbout }) {
  const { project } = useProject();
  const [all, setAll] = useState(false);
  const { screen } = routeNow();
  const checked = useDeferredValue<Project | undefined>(project, undefined);
  const ready = checked === project;
  const found = useMemo(() => (ready && checked ? of(checked, id) : undefined), [ready, checked, id, of]);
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
