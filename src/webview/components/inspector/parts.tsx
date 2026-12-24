import type { ReactNode } from 'react';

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
