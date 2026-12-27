import { useId, useRef, useState, type KeyboardEvent } from 'react';
import type { Column } from '../../../core/bindings/columns';
import { endpointCountAt } from '../../../core/bindings/counts';
import { allTargets } from '../../../core/bindings/data';
import { SIDE_BY_SIDE, whereRuns } from '../../lib/bindings/shown';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';
import { useConfiguration } from '../bindings/useConfiguration';
import { Editing } from '../readOnly/Editing';

/**
 * The menu that says which endpoints are shown, of all that there are: a search, and for each a tick, how much of the LRU
 * it names and where it runs it. It opens in place, so that a narrow window cuts nothing of it.
 */
export function ChooseEndpoints({ device, all, shown, onShown, onAdd }: {
  /** The LRU by name. */
  device: string;
  all: Column[];
  shown: Column[];
  onShown: (targets: string[]) => void;
  /** Opens the form that adds endpoints. */
  onAdd: () => void;
}) {
  const { project: p } = useProject();
  const [configuration] = useConfiguration();
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState('');
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const id = useId();
  const lru = p.devices.find((d) => d.id === device)?.uid ?? device;
  const full = shown.length >= SIDE_BY_SIDE;
  const text = find.trim().toLowerCase();
  const listed = open ? all.filter((c) => !text || c.name.toLowerCase().includes(text) || c.prefix.toLowerCase().includes(text)) : [];
  const close = () => { setOpen(false); setFind(''); };
  const tick = (c: Column) => {
    const on = shown.includes(c);
    if (!on && full) return;
    onShown(all.filter((x) => (x === c ? !on : shown.includes(x))).map((x) => x.target));
  };
  /** The arrows go from the search through the ticks and back. Escape shuts the menu. */
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); button.current?.focus(); return; }
    const ticks = [...(box.current?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])];
    const at = ticks.indexOf(e.target as HTMLInputElement);
    if (at < 0 && e.target !== search.current) return;
    const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' && at >= 0 ? 0 : e.key === 'End' && at >= 0 ? ticks.length - 1 : e.key === 'Enter' ? Math.max(at, 0) : undefined;
    if (to === undefined) return;
    e.preventDefault();
    if (e.key === 'Enter' && at >= 0) ticks[at].click();
    else if (to < 0) search.current?.focus();
    else ticks[Math.min(to, ticks.length - 1)]?.focus();
  };

  return (
    <div className="ep-choose" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) close(); }}>
      <button ref={button} type="button" className="btn" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => (open ? close() : setOpen(true))} onKeyDown={(e) => { if (open) keys(e); }}>
        Choose endpoints <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div ref={box} id={id} tabIndex={-1} className="ep-menu" role="group" aria-label="Choose endpoints" onKeyDown={keys}>
          <input ref={search} autoFocus type="search" className="ep-find" aria-label="Find an endpoint" placeholder="Find an endpoint" value={find} onChange={(e) => setFind(e.target.value)} />
          <p className="muted" role="status">{shown.length} of {all.length} shown at {device}. {full ? 'Four fit side by side: untick one to show another.' : 'Up to four fit side by side.'}{text && ` ${listed.length} found.`}</p>
          <ul>
            {listed.map((c, i) => {
              const n = endpointCountAt(p, c.target, lru, configuration?.id);
              const on = shown.includes(c);
              const named = `${id}-${i}`;
              const recorder = allTargets(p).find((t) => t.id === c.target)?.kind === 'observer';
              return (
                <li key={c.key}>
                  <label>
                    <input type="checkbox" checked={on} aria-disabled={(!on && full) || undefined} aria-labelledby={named} aria-describedby={`${named}-n ${named}-w`} onChange={() => tick(c)} />
                    <span id={named} className="ep-menu-name">{c.name}{!c.apart && <> <span className="bd-mark">in the ICD</span></>}</span>
                    <span id={`${named}-n`} className={!n?.filled ? 'muted' : n.filled === n.total ? 'ok' : recorder ? undefined : 'warn'}>{n?.filled ? `${n.filled} of ${n.total}` : 'None'}</span>
                    <span id={`${named}-w`} className="muted">{whereRuns(p, c.target, lru, device)}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          {!listed.length && <p className="muted">No endpoint has “{find.trim()}” in its name or key.</p>}
          <div className="row">
            <Go to="endpoints" className="btn">Manage endpoints…</Go>
            {p.integrationNewer === undefined && <Editing><button type="button" className="btn" onClick={() => { button.current?.focus(); close(); onAdd(); }}>+ Add endpoint…</button></Editing>}
          </div>
        </div>
      )}
    </div>
  );
}
