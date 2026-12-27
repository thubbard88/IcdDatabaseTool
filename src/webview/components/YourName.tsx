import { useState, type CSSProperties } from 'react';
import { cleanName, nameProblem } from '../../core/people';
import { useProject } from '../model/store';

/**
 * The one name a person's saves, commits, releases and decisions carry. Known,
 * it is shown and can be changed; not yet known, it is asked for where it is
 * first needed, and remembered once used.
 */
export function useYourName(held?: [typed: string, setTyped: (name: string) => void]) {
  const { source, setName } = useProject();
  const own = useState('');
  // Text that a draft keeps outlives the form it is typed in.
  const [typed, setTyped]: [string, (name: string) => void] = held ?? own;
  const name = source.user ?? typed;
  return {
    name, typed, setTyped, known: source.user !== undefined, problem: nameProblem(name),
    /** Call when the name has been used. */
    remember: () => { if (source.user === undefined && !nameProblem(typed)) setName(cleanName(typed)); },
    change: () => setName(),
  };
}

export function NameField({ label, you, style, onEdit }: { label: string; you: ReturnType<typeof useYourName>; style?: CSSProperties; onEdit?: () => void }) {
  return (
    <>
      <label className="field" style={style}>
        <span>{label}</span>
        <input type="text" autoComplete="off" aria-label={label} readOnly={you.known} value={you.name} onChange={(e) => { you.setTyped(e.target.value); onEdit?.(); }} />
      </label>
      {you.known && <button type="button" className="btn" onClick={you.change} style={{ alignSelf: 'flex-end' }}>Change name</button>}
    </>
  );
}
