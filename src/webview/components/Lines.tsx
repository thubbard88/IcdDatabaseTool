import { useState, type ReactNode } from 'react';

const FIRST = 10;

/** A list of findings and the like: the first few, and the rest when asked for. */
export function Lines<T>({ items, none, keyOf, line }: { items: T[]; none: string; keyOf: (x: T, i: number) => string; line: (x: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  if (!items.length) return <p style={{ fontSize: 13 }}>{none}</p>;
  return (
    <>
      <ul className="as-list" style={{ paddingLeft: 0, listStyle: 'none' }}>{(all ? items : items.slice(0, FIRST)).map((x, i) => <li key={keyOf(x, i)} style={{ marginBottom: 8 }}>{line(x)}</li>)}</ul>
      {!all && items.length > FIRST && <button type="button" className="btn" onClick={() => setAll(true)}>Show all {items.length}</button>}
    </>
  );
}
