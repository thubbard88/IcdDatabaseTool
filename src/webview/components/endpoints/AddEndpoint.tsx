import { leaving } from '../../lib/openEdits';
import { useProject } from '../../model/store';
import { Editing } from '../readOnly/Editing';
import { AddEndpoints } from './AddEndpoints';

/** Adding software endpoints without leaving the page. Those that are added are shown at once. */
export function AddEndpoint({ open, setOpen, onAdded }: { open: boolean; setOpen: (open: boolean) => void; onAdded: (targets: string[]) => void }) {
  const { project } = useProject();
  if (project.integrationNewer !== undefined) return <p className="callout warn bd-whole">The software endpoints and their variables were made by a newer version of ICD Workbench, and only what is in the ICD is shown. Update the extension.</p>;
  return (
    <>
      <Editing><button type="button" className="btn quiet" aria-expanded={open} onClick={() => (open ? leaving(() => setOpen(false), 'add-endpoint') : setOpen(true))}>+ Add endpoint…</button></Editing>
      {open && <div className="bd-whole ep-adding"><AddEndpoints onClose={() => setOpen(false)} onAdded={onAdded} /></div>}
    </>
  );
}
