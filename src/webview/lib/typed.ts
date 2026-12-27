const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}.]+/u).filter(Boolean);

/**
 * Which of some names go with what was typed, best first: those that start with it, then those with a word that starts with
 * it, or with each word of it. Brackets, underscores and case do not count, so "cal" finds [Calibrated Airspeed].
 */
export function startingWith(names: readonly string[], typed: string): number[] {
  const asked = words(typed);
  if (!asked.length) return names.map((_, i) => i);
  const start = asked.join(' ');
  const first: number[] = [];
  const then: number[] = [];
  names.forEach((name, i) => {
    const own = words(name);
    if (own.join(' ').startsWith(start)) first.push(i);
    else if (asked.every((a) => own.some((w) => w.startsWith(a)))) then.push(i);
  });
  return [...first, ...then];
}
