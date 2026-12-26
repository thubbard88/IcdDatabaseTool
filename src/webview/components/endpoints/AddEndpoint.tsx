import { useEffect, useRef, useState } from 'react';
import { allTargets } from '../../lib/bindings/data';
import { leaving } from '../../lib/openEdits';
import { useProject } from '../../model/store';
import { TargetManager } from '../bindings/TargetManager';
import { Editing } from '../readOnly/Editing';

/** Adding a software endpoint without leaving the page. One that is added is shown at once. */
export function AddEndpoint({ onAdded }: { onAdded: (targets: string[]) => void }) {
  const { project } = useProject();
  const [open, setOpen] = useState(false);
  const ids = allTargets(project).map((t) => t.id);
  const known = useRef(ids);
  useEffect(() => {
    const added = ids.filter((id) => !known.current.includes(id));
    known.current = ids;
    if (open && added.length) onAdded(added);
  }, [ids.join(' ')]);
  if (project.integrationNewer !== undefined) return <p className="callout warn bd-whole">The software endpoints and their variables were made by a newer version of ICD Workbench, and only what is in the ICD is shown. Update the extension.</p>;
  const toggle = () => leaving(() => setOpen(!open), 'add-target');
  return (
    <>
      <Editing><button type="button" className="btn quiet" aria-expanded={open} onClick={toggle}>+ Add endpoint</button></Editing>
      {open && <TargetManager adding onClose={toggle} />}
    </>
  );
}
