import { fixGuide, beginFix } from '../../lib/fixLatencySession';
import type { Origin } from '../../lib/guided/session';
import { Go } from '../../lib/router';
import { plural } from '../../../core/routing';
import { deliveriesOf } from '../../../core/shared';
import type { PathRef } from '../../../core/timingSelection';
import { nextUnresolved, unresolvedOf } from '../../../core/unresolved';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';

/** On to the next delivery that is late or cannot be judged, with the same place to go back to. */
export function NextDelivery({ project, after, origin }: { project: Project; after?: PathRef; origin: Origin }) {
  const { opening, source } = useProject();
  const all = deliveriesOf(project);
  const next = nextUnresolved(all, after);
  const { elsewhere } = unresolvedOf(all);
  const go = () => {
    // What was applied is done with. A draft with something in it is asked about.
    const s = fixGuide.current();
    if (s && fixGuide.isApplied(s, project)) fixGuide.end();
    beginFix(project, { opening, folder: source.folder }, origin, { ref: next!.ref });
  };
  return (
    <>
      {next ? <button type="button" className="btn" onClick={go}>Next: {next.name} to {next.ref.receiver} on {next.bus}, {next.state}</button> : <span className="as-hint">No other delivery over a bus is late or open.</span>}
      {elsewhere > 0 && <span className="as-hint">{plural(elsewhere, 'delivery', 'deliveries')} without a delay over a bus: <Go to="health" param="latency">see Health</Go></span>}
    </>
  );
}
