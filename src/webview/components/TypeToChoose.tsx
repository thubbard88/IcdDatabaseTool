import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { startingWith } from '../lib/typed';
import './typeToChoose.css';

interface Row { option: HTMLOptionElement; text: string; group: string; disabled: boolean }
interface Open { box: HTMLSelectElement; rows: Row[]; typed: string; found: number[]; at: number }

/** A short list needs no line that says one can type. It appears with the first letter. */
const SHORT = 7;
const PAGE = 10;

const plain = (t: EventTarget | null): t is HTMLSelectElement => t instanceof HTMLSelectElement && !t.multiple && t.size < 2 && !t.matches(':disabled');

function rowsOf(box: HTMLSelectElement): Row[] {
  return [...box.options].filter((o) => !o.hidden).map((option) => {
    const group = option.parentElement instanceof HTMLOptGroupElement ? option.parentElement : undefined;
    return { option, text: option.label || option.text, group: group?.label ?? '', disabled: option.disabled || !!group?.disabled };
  });
}

const opened = (box: HTMLSelectElement, typed = ''): Open => {
  const rows = rowsOf(box);
  return typed ? narrowed({ box, rows, typed, found: [], at: 0 }, typed) : { box, rows, typed, found: rows.map((_, i) => i), at: Math.max(0, rows.findIndex((r) => r.option.selected)) };
};

function narrowed(o: Open, typed: string): Open {
  const found = startingWith(o.rows.map((r) => r.text), typed, (i) => o.rows[i].option.value !== '');
  const at = typed.trim() ? found.findIndex((i) => !o.rows[i].disabled) : found.findIndex((i) => o.rows[i].option.selected);
  return { ...o, typed, found, at: Math.max(0, at) };
}

/** The next row that can be chosen, or the same one. */
function moved(o: Open, by: number): Open {
  const last = o.found.length - 1;
  const step = Math.sign(by);
  let at = Math.min(last, Math.max(0, o.at + by));
  while (at >= 0 && at <= last && o.rows[o.found[at]].disabled) at += step;
  return at < 0 || at > last ? o : { ...o, at };
}

/** As if chosen in the list of the browser: the page is told only of a change. */
function choose(o: Open, at = o.at) {
  const row = o.rows[o.found[at]];
  // The page may have drawn the box again since the list was opened.
  if (!row || row.disabled || !o.box.isConnected || row.option.closest('select') !== o.box || (row.option.label || row.option.text) !== row.text) return;
  if (row.option.selected) return;
  o.box.selectedIndex = row.option.index;
  o.box.dispatchEvent(new Event('input', { bubbles: true }));
  o.box.dispatchEvent(new Event('change', { bubbles: true }));
}

/**
 * The list of every drop-down box of the workbench, in which typing the start of a name leaves only the names that go with it.
 * It opens for any `<select>`, so a screen has nothing to do for it. The box itself keeps the focus, and with it whatever its
 * form does when the focus leaves.
 */
export function TypeToChoose() {
  const [open, setOpen] = useState<Open>();
  const now = useRef<Open>(undefined);
  const list = useRef<HTMLDivElement>(null);
  const show = (o: Open | undefined) => { now.current = o; setOpen(o); };

  useEffect(() => {
    const inList = (t: EventTarget | null) => t instanceof Node && !!list.current?.contains(t);
    const press = (e: MouseEvent) => {
      // The box keeps the focus while a row or the scroll bar is pressed.
      if (inList(e.target)) { e.preventDefault(); return; }
      const box = e.target instanceof Element ? e.target.closest('select') : null;
      const same = now.current?.box === box;
      if (now.current) show(undefined);
      if (e.button !== 0 || e.defaultPrevented || !plain(box)) return;
      e.preventDefault();
      box.focus({ preventScroll: true });
      if (!same) show(opened(box));
    };
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || !plain(e.target)) return;
      const o = now.current?.box === e.target ? now.current : undefined;
      const letter = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
      const taken = () => { e.preventDefault(); e.stopPropagation(); };
      if (!o) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === ' ') { if (!e.ctrlKey && !e.metaKey) { taken(); show(opened(e.target)); } }
        else if (letter) { taken(); show(opened(e.target, e.key)); }
        return;
      }
      if (e.key === 'Tab') { show(undefined); return; }
      const by = { ArrowDown: 1, ArrowUp: -1, PageDown: PAGE, PageUp: -PAGE, Home: -Infinity, End: Infinity }[e.key];
      if (by !== undefined) {
        taken();
        if (by === -Infinity) show(moved({ ...o, at: -1 }, 1));
        else if (by === Infinity) show(moved({ ...o, at: o.found.length }, -1));
        else show(moved(o, by));
      } else if (e.key === 'Escape') { taken(); show(undefined); }
      else if (e.key === 'Enter') { taken(); if (o.found.length) { show(undefined); choose(o); } }
      else if (e.key === 'Backspace') { taken(); show(narrowed(o, o.typed.slice(0, -1))); }
      else if (letter) { taken(); if (e.key !== ' ' || o.typed) show(narrowed(o, o.typed + e.key)); }
    };
    const leave = (e: Event) => { if (now.current && !inList(e.target)) show(undefined); };
    const gone = () => { if (now.current) show(undefined); };
    document.addEventListener('mousedown', press, true);
    document.addEventListener('keydown', key, true);
    document.addEventListener('focusout', leave, true);
    document.addEventListener('scroll', leave, true);
    window.addEventListener('resize', gone);
    window.addEventListener('blur', gone);
    return () => {
      document.removeEventListener('mousedown', press, true);
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('focusout', leave, true);
      document.removeEventListener('scroll', leave, true);
      window.removeEventListener('resize', gone);
      window.removeEventListener('blur', gone);
    };
  }, []);

  // Under the box, or above it where there is more room.
  useLayoutEffect(() => {
    const el = list.current;
    if (!open || !el) return;
    const r = open.box.getBoundingClientRect();
    const [below, above] = [window.innerHeight - r.bottom, r.top];
    const up = below < 260 && above > below;
    el.style.maxHeight = `${Math.max(120, Math.min(380, (up ? above : below) - 10))}px`;
    el.style.minWidth = `${r.width}px`;
    el.style.top = up ? 'auto' : `${r.bottom + 2}px`;
    el.style.bottom = up ? `${window.innerHeight - r.top + 2}px` : 'auto';
    el.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - el.offsetWidth - 8))}px`;
    el.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);

  if (!open) return null;
  const { rows, found, typed, at } = open;
  const filtered = typed.trim() !== '';
  const on = rows[found[at]];
  let group = '';
  return createPortal(
    <div ref={list} className="choose">
      {(typed || rows.length > SHORT) && <div className="choose-typed" aria-hidden="true">{typed ? <b>{typed}</b> : <span className="muted">Type the start of a name</span>}{filtered && <span className="muted">{found.length} of {rows.length}</span>}</div>}
      <ul role="listbox" aria-label="Choices">
        {found.map((i, n) => {
          const row = rows[i];
          const heading = !filtered && row.group !== group ? row.group : '';
          group = row.group;
          return [
            heading && <li key={`g${i}`} role="presentation" className="choose-group">{heading}</li>,
            <li
              key={i} role="option" aria-selected={n === at} aria-disabled={row.disabled || undefined} className={row.option.selected ? 'now' : undefined}
              onMouseMove={() => { if (n !== at && !row.disabled) show({ ...open, at: n }); }}
              onClick={() => { if (!row.disabled) { show(undefined); choose(open, n); } }}
            >
              {row.text || '\u00a0'}{filtered && row.group && <span className="muted"> {row.group}</span>}
            </li>,
          ];
        })}
      </ul>
      {!found.length && <p className="muted">No name or word starts with “{typed.trim()}”.</p>}
      <p role="status" className="choose-said">{!found.length ? 'Nothing found' : `${on?.text ?? ''}, ${at + 1} of ${found.length}`}</p>
    </div>,
    // A dialog that is open lies above everything outside it.
    open.box.closest('dialog') ?? document.body,
  );
}
