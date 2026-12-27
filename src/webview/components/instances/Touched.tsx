import { useMemo, useState } from 'react';
import { compareRevisions } from '../../../core/instances/revisionCompare';
import { touchedBy, type TouchedLru } from '../../../core/instances/touched';
import type { InstanceDesign } from '../../../core/instances/types';
import { interfaceRevision } from '../../../core/instances/values';
import { plural } from '../../../core/routing';
import type { Project } from '../../../core/model/types';
import './touched.css';

/** LRUs listed before "Show all", and lines of one kind shown of one LRU. */
const LRUS = 40;
const LINES = 100;

const counted = (x: TouchedLru) => {
  const flagged = x.paths.filter((y) => y.flagged).length;
  const aside = x.bindings.filter((y) => y.aside).length;
  return [
    `${plural(x.paths.length, 'path')}${flagged ? `, ${flagged} flagged` : ''}`,
    x.bindings.length ? `${plural(x.bindings.length, 'name')}${x.paths.length ? ` on ${x.paths.length === 1 ? 'this path' : 'these paths'}` : ''}${aside ? `, ${aside} set aside` : ''}` : '',
    x.unavailable.length ? `${plural(x.unavailable.length, 'received message')} no longer available` : '',
  ].filter(Boolean).join(' · ');
};

function Lines<T>({ title, all, line }: { title: string; all: T[]; line: (x: T, i: number) => React.ReactNode }) {
  if (!all.length) return null;
  return (
    <>
      <h5>{title}</h5>
      <ul className="edit-list">{all.slice(0, LINES).map(line)}</ul>
      {all.length > LINES && <p className="muted">And {all.length - LINES} more.</p>}
    </>
  );
}

function Lru({ lru, start }: { lru: TouchedLru; start: boolean }) {
  const [open, setOpen] = useState(start);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><strong>{lru.name}</strong> <span className="muted">{counted(lru)}</span></summary>
      {/* Drawn only when it is unfolded: there can be hundreds of LRUs. */}
      {open && (
        <div className="touched-body">
          <Lines title="No longer available" all={lru.unavailable} line={(x) => <li key={x} className="warn">{x}</li>} />
          <Lines
            title="Paths" all={lru.paths}
            line={(x) => (
              <li key={x.key}>
                {x.flagged && <span className="warn">Flagged: </span>}{x.text}{x.state === 'goes' ? '. This path goes.' : x.state === 'new' ? '. A new path.' : ''}
                {x.values.map((v) => <div key={v} className="muted">{v}</div>)}
              </li>
            )}
          />
          <Lines title="Signal bindings and software variables" all={lru.bindings} line={(x, i) => <li key={i} className={x.aside ? 'warn' : undefined}>{x.text}{x.aside ? ': would be set aside.' : ': stays.'}</li>} />
        </div>
      )}
    </details>
  );
}

/** The installed LRUs an edit touches, unfolded one at a time. `from` and `to` are the project before and after the very edit. */
export function Touched({ from, to, also }: { from: Project; to: Project; also?: string[] }) {
  const key = also?.join(' ') ?? '';
  // One that is only among those that move, and of which nothing differs here, has nothing to read.
  const all = useMemo(() => touchedBy(from, to, key ? key.split(' ') : []).filter((x) => x.paths.length || x.bindings.length || x.unavailable.length), [from, to, key]);
  const [every, setEvery] = useState(false);
  if (!all.length) return null;
  return (
    <section className="touched" aria-label="Installed LRUs touched">
      <h4>Installed LRUs touched: {all.length}</h4>
      <p className="muted">Before and after are given for what a frame delivers: rate, range, resolution, rounding error and position. End-to-end delay is not in this list.</p>
      {(every ? all : all.slice(0, LRUS)).map((x) => <Lru key={x.id} lru={x} start={all.length === 1} />)}
      {!every && all.length > LRUS && <button type="button" className="btn" onClick={() => setEvery(true)}>Show all {all.length} LRUs</button>}
    </section>
  );
}

/** What differs between the revisions the chosen LRUs are on and the one they would go to, meaning apart from packing. */
export function RevisionChanges({ design, from, to }: { design: InstanceDesign; from: string[]; to: string }) {
  const target = interfaceRevision(design, to);
  if (!target) return null;
  return [...new Set(from)].map((id) => {
    const old = interfaceRevision(design, id);
    if (!old || old === target) return null;
    const { revisions, meaning, packing, hardware } = compareRevisions(design, old, target);
    return (
      <section key={id} className="touched" aria-label={`Changes from ${old.label} to ${target.label}`}>
        <h4>From {old.label} to {target.label}</h4>
        {revisions.length > 0 && <ul className="edit-list">{revisions.slice(0, LINES).map((x) => <li key={x}>{x}</li>)}</ul>}
        {([['Hardware', hardware], ['Meaning', meaning], ['Packing', packing]] as const).map(([title, lines]) => (lines.length > 0 && (
          <div key={title}>
            <h5>{title}: {lines.length}</h5>
            <ul className="edit-list">{lines.slice(0, LINES).map((x, i) => <li key={i}>{x}</li>)}</ul>
            {lines.length > LINES && <p className="muted">And {lines.length - LINES} more.</p>}
          </div>
        )))}
        {packing.length > 0 && !meaning.length && <p>Only the packing of what is sent changes, not its meaning.</p>}
        {!revisions.length && !meaning.length && !packing.length && !hardware.length && <p>The two say the same.</p>}
        {(meaning.length > 0 || packing.length > 0) && <p className="muted">A signal's unit, range, resolution and required rate belong to the signal, not to a revision.</p>}
      </section>
    );
  });
}
