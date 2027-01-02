import { useRef, type KeyboardEvent } from 'react';

/** A list of which one is chosen. Up and Down go through it, and only one of them is in the Tab order. */
export function PickList({ label, items, at, onPick, list }: {
  label: string;
  items: { key: string; text: string }[];
  at?: string;
  onPick: (key: string) => void;
  /** To give the keyboard to one of them from outside. */
  list?: (el: HTMLOListElement | null) => void;
}) {
  const own = useRef<HTMLOListElement | null>(null);
  const chosen = items.some((x) => x.key === at) ? at : items[0]?.key;
  const onKeyDown = (e: KeyboardEvent) => {
    const i = items.findIndex((x) => x.key === chosen);
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : undefined;
    if (to === undefined) return;
    e.preventDefault();
    const next = items[Math.max(0, Math.min(items.length - 1, to))];
    onPick(next.key);
    (own.current?.children[items.indexOf(next)].firstElementChild as HTMLElement | undefined)?.focus();
  };
  return (
    <ol className="cm-list" aria-label={label} ref={(el) => { own.current = el; list?.(el); }} onKeyDown={onKeyDown}>
      {items.map((x) => (
        <li key={x.key}>
          <button type="button" className="btn" tabIndex={x.key === chosen ? 0 : -1} aria-current={x.key === at || undefined} onClick={() => onPick(x.key)}>{x.text}</button>
        </li>
      ))}
    </ol>
  );
}
