import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';

/** Up to this many lines are all drawn: then the browser finds in the page, and prints, all of them. */
const ALL = 300;
/** What is drawn above and below the window, and in which steps, so that most scroll events draw nothing. */
const [AROUND, STEP] = [600, 200];
/** So often in a row it is drawn again for what was measured. More would be a table that never comes to rest, and React ends that with an error. */
const TURNS = 10;

export interface Line { key: string; /** What it is thought to take until it has been drawn. */ height: number }
export interface Drawn { parts: { from: number; to: number; /** The room before it. */ before: number }[]; /** The room after the last. */ after: number }
/** Heights as drawn, for as long as the panel is open, so that coming back finds the page as long as it was. */
const drawnAs = new Map<string, number>();

/**
 * Which lines of a long table are drawn: those in view and those that are `kept`, as the one with the focus. In between
 * stands room of the height of the others. The page scrolls, and not the table.
 */
export function useDrawn(lines: Line[], body: RefObject<HTMLTableSectionElement | null>, kept: (string | undefined)[]): Drawn | undefined {
  const windowed = lines.length > ALL;
  const [seen, setSeen] = useState({ top: 0, height: 800, width: 0 });
  const [measured, setMeasured] = useState(0);
  const look = useCallback(() => {
    const at = body.current?.getBoundingClientRect();
    if (!at) return;
    const now = { top: Math.floor(-at.top / STEP) * STEP, height: window.innerHeight || 800, width: Math.round(at.width) };
    setSeen((was) => (was.top === now.top && was.height === now.height && was.width === now.width ? was : now));
  }, [body]);
  useLayoutEffect(() => {
    if (!windowed) return;
    look();
    // In the capturing phase, so that it is told whichever box it is that scrolls.
    window.addEventListener('scroll', look, { capture: true, passive: true });
    window.addEventListener('resize', look);
    return () => { window.removeEventListener('scroll', look, { capture: true }); window.removeEventListener('resize', look); };
  }, [windowed, look]);
  const starts = useMemo(() => {
    const out = [0];
    lines.forEach((x, i) => out.push(out[i] + (drawnAs.get(`${seen.width} ${x.key}`) ?? x.height)));
    return out;
  }, [lines, seen.width, measured]);
  // What was drawn is measured, until nothing differs any more.
  const width = useRef(seen.width);
  width.current = seen.width;
  const turns = useRef(0);
  useLayoutEffect(() => {
    if (!windowed || !body.current) return;
    if (turns.current < TURNS) look();
    let changed = false;
    for (const tr of body.current.querySelectorAll<HTMLElement>('tr[data-line]')) {
      const [key, height] = [`${width.current} ${tr.dataset.line}`, tr.getBoundingClientRect().height];
      if (height && Math.abs((drawnAs.get(key) ?? 0) - height) > 0.5) { drawnAs.set(key, height); changed = true; }
    }
    if (!changed) turns.current = 0;
    else if (turns.current++ < TURNS) setMeasured((n) => n + 1);
    // The next time that the reader scrolls it may go on.
    else setTimeout(() => { turns.current = 0; });
  });
  if (!windowed) return undefined;

  const total = starts[lines.length];
  const top = Math.max(0, Math.min(seen.top, total - seen.height)) - AROUND;
  const end = top + seen.height + 2 * AROUND;
  const shown: { from: number; to: number }[] = [];
  const add = (i: number) => { const last = shown.at(-1); if (last?.to === i) last.to = i + 1; else shown.push({ from: i, to: i + 1 }); };
  lines.forEach((x, i) => { if ((starts[i + 1] > top && starts[i] < end) || kept.includes(x.key)) add(i); });
  return { parts: shown.map((x, i) => ({ ...x, before: starts[x.from] - starts[shown[i - 1]?.to ?? 0] })), after: total - starts[shown.at(-1)?.to ?? 0] };
}
