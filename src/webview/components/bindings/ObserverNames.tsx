import { useState } from 'react';
import { changeHere } from '../../../core/bindings/columns';
import { pathRowText, type GridRow } from '../../../core/bindings/rows';
import { useProject } from '../../model/store';
import { useUnapplied } from '../Unapplied';
import type { Project, SignalBinding } from '../../../core/model/types';

/**
 * The names of a recorder's binding beside the primary one: the earlier ones, in the order in which a recording is
 * searched for them. After a rename, the old name is offered as the first of them.
 */
export function ObserverNames({ project: p, row, binding: b }: { project: Project; row: GridRow; binding: SignalBinding }) {
  const { saved, update } = useProject();
  const [draft, setDraft] = useState('');
  const [refused, setRefused] = useState<string>();
  // The name before the last rename that was seen; else the one that is saved, which recordings have.
  const [seen, setSeen] = useState<{ path: string; old?: string }>({ path: b.path });
  if (seen.path !== b.path) setSeen({ path: b.path, old: seen.path });
  const old = seen.old ?? saved.signalBindings?.find((x) => x.id === b.id)?.path;
  useUnapplied('alternateName', 'Another earlier name', draft.trim() !== '');
  const alternates = b.alternates ?? [];
  const offered = old !== undefined && old !== b.path && !alternates.includes(old) ? old : undefined;
  const of = pathRowText(row);

  const set = (patch: Partial<SignalBinding>) => {
    const r = changeHere(p, row, b.id, patch);
    setRefused(r.refused);
    if (r.refused === undefined) update((x) => changeHere(x, row, b.id, patch).project ?? x);
    return r.refused === undefined;
  };
  const moved = (i: number, by: number) => {
    const next = [...alternates];
    next.splice(i + by, 0, ...next.splice(i, 1));
    set({ alternates: next });
  };
  const add = () => { if (set({ alternates: [...alternates, draft.trim()] })) setDraft(''); };

  return (
    <section className="stack" aria-label={`Alternate names of ${of}`}>
      <h3>Alternate names</h3>
      {offered !== undefined && <div><button type="button" className="btn" onClick={() => set({ alternates: [offered, ...alternates] })}>Keep {offered} as the first alternate name</button></div>}
      {alternates.length === 0 ? <p className="muted">None. A recording is searched for the primary name, then for these in order.</p> : (
        <ol className="bd-alternates">
          {alternates.map((name, i) => (
            <li key={name}>
              <span className="mono">{name}</span>
              <span className="row">
                <button type="button" className="btn" aria-label={`Move up ${name}`} disabled={i === 0} onClick={() => moved(i, -1)}>Move up</button>
                <button type="button" className="btn" aria-label={`Move down ${name}`} disabled={i === alternates.length - 1} onClick={() => moved(i, 1)}>Move down</button>
                <button type="button" className="btn" aria-label={`Make primary ${name}`} onClick={() => set({ path: name, alternates: [b.path, ...alternates.filter((x) => x !== name)] })}>Make primary</button>
                <button type="button" className="btn danger" aria-label={`Remove ${name}`} onClick={() => set({ alternates: alternates.filter((x) => x !== name) })}>Remove</button>
              </span>
            </li>
          ))}
        </ol>
      )}
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) add(); }}>
        <label className="field"><span>Another earlier name</span><input className="bd-in mono" aria-label={`Another earlier name of ${of}`} value={draft} onChange={(e) => setDraft(e.target.value)} /></label>
        <button type="submit" className="btn">Add</button>
      </form>
      {refused && <p className="bd-refused" role="alert">{refused}</p>}
    </section>
  );
}
