/** In the order on screen and in code: by place, and of two with one place the lower ID first. */
export const inPlace = <T extends { id: string; place: number }>(list: readonly T[] | undefined): T[] => [...(list ?? [])].sort((a, b) => a.place - b.place || (a.id < b.id ? -1 : 1));

/** The list with one entry a step further, each numbered anew. */
export function stepped<T extends { place: number }>(list: readonly T[], at: number, by: -1 | 1): T[] {
  const next = [...list];
  [next[at], next[at + by]] = [next[at + by], next[at]];
  return next.map((x, i) => (x.place === i + 1 ? x : { ...x, place: i + 1 }));
}
