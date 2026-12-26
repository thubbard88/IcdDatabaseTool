import { useState } from 'react';
import type { Column } from '../../lib/bindings/columns';
import { Chip } from '../ui';

/** Which endpoints are shown, of all that there are. */
export function ChooseEndpoints({ all, shown, onShown }: { all: Column[]; shown: Column[]; onShown: (targets: string[]) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>Choose endpoints</button>
      {open && (
        <div className="chips bd-whole" role="group" aria-label="Choose endpoints">
          {all.map((c) => <Chip key={c.key} pressed={shown.includes(c)} onClick={() => onShown(all.filter((x) => (x === c) !== shown.includes(x)).map((x) => x.target))}>{c.name}</Chip>)}
        </div>
      )}
    </>
  );
}
