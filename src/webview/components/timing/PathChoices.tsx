import type { ReceiverDelay } from '../../lib/endToEndDelay';
import { pathLabel } from '../../lib/timingCandidate';
import { refKey, refOf, type PathRef } from '../../lib/timingSelection';
import { outcomeText, outcomeTone } from '../../lib/timing';
import { Panel } from '../ui';

/** Shown when a link names a path that is not there: what is missing, and the paths that are. */
export function PathChoices({ problem, choices, onPick }: { problem: string; choices: ReceiverDelay[]; onPick: (ref: PathRef) => void }) {
  return (
    <Panel title="Choose a path">
      <p className="callout warn" role="alert">{problem} Nothing was selected in its place.</p>
      {choices.length === 0
        ? <p className="muted" style={{ marginTop: 10 }}>There is no other path to show.</p>
        : (
          <div className="tl-choices" role="group" aria-label="Paths that can be shown">
            {choices.map((r) => (
              <button key={refKey(refOf(r))} type="button" className="btn" onClick={() => onPick(refOf(r))}>
                <span>{pathLabel(r)}</span> <span className={`mono ${outcomeTone(r) ?? ''}`}>{outcomeText(r)}</span>
              </button>
            ))}
          </div>
        )}
    </Panel>
  );
}
