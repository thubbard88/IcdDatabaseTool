import { useEffect, useMemo, useState } from 'react';
import type { Choice } from '../../../core/endToEndPath';
import { isResolved } from '../../../core/bindings/resolved';
import { recordingText, takesPart } from '../../../core/endToEndTakesPart';
import { Go } from '../../lib/router';
import type { Configuration, Project } from '../../../core/model/types';
import { ConfigurationPicker } from '../bindings/ConfigurationPicker';
import { useConfiguration } from '../bindings/useConfiguration';
import { Panel } from '../ui';
import '../bindings/bindings.css';

const NOT_MEASURED = 'Every delay and margin on this page is calculated or estimated from the design of the aircraft. None is a measurement of a bench, whichever configuration is chosen.';

/** The implementation, variables, boundaries to hardware and observers of the path under the chosen configuration. */
export function TakesPart({ project, choice }: { project: Project; choice: Choice }) {
  const [chosen] = useConfiguration();
  // Resolving a large aircraft takes seconds. The path is painted first, and this after it.
  const [ready, setReady] = useState<string>();
  const wanted = chosen?.id;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const frame = requestAnimationFrame(() => { timer = setTimeout(() => setReady(wanted), 0); });
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [wanted]);
  return (
    <Panel title="What takes part" note={<Go to="software">Open Signal bindings</Go>}>
      <ConfigurationPicker />
      {chosen && (ready === chosen.id || isResolved(project, chosen.id) ? <Part project={project} configuration={chosen} choice={choice} /> : <p className="muted" role="status">Working out what takes part…</p>)}
    </Panel>
  );
}

function Part({ project, configuration, choice }: { project: Project; configuration: Configuration; choice: Choice }) {
  const part = useMemo(() => takesPart(project, configuration, choice), [project, configuration, choice]);
  const nothing = recordingText(part);
  return (
    <>
      <p className="e2e-bench">{NOT_MEASURED}</p>
      <dl className="e2e-part">
        <dt>Implementation</dt>
        <dd>{part.ends.map((e) => <div key={e.role}>{e.role}: {e.lru} {e.runs}</div>)}</dd>
        <dt>Variables</dt>
        <dd>
          {part.ends.map((e) => (
            <div key={e.role}>{e.role}: {e.variable ? (e.variable.path ? <code>{e.variable.path}</code> : <span className="warn">No variable is bound</span>) : <span className="muted">None, as {e.lru} {e.runs}</span>}</div>
          ))}
        </dd>
        <dt>Boundary to hardware</dt>
        <dd>{part.boundary}</dd>
        <dt>Observers</dt>
        <dd>
          {nothing && <div>{nothing}</div>}
          {part.observed.map((o) => <div key={o.key}>{o.text}: <code>{o.name}</code></div>)}
        </dd>
        {part.diagnostics.length > 0 && (
          <>
            <dt>Said of this path</dt>
            <dd>{part.diagnostics.map((d) => <div key={`${d.code} ${d.message}`} className={d.level === 'error' ? 'error' : d.level === 'warning' ? 'warn' : undefined}>{d.message}</div>)}</dd>
          </>
        )}
      </dl>
    </>
  );
}
