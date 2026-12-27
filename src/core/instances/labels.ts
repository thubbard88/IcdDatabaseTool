import type { RevisionHead } from './types';

/** The next free label after one: "1.3" after "1.2". A label that does not end in a number gets one. */
export function nextLabel(revisions: Pick<RevisionHead, 'label'>[], from: string): string {
  const taken = new Set(revisions.map((r) => r.label));
  const [, start, end] = /^(.*?)((?<!\d)\d*)$/s.exec(from)!;
  const lead = end ? start : `${start}.`;
  let n = end ? Number(end) + 1 : 2;
  while (taken.has(`${lead}${n}`)) n++;
  return `${lead}${n}`;
}
