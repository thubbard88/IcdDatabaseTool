/**
 * Which screen introductions were read. An introduction is shown whole on the first visit to a screen and folded after that. It is
 * the reader's own habit, so it is kept across projects and restarts, as the panel is.
 */

const KEY = 'icdWorkbench.introsRead';
/** Kept until the workbench closes when nothing can be stored. */
const here = new Set<string>();
/** The visit that is going on, so that a screen that draws its heading anew does not fold what was just opened. */
let visit: { screen: string; open: boolean } | undefined;

function stored(): string[] {
  try {
    const was: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(was) ? was.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export const startsOpen = (screen: string) => (visit?.screen === screen ? visit.open : !here.has(screen) && !stored().includes(screen));

export function keepIntro(screen: string, open: boolean): void {
  visit = { screen, open };
  if (here.has(screen)) return;
  here.add(screen);
  try {
    const was = stored();
    if (!was.includes(screen)) localStorage.setItem(KEY, JSON.stringify([...was, screen]));
  } catch {
    // Kept until the workbench closes, then.
  }
}

export const endVisit = () => { visit = undefined; };
