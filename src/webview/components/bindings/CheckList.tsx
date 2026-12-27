import { useState } from 'react';
import { LEVEL_WORD, RANK } from '../../../core/bindings/findings';
import { lastName } from '../../../core/bindings/follow';
import { checkedWords } from '../../../core/bindings/endpoints';
import type { Diagnostic } from '../../../core/bindings/resolve';
import type { Project } from '../../../core/model/types';
import { Panel } from '../ui';

/** Lists longer than this begin closed, and one LRU shows no more than this many, so that a large project stays quick. */
const MANY = 100;

/** Check connections: all that the resolver found, by LRU, each with its sentence and the way to where it is mended. */
export function CheckList({ project: p, diagnostics, onResolve, onClose }: { project: Project; diagnostics: Diagnostic[]; onResolve: (d: Diagnostic) => void; onClose: () => void }) {
  const names = new Map(p.devices.map((d) => [d.uid ?? d.id, d.id]));
  const groups = new Map<string, Diagnostic[]>();
  for (const d of diagnostics) {
    const title = d.lru ? names.get(d.lru) ?? lastName(p, d.lru) ?? d.lru : 'Configuration';
    const own = groups.get(title);
    if (own) own.push(d); else groups.set(title, [d]);
  }
  const counts = (['error', 'warning', 'not-checked', 'note'] as const).map((level) => `${LEVEL_WORD[level]}: ${diagnostics.filter((d) => d.level === level).length}`);
  return (
    <Panel title="Check connections" note={<button type="button" className="btn" onClick={onClose}>Close</button>}>
      <p className="muted">{counts.join(' · ')}. {checkedWords(p)}</p>
      {diagnostics.length === 0 && <p>Nothing is wrong with the connections.</p>}
      {[...groups].map(([title, items]) => <Group key={title} title={title} items={items} closed={diagnostics.length > MANY} onResolve={onResolve} />)}
    </Panel>
  );
}

function Group({ title, items, closed, onResolve }: { title: string; items: Diagnostic[]; closed: boolean; onResolve: (d: Diagnostic) => void }) {
  const [open, setOpen] = useState(!closed);
  const sorted = [...items].sort((a, b) => RANK[a.level] - RANK[b.level]);
  return (
    <details className="bd-group" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{title} ({items.length})</summary>
      {open && (
        <ul className="bd-aside">
          {sorted.slice(0, MANY).map((d, i) => (
            <li key={i} className="bd-finding">
              <span><span className={'bd-level ' + d.level}>{LEVEL_WORD[d.level]}</span> {d.message}</span>
              <button type="button" className="btn" aria-label={`Resolve: ${d.message}`} onClick={() => onResolve(d)}>Resolve</button>
            </li>
          ))}
        </ul>
      )}
      {open && items.length > MANY && <p className="muted">{items.length - MANY} more follow when these are resolved.</p>}
    </details>
  );
}
