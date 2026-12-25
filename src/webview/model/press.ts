/**
 * Holds back what the host says between pressing a button down and letting it go. A change by somebody else can take the
 * button away or move it, and then the press would do nothing and say nothing.
 */

const PRESSED = 'button, a, input, select, summary, label, [role="button"]';
/** Whoever holds a button down for longer is not pressing it. */
const LONGEST_MS = 1500;

export function afterPress<M>(take: (m: M) => void): { give: (m: M) => void; stop: () => void } {
  let down = false;
  let held: M[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const release = () => {
    clearTimeout(timer);
    down = false;
    const all = held;
    held = [];
    for (const m of all) take(m);
  };
  const onDown = (e: Event) => {
    if (!(e.target instanceof Element) || !e.target.closest(PRESSED)) return;
    down = true;
    clearTimeout(timer);
    timer = setTimeout(release, LONGEST_MS);
  };
  // The click comes right after the button is let go, before any timer.
  const onUp = () => {
    if (!down) return;
    clearTimeout(timer);
    down = false;
    if (held.length) timer = setTimeout(release);
  };
  const ends = ['pointerup', 'pointercancel', 'blur'];
  window.addEventListener('pointerdown', onDown, true);
  for (const x of ends) window.addEventListener(x, onUp, true);
  return {
    // In the order they came, also between letting go and the timer.
    give: (m) => { if (down || held.length) held.push(m); else take(m); },
    stop: () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', onDown, true);
      for (const x of ends) window.removeEventListener(x, onUp, true);
    },
  };
}
