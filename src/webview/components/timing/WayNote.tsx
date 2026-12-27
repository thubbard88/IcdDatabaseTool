import type { AnalogDelay } from '../../../core/analogDelay';
import type { ReceiverDelay } from '../../../core/endToEndDelay';
import { OTHER_CONNECTION, RULE_LEFT, wayToLimit } from '../../../core/provable';
import { policyIn } from '../../../core/releasePolicy';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';

/** The way to the form of the release policy, for a path that only another rule lets through. */
export const ToPolicy = () => <Go to="baselines" target={{ show: 'policy' }}>Open the release policy</Go>;

/** What ends an estimate: the field to fill in, or that there is none and what is left. The release policy is named only where it holds this path. */
export function WayNote({ result: r }: { result: ReceiverDelay | AnalogDelay }) {
  const { project } = useProject();
  const way = wayToLimit(project, r);
  if (!way) return null;
  const held = r.limitMs !== undefined && policyIn(project)?.policy?.rules.estimated === 'block';
  if (way.place) return <>{way.text} {held && 'The release policy blocks a release until then. '}<Go to={way.place.screen} param={way.place.param} target={way.place.target}>Go to the field</Go></>;
  return <>{way.text} What is left is {OTHER_CONNECTION}{held ? <>, or {RULE_LEFT.estimated}. <ToPolicy /></> : '.'}</>;
}
