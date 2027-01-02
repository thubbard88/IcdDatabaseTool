import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import './canvas.css';

export interface MenuItem { label: string; onDo: () => void }

/** A menu at a place in the window. Arrows go through it, Escape and a click elsewhere close it, and the keyboard goes back. */
export function Menu({ label, at, items, onClose }: { label: string; at: { x: number; y: number }; items: MenuItem[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef(document.activeElement as HTMLElement | SVGElement | null);
  const all = () => [...box.current!.querySelectorAll<HTMLButtonElement>('button')];
  useLayoutEffect(() => { all()[0]?.focus(); }, []);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) close.current(); };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, []);
  const back = () => { close.current(); opener.current?.focus(); };
  const onKeyDown = (e: KeyboardEvent) => {
    const list = all();
    const now = list.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === 'ArrowDown' ? now + 1 : e.key === 'ArrowUp' ? now - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? -1 : undefined;
    if (to !== undefined) { e.preventDefault(); list[(to + list.length) % list.length]?.focus(); }
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); back(); }
  };
  return (
    <div
      ref={box} className="cv-menu" role="menu" aria-label={label} onKeyDown={onKeyDown}
      style={{ left: Math.max(0, Math.min(at.x, window.innerWidth - 220)), top: Math.max(0, Math.min(at.y, window.innerHeight - items.length * 34 - 12)) }}
    >
      {items.map((x) => (
        // What is chosen may move the keyboard on, so it is given back first.
        <button key={x.label} type="button" role="menuitem" tabIndex={-1} onClick={() => { back(); x.onDo(); }}>{x.label}</button>
      ))}
    </div>
  );
}
