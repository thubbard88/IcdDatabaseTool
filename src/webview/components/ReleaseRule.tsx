import { policyIn } from '../../core/releasePolicy';
import { standingOf, standingText } from '../../core/people';
import type { Target } from '../../core/places';
import { useProject } from '../model/store';
import { ChoosePolicy, PolicyHere } from './policy/ReleasePolicy';
import { Editing } from './readOnly/Editing';

type Rule = 'warn' | 'block';

/** What a missing approval does to a release. Part of the project, so that it is the same for everyone. */
export function ReleaseRule({ target }: { target?: Target }) {
  const { project } = useProject();
  const found = policyIn(project);
  // With a policy the rule is one of its rules, and is changed with it. The button stays in its place, so that the focus
  // comes back to it after the first choice.
  return (
    <div className="stack" style={{ gap: 6 }}>
      {found ? <PolicyHere /> : <ApprovalRule />}
      <ChoosePolicy label={!found ? 'Choose a release policy' : found.error !== undefined ? 'Choose a new release policy' : 'Change the release policy'} target={target} />
    </div>
  );
}

function ApprovalRule() {
  const { project, saved, update } = useProject();
  const rule: Rule = project.missingApprovals ?? 'warn';
  const standing = standingOf(project, saved, ['missingApprovals']);
  const eased = saved.missingApprovals === 'block' && rule === 'warn';
  return (
    <Editing>
    <div className="stack" style={{ gap: 6 }}>
      <label className="field" style={{ maxWidth: 420 }}>
        <span>When an approval is missing</span>
        <select value={rule} aria-describedby="release-rule" onChange={(e) => { const missingApprovals = e.target.value as Rule; update((p) => ({ ...p, missingApprovals })); }}>
          <option value="warn">Warn, and allow the release</option>
          <option value="block">Block the release</option>
        </select>
      </label>
      <div id="release-rule" className="muted" style={{ fontSize: 13 }}>
        This is stored with the project and applies to everyone who works on it.{' '}
        {project.missingApprovals === undefined && saved.missingApprovals === undefined ? 'It has not been changed.' : `${standingText(standing)}.`}
        {eased && <span className="warn"> Releases stay blocked until you save this.</span>}
      </div>
    </div>
    </Editing>
  );
}
