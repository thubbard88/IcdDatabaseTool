import { useState } from 'react';
import type { Column } from '../../../core/bindings/columns';
import type { GridRow } from '../../../core/bindings/rows';
import { closest, listed, symbolListOf } from '../../../core/bindings/symbols';
import { isObserver } from '../../../core/bindings/edit';
import type { Project, SignalBinding, SymbolList } from '../../../core/model/types';
import { Editing } from '../readOnly/Editing';

/** The list that does not have the name of this cell. A recorder's name is found by one of its earlier ones too. */
export function missingFrom(p: Project, column: Column, row: GridRow): { list: SymbolList; name: string } | undefined {
  const list = symbolListOf(p, column.target);
  const bound = list && column.bound(p, row)?.bound;
  if (!bound?.path.trim()) return undefined;
  const earlier = isObserver(p, column.target) ? (bound as Partial<SignalBinding>).alternates ?? [] : [];
  return [bound.path, ...earlier].some((x) => listed(list!, x.trim())) ? undefined : { list: list!, name: bound.path };
}

/**
 * The names of the list that are nearest to one that it does not have, each with a button that takes it. In a cell of a
 * table they are looked for on demand.
 */
export function ClosestNames({ list, name, of, onTake, folded }: { list: SymbolList; name: string; /** "[Mach] at FCC-A", for the label of a button. */ of: string; onTake: (name: string) => void; folded?: boolean }) {
  const [open, setOpen] = useState(!folded);
  const near = open ? closest(list, name) : [];
  return (
    <div className="ep-closest">
      {folded && <button type="button" className="jump" aria-expanded={open} onClick={() => setOpen(!open)}>Closest names<span className="sr-only"> to {name}, {of}</span></button>}
      {open && !near.length && <span className="bd-detail">No name in the list is close.</span>}
      {open && near.length > 0 && !folded && <span className="bd-detail">Closest in the list:</span>}
      <Editing>
        {near.map((x) => <button key={x} type="button" className="btn ep-take" onClick={() => onTake(x)}>Use <span className="mono">{x}</span><span className="sr-only"> for {of}</span></button>)}
      </Editing>
    </div>
  );
}
