import { useState } from 'react';
import { releaseTogether, releaseTogetherProblems, workingDefinitions } from '../../../core/instances/interfaceEdit';
import type { InstanceDesign, InterfaceRevision } from '../../../core/instances/types';
import { definitionRevision } from '../../../core/instances/values';
import { list, plural } from '../../../core/routing';
import type { InstanceView } from '../../lib/instances/view';
import { ReleaseForm } from './Revisions';

/** The message definitions that a release of a description takes along. */
export function ReleasedToo({ design: d, revision }: { design: InstanceDesign; /** InterfaceRevision.id */ revision: string }) {
  const along = workingDefinitions(d, revision).map((id) => { const m = definitionRevision(d, id)!; return `${m.name} ${m.label}`; });
  return along.length > 0 && <p>This also releases {plural(along.length, 'message definition')}: {list(along)}.</p>;
}

/** The release of a description where another form waits for it, so that the form stays with what was entered in it. */
export function ReleaseHere({ view, revision: r, onReleased, onCancel }: { view: InstanceView; revision: InterfaceRevision; onReleased: (said: string) => void; onCancel: () => void }) {
  const [failed, setFailed] = useState<string[]>([]);
  return (
    // Escape closes this form and not the one around it.
    <div onKeyDown={(e) => { if (e.key === 'Escape') e.stopPropagation(); }}>
      <ReleaseForm
        revision={r} problems={releaseTogetherProblems(view.design, r.id)} note={<ReleasedToo design={view.design} revision={r.id} />} failed={failed} onCancel={onCancel}
        onRelease={(by) => { setFailed([]); view.release((d) => releaseTogether(d, r.id, by, new Date().toISOString()), (how) => (how.ok ? onReleased(`Released ${list(how.names)}, and saved.`) : setFailed(how.problems))); }}
      />
    </div>
  );
}
