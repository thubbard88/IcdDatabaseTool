import { useState } from 'react';
import type { Design, Project } from '../../../../core/model/types';
import { Comparison } from './Comparison';

/** The button that shows two versions of the blocks on the diagram. Nothing at all where neither has blocks. */
export function OnDiagram({ project, before, after, names }: { project: Project; before: Pick<Design, 'blocks' | 'blockTypes'>; after: Pick<Design, 'blocks' | 'blockTypes'>; names: [string, string] }) {
  const [open, setOpen] = useState(false);
  if (!before.blocks?.length && !after.blocks?.length) return null;
  return (
    <div style={{ marginTop: 12 }}>
      <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide the blocks on the diagram' : 'Compare the blocks on the diagram'}</button>
      {open && <div style={{ marginTop: 10 }}><Comparison key={names.join('\n')} project={project} before={before} after={after} names={names} /></div>}
    </div>
  );
}
