import { useState } from 'react';
import type { Governed } from '../../../core/model/governed';
import { labelProblem, type Candidate } from '../../../core/baselines';
import { releaseAct } from '../../../core/governed';
import { useProject } from '../../model/store';
import { ActForm } from './Act';
import { RecordedWith } from './RecordedWith';

export const AT_ONCE = 'This takes effect at once and cannot be withdrawn. A later release takes its place.';

/** The question before a release of a governed project, on Baselines. `why` is what stands in the way of any release now. */
export function Release({ g, candidate, unchanged, why, onDone, onCancel }: { g: Governed; candidate: Candidate; /** That the design is the one of the last release, see `sameDesignText`. */ unchanged?: string; why?: string; onDone: (label: string) => void; onCancel: () => void }) {
  const { project, saved } = useProject();
  const [label, setLabel] = useState(project.nextRelease);
  const bad = labelProblem(project, label);
  return (
    <ActForm
      label="Release" confirm="Confirm release" why={why ?? bad} changed={label !== project.nextRelease}
      // The server knows only the accepted warnings that are saved, and refuses a release that names another.
      act={() => releaseAct({ ...project, dispositions: saved.dispositions }, candidate, label, g, new Date().toISOString())}
      onDone={() => onDone(label.trim())} onCancel={onCancel}
    >
      <p>This freezes revision <span className="mono">{candidate.revision}</span>, checksum <span className="mono">{candidate.checksum.slice(0, 12)}</span>. {AT_ONCE}</p>
      {unchanged && <p className="warn">{unchanged}</p>}
      <label className="field" style={{ maxWidth: 320 }}><span>Label</span><input value={label} aria-invalid={!!bad} onChange={(e) => setLabel(e.target.value)} /></label>
      <RecordedWith account={g.account} />
    </ActForm>
  );
}
