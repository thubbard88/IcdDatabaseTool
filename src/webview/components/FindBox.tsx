import { useDeferredValue, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { ScreenId } from '../../core/places';
import { toContent } from '../lib/content';
import { objectIndex, type Entry } from '../../core/objectIndex';
import { once } from '../../core/once';
import { navigate } from '../lib/router';
import { useProject } from '../model/store';

const SHOWN = 12;
const indexOf = once(objectIndex);

/** Finds any record by name, ID or place and opens it, as Find Object does in the editor. Made only once something is typed. */
export function FindBox() {
  const { project } = useProject();
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const asked = useDeferredValue(text);
  const shows = open && asked.trim() !== '';
  const found = useMemo(() => (shows ? indexOf(project).search(asked, SHOWN) : undefined), [shows, project, asked]);
  const rows = found?.shown ?? [];
  const on = Math.min(at, rows.length - 1);

  const go = ({ place }: Entry) => {
    setText('');
    setOpen(false);
    navigate(place.screen as ScreenId, place.param, place.target);
    // Unless what was opened, or a question about a form, has taken the focus.
    requestAnimationFrame(() => { if (document.activeElement === box.current || document.activeElement === document.body) toContent(); });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && open && text) { e.preventDefault(); setOpen(false); return; }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && text.trim()) {
      e.preventDefault();
      if (!open) setOpen(true);
      else if (rows.length) setAt((on + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length);
    }
    // What is typed last may not have been looked up yet.
    if (e.key === 'Enter' && open && text.trim()) { e.preventDefault(); const hit = asked === text ? rows[on] : indexOf(project).search(text, 1).shown[0]; if (hit) go(hit); }
  };
  return (
    <div className="find" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <input
        ref={box} type="search" role="combobox" aria-label="Find anything" aria-expanded={shows} aria-controls={`${id}l`} aria-autocomplete="list" aria-activedescendant={shows && rows.length ? `${id}${on}` : undefined}
        placeholder="Find a name or ID" title="Name or ID of a signal, message, LRU, bus, frame, requirement or software variable" autoComplete="off" spellCheck={false}
        value={text} onChange={(e) => { setText(e.target.value); setAt(0); setOpen(true); }} onKeyDown={onKey} onFocus={() => setOpen(true)}
      />
      <div className="find-list" hidden={!shows}>
        <ul id={`${id}l`} role="listbox" aria-label="Found">
          {rows.map((e, i) => (
            // The box keeps the focus while a row is pressed.
            <li key={e.key} id={`${id}${i}`} role="option" aria-selected={i === on} onMouseDown={(x) => x.preventDefault()} onClick={() => go(e)}>
              <span>{e.name}</span> <span className="muted">{e.kind}{e.id === e.name ? '' : ` · ${e.id}`}</span>
              <div className="muted">{e.parent}</div>
            </li>
          ))}
        </ul>
        <p role="status" className="muted">
          {!found ? '' : !rows.length ? `Nothing matches “${asked.trim()}”. Try part of a name, an ID, or the LRU, bus or message it belongs to.`
            : found.partial ? 'Add the number or name of a signal to find its generated requirements.'
            : found.total > rows.length ? `${rows.length} of ${found.total} shown, type to narrow.` : `${rows.length} found.`}
        </p>
      </div>
    </div>
  );
}
