import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { rangeOf, type Slice } from '../lib/pages';

import './paged.css';

const count = (n: number) => n.toLocaleString('en-US');

/** A list with the means to turn its pages above and below it. A list of one page is shown as it is. */
export function Paged({ what, pages, page, searched, onPage, children }: {
  /** "requirements" */
  what: string;
  pages: Slice[][];
  page: number;
  /** There is a search above it that looks through every page. */
  searched?: boolean;
  onPage: (page: number) => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  /** Which button was pressed, until the page it led to is drawn. */
  const pressed = useRef<string>(undefined);
  // The keyboard goes on from above the list, on the same button, so that pages can be turned one after the other.
  useLayoutEffect(() => {
    if (!pressed.current) return;
    const top = box.current?.querySelector<HTMLElement>('.pager');
    top?.querySelector<HTMLElement>(`[data-turn="${pressed.current}"]`)?.focus({ preventScroll: true });
    pressed.current = undefined;
    box.current?.querySelectorAll('.scroll-x').forEach((x) => { x.scrollTop = 0; });
    const y = top?.getBoundingClientRect();
    if (y && (y.top < 0 || y.bottom > window.innerHeight)) top!.scrollIntoView?.({ block: 'start' });
  }, [page]);
  if (pages.length < 2) return <>{children}</>;
  const { first, last } = rangeOf(pages, page);
  const total = rangeOf(pages, pages.length - 1).last;
  const turn = (to: number, by: string) => {
    if (to === page || !pages[to]) return;
    pressed.current = by;
    onPage(to);
  };
  const bar = (where: string) => <Bar what={what} where={where} text={`${count(first)} to ${count(last)} of ${count(total)} ${what}`} page={page} pages={pages.length} onTurn={turn} />;
  return (
    <div ref={box} className="paged">
      {bar('above')}
      <p className="muted pager-note">Find in the editor sees only the page that is open.{searched && ` The search above looks through all ${what}.`}</p>
      {children}
      {bar('below')}
    </div>
  );
}

function Bar({ what, where, text, page, pages, onTurn }: { what: string; where: string; text: string; page: number; pages: number; onTurn: (to: number, by: string) => void }) {
  const [typed, setTyped] = useState<string>();
  const go = () => {
    const n = Math.round(Number(typed));
    if (typed?.trim() && Number.isFinite(n)) onTurn(Math.min(pages, Math.max(1, n)) - 1, 'number');
    setTyped(undefined);
  };
  const button = (label: string, name: string, to: number, off: boolean) => (
    // Not `disabled`, which would take the keyboard away on the last page.
    <button type="button" className="btn" data-turn={name} aria-disabled={off} aria-label={`${label} page of ${what}`} onClick={() => { if (!off) onTurn(to, name); }}>{label}</button>
  );
  return (
    <nav className="pager" aria-label={`Pages of ${what}, ${where} the list`}>
      <span {...(where === 'above' ? { role: 'status' } : {})}>{text}</span>
      <span className="pager-turn">
        {button('First', 'first', 0, page === 0)}
        {button('Previous', 'previous', page - 1, page === 0)}
        <label>
          Page{' '}
          <input
            type="text" inputMode="numeric" data-turn="number" aria-label={`Page of ${what}, 1 to ${pages}`} value={typed ?? String(page + 1)} onChange={(e) => setTyped(e.target.value)} onBlur={go}
            onFocus={(e) => e.target.select()} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } else if (e.key === 'Escape') setTyped(undefined); }}
          />
          {' '}of {count(pages)}
        </label>
        {button('Next', 'next', page + 1, page === pages - 1)}
        {button('Last', 'last', pages - 1, page === pages - 1)}
      </span>
    </nav>
  );
}
