import type { Evaluation, Reason } from '../../../core/releaseEvaluation';
import { Go } from '../../lib/router';
import { Lines } from '../Lines';
import { Panel } from '../ui';

const GROUPS: [effect: Reason['effect'], title: string, none?: string][] = [
  ['blocks', 'Blocks the release', 'Nothing blocks it.'], ['reported', 'Listed, does not block'], ['optional', 'Optional files that will be skipped'], ['accepted', 'Accepted with a reason'],
];

/** What `evaluateRelease` found by the release policy, in its own words and order. */
export function Reasons({ evaluation }: { evaluation: Evaluation }) {
  return (
    <>
      {GROUPS.map(([effect, title, none]) => {
        const reasons = evaluation.reasons.filter((r) => r.effect === effect);
        if (!reasons.length && !none) return null;
        return (
          <Panel key={effect} title={title} note={`${reasons.length}`}>
            <Lines
              none={none ?? ''} items={reasons} keyOf={(r) => r.key}
              line={(r) => (
                <div data-reason={r.key} data-effect={r.effect}>
                  <strong>{r.item}</strong>: {r.text}
                  <div className="muted">{r.mend}</div>
                  {r.place && <Go to={r.place.screen} param={r.place.param} target={r.place.target} aria-label={`Open ${r.item}: ${r.text}`}>Open</Go>}
                  {/* A loss is accepted where it is listed with the last baseline, not on the record itself. */}
                  {effect === 'blocks' && (r.rule === 'coverage' || r.rule === 'retired') && <> <Go to="baselines" target={{ show: 'compare' }}>Accept it on Baselines</Go></>}
                </div>
              )}
            />
          </Panel>
        );
      })}
      {!evaluation.base && <p style={{ fontSize: 13 }}>This is the first release, so there is nothing to compare with for lost coverage.</p>}
    </>
  );
}
