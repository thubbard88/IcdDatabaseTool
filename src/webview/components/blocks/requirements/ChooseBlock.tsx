import { useMemo, useState } from 'react';

/** A list of blocks to choose one from, and the button that does it. Nothing is chosen for the person. */
export function ChooseBlock({ label, button, names, without, onChoose }: {
  label: string;
  button: string;
  /** Names of blocks by ID. */
  names: ReadonlyMap<string, string>;
  /** Blocks that cannot be chosen. */
  without?: readonly string[];
  onChoose: (blockId: string) => void;
}) {
  const [chosen, setChosen] = useState('');
  const sorted = useMemo(() => [...names].sort((a, b) => a[1].localeCompare(b[1])), [names]);
  const left = new Set(without);
  const there = names.has(chosen) && !left.has(chosen);
  return (
    <div className="row" style={{ alignItems: 'flex-end' }}>
      <label className="field">
        <span>{label}</span>
        <select value={there ? chosen : ''} onChange={(e) => setChosen(e.target.value)}>
          <option value="">Choose a block</option>
          {sorted.map(([id, name]) => (left.has(id) ? null : <option key={id} value={id}>{name}</option>))}
        </select>
      </label>
      {/* Not `disabled`, which would hide it from the keyboard. */}
      <button type="button" className="btn" aria-disabled={!there} title={there ? undefined : 'Choose a block first.'} onClick={() => { if (there) { onChoose(chosen); setChosen(''); } }}>{button}</button>
    </div>
  );
}
