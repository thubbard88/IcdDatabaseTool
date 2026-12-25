import type { Column } from '../../lib/bindings/columns';
import { allTargets } from '../../lib/bindings/data';
import { leaving } from '../../lib/openEdits';
import { useProject } from '../../model/store';
import { Chip } from '../ui';
import { TargetManager } from './TargetManager';

/** Which columns are shown, and the targets they are of. */
export function TargetBar({ columns, hidden, onHidden, open, onOpen: setOpen }: {
  columns: Column[]; hidden: string[]; onHidden: (keys: string[]) => void;
  /** The panel that is open below the bar. */
  open?: 'manage' | 'add'; onOpen: (open?: 'manage' | 'add') => void;
}) {
  const { project: p } = useProject();
  if (p.integrationNewer !== undefined) return <p className="callout warn bd-whole">Targets and signal bindings were made by a newer version of ICD Workbench, and only what the design holds is shown. Update the extension.</p>;
  /** What closes the panel asks first, while a new target is half typed. */
  const show = (next?: 'manage' | 'add') => leaving(() => setOpen(next), 'add-target');
  const toggle = (next: 'manage' | 'add') => show(open === next ? undefined : next);
  const recorders = allTargets(p).filter((t) => t.kind === 'observer' && !t.retired);
  return (
    <>
      <div className="chips" role="group" aria-label="Columns">
        {columns.filter((c) => c.shown(p)).map((c) => (
          <Chip key={c.key} pressed={!hidden.includes(c.key)} onClick={() => onHidden(hidden.includes(c.key) ? hidden.filter((x) => x !== c.key) : [...hidden, c.key])}>{c.name}</Chip>
        ))}
      </div>
      <button type="button" className="btn" aria-expanded={open === 'manage'} onClick={() => toggle('manage')}>Manage targets</button>
      <button type="button" className="btn" aria-expanded={open === 'add'} onClick={() => toggle('add')}>+ Add target</button>
      {open && <TargetManager key={open} adding={open === 'add'} onClose={() => show()} />}
      {!p.targets?.some((t) => !allTargets({}).some((x) => x.id === t.id)) && <p className="muted bd-whole">Add a target to name these signals in a simulation or on a bench.</p>}
      {recorders.length > 0 && <p className="muted bd-whole">{recorders.map((t) => t.name).join(', ')}: a target that records has no column yet. Its bindings come later.</p>}
    </>
  );
}
