import { useState } from 'react';
import type { Column } from '../../../core/bindings/columns';
import { isBuiltIn } from '../../../core/bindings/data';
import { useProject } from '../../model/store';
import { Go } from '../../lib/router';
import { leaving } from '../../lib/openEdits';
import { Chip } from '../ui';
import { AddEndpoints } from '../endpoints/AddEndpoints';
import { Editing } from '../readOnly/Editing';

/** Which columns are shown, and the endpoints they are of. */
export function TargetBar({ columns, hidden, onHidden }: { columns: Column[]; hidden: string[]; onHidden: (keys: string[]) => void }) {
  const { project: p } = useProject();
  const [adding, setAdding] = useState(false);
  if (p.integrationNewer !== undefined) return <p className="callout warn bd-whole">Endpoints and signal bindings were made by a newer version of ICD Workbench, and only what the design holds is shown. Update the extension.</p>;
  return (
    <>
      <div className="chips" role="group" aria-label="Columns">
        {columns.filter((c) => c.shown(p)).map((c) => (
          <Chip key={c.key} pressed={!hidden.includes(c.key)} onClick={() => onHidden(hidden.includes(c.key) ? hidden.filter((x) => x !== c.key) : [...hidden, c.key])}>{c.name}</Chip>
        ))}
      </div>
      <Go to="endpoints" className="btn">Manage endpoints</Go>
      <Editing><button type="button" className="btn" aria-expanded={adding} onClick={() => (adding ? leaving(() => setAdding(false), 'add-endpoint') : setAdding(true))}>+ Add endpoint…</button></Editing>
      {adding && <div className="bd-whole"><AddEndpoints onClose={() => setAdding(false)} onAdded={(ids) => onHidden(hidden.filter((x) => !ids.includes(x)))} /></div>}
      {!p.targets?.some((t) => !isBuiltIn(t.id)) && <p className="muted bd-whole">Add an endpoint to name these signals in a simulation or on a bench.</p>}
    </>
  );
}
