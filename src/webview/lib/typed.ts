const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}.]+/u).filter(Boolean);

/**
 * Which of some names go with what was typed, best first: those that start with it, then those with a word that starts with
 * it, or with each word of it. Brackets and other marks, underscores and case do not count, so "cal" finds [Calibrated
 * Airspeed]. Where every entry begins with one same word, a name also starts after that word. `entry` says which of the
 * names are entries, as a line such as "New signal" is not one.
 */
export function startingWith(names: readonly string[], typed: string, entry: (i: number) => boolean = () => true): number[] {
  const asked = words(typed);
  if (!asked.length) return names.map((_, i) => i);
  const start = asked.join(' ');
  const all = names.map(words);
  const heads = all.filter((_, i) => entry(i)).map((own) => own[0]);
  const common = heads.length > 1 && heads.every((w) => w === heads[0]) ? heads[0] : undefined;
  const first: number[] = [];
  const then: number[] = [];
  all.forEach((own, i) => {
    if (own.join(' ').startsWith(start) || (common !== undefined && own[0] === common && own.slice(1).join(' ').startsWith(start))) first.push(i);
    else if (asked.every((a) => own.some((w) => w.startsWith(a)))) then.push(i);
  });
  return [...first, ...then];
}
