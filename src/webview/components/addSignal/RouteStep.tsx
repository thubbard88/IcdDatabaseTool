import { draftPublishers } from '../../lib/addSignal';
import { RESULT_MEANING, type RouteCheck, type RouteResult, type SetupTarget } from '../../lib/addSignalRoutes';
import { ADD_SIGNAL } from '../../lib/addSignalSession';
import { unstage, withStaged } from '../../../core/hardware';
import { list } from '../../../core/routing';
import { Panel } from '../ui';
import { StagedPanel } from '../guided/StagedPanel';
import { RoutesPanel } from './RoutesPanel';
import type { StepProps } from './SignalStep';

export function RouteStep({ base, draft, edit, problems, check, onSetup }: StepProps & { check: RouteCheck; onSetup: (t: SetupTarget) => void }) {
  const publisher = list(draftPublishers(base, draft));
  const hardware = withStaged(base, draft.staged).project;
  return (
    <div className="as-body two">
      <div className="as-main">
        <RoutesPanel publisher={publisher} check={check} hardware={hardware} problems={problems} caller={ADD_SIGNAL} onChoose={(receiver, buses) => edit((d) => ({ ...d, routes: { ...d.routes, [receiver]: buses } }))} onSetup={onSetup} />
      </div>
      <aside className="as-side" aria-label="About the physical check">
        <StagedPanel hardware={hardware} staged={draft.staged} problems={check.staged} onRemove={(i) => edit((d) => ({ ...d, staged: unstage(base, d.staged, i) }))} />
        <Panel title="What the results mean">
          <dl className="kv">{(Object.keys(RESULT_MEANING) as RouteResult[]).map((k) => <div key={k} style={{ display: 'block' }}><dt>{k}</dt><dd style={{ textAlign: 'left' }}>{RESULT_MEANING[k]}</dd></div>)}</dl>
          <p className="as-hint as-gap">A compatible route delivers nothing yet. The signal is delivered once it has a field in step 4.</p>
        </Panel>
      </aside>
    </div>
  );
}
