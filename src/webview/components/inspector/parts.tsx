import { useState, type ReactNode } from 'react';

/** Small parts for what stands in the properties panel. */

export function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="inspector-section">
      <div className="inspector-title"><h3>{title}</h3>{note && <span className="muted">{note}</span>}</div>
      {children}
    </section>
  );
}

/** Where a value comes from when it is not one that is entered for this record. */
export function Mark({ kind, from, title }: { kind: 'inherited' | 'computed'; from?: string; title: string }) {
  return <span className="origin" title={title}>{kind}{from && ` from ${from}`}</span>;
}

export interface Fact {
  label: string;
  /** Undefined says that nothing is recorded. */
  value: ReactNode | undefined;
  /** What to say then, where "Not set" would be wrong. An `optional` value that is not given is no gap. */
  absent?: string;
  optional?: boolean;
  mark?: ReactNode;
  below?: ReactNode;
}

export function Facts({ of }: { of: Fact[] }) {
  return (
    <dl className="facts">
      {of.map(({ label, value, absent = 'Not set', optional, mark, below }) => (
        <div key={label}>
          <dt>{label} {mark}</dt>
          <dd>{value === undefined || value === '' ? <span className={optional ? 'muted' : 'warn'}>{absent}</span> : value}{below && <div>{below}</div>}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A record that was deleted while it was selected, or that a link still names. Nothing takes its place. */
export function Gone({ id, what, onClear }: { id: string; what: string; onClear: () => void }) {
  return (
    <>
      <h2 tabIndex={-1}>{id}</h2>
      <p className="warn" role="status">This {what} is not in the project any more. Nothing else is shown in its place. Undo brings it back if you have just deleted it.</p>
      <button type="button" className="btn" onClick={onClear}>Clear the selection</button>
    </>
  );
}

const FIRST = 8;
/** A list whose end is asked for, so that a record with hundreds of lines opens as fast as one with three. */
export function More({ label, of }: { label: string; of: ReactNode[] }) {
  const [all, setAll] = useState(false);
  if (!of.length) return null;
  return (
    <>
      <ul className="inspector-list" aria-label={label}>{all ? of : of.slice(0, FIRST)}</ul>
      {!all && of.length > FIRST && <div><button type="button" className="btn" onClick={() => setAll(true)}>Show all {of.length}</button></div>}
    </>
  );
}

/** Above a list whose search or filter hides the selected record, with the way to see it. */
export function Unlisted({ what, selected, places, known, onShow }: { what: string; selected: string; places: readonly (readonly [string, string])[]; known: boolean; onShow: () => void }) {
  if (!known || places.some(([, id]) => id === selected)) return null;
  return <p className="secondary" style={{ marginBottom: 8 }}>The selected {what} is not among those listed. <button type="button" className="sig-link" onClick={onShow}>Show it</button></p>;
}
