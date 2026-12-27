import type { Column } from '../../../core/bindings/columns';
import { pathRowText, type GridRow } from '../../../core/bindings/rows';

/** An entry in a cell that begins with a key that no target has. */
export interface Asked {
  row: GridRow;
  column: Column;
  text: string;
  prefix: string;
  path: string;
}

/** Which target was meant, or that the colon is part of the name. */
export function KeyPicker({ asked, columns, onAnswer }: { asked: Asked; columns: Column[]; onAnswer: (to?: { column: Column; path: string }) => void }) {
  const { row, column, text, prefix, path } = asked;
  return (
    <section
      className="callout warn stack" role="dialog" aria-label="Which endpoint" aria-modal="false"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onAnswer(); } }}
    >
      <p>No endpoint has the key <span className="mono">{prefix}</span>. Which endpoint is <span className="mono">{path || text}</span> for, as the name of {pathRowText(row)}?</p>
      <div className="row">
        {path.trim() && columns.map((c, i) => <button key={c.key} type="button" className="btn" autoFocus={i === 0} onClick={() => onAnswer({ column: c, path })}>{c.name}</button>)}
      </div>
      <div className="row">
        <button type="button" className="btn" autoFocus={!path.trim()} onClick={() => onAnswer({ column, path: text })}>Keep {text} as the name for {column.name}</button>
        <button type="button" className="btn quiet" onClick={() => onAnswer()}>Cancel</button>
      </div>
    </section>
  );
}
