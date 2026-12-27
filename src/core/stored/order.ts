import type { Revision } from '../../model/types';

/** The order of commits, which files in a folder do not have. No Node here: the webview uses it too. */

/**
 * How many commits, from the newest on, say by themselves which they are and
 * what they were made on. The rest, from before that was kept, have only their
 * place in the list, and so has everything below the first of them.
 */
export function ownFiles(history: Revision[]): number {
  const last = new Map(history.map((r, i) => [r.id, i]));
  const end = history.findIndex((r, i) => !r.id || !r.parents || last.get(r.id) !== i);
  return end < 0 ? history.length : end;
}

/**
 * The commits newest first, whatever order they come in: each above those it
 * was made on, and where that leaves a choice the later one first, then the one
 * with the higher ID. So everybody sees the same order after a Git merge.
 */
export function inOrder(history: Revision[]): Revision[] {
  const end = ownFiles(history);
  const own = history.slice(0, end);
  // One line, in order already, as nearly every history is.
  if (own.every((r, i) => i === end - 1 || (r.parents!.length === 1 && r.parents![0] === own[i + 1].id))) return history;
  const at = new Map(own.map((r) => [r.id!, r]));
  const parents = (r: Revision) => [...new Set(r.parents)].filter((p) => at.has(p));
  const above = new Map<string, number>();
  for (const r of own) for (const p of parents(r)) above.set(p, (above.get(p) ?? 0) + 1);
  const later = (a: Revision, b: Revision) => { const [x, y] = [`${a.date ?? ''} ${a.id}`, `${b.date ?? ''} ${b.id}`]; return x > y; };
  const ready = own.filter((r) => !above.has(r.id!));
  const out: Revision[] = [];
  while (ready.length) {
    let next = 0;
    for (let i = 1; i < ready.length; i++) if (later(ready[i], ready[next])) next = i;
    const [r] = ready.splice(next, 1);
    out.push(r);
    for (const p of parents(r)) {
      const left = above.get(p)! - 1;
      above.set(p, left);
      if (!left) ready.push(at.get(p)!);
    }
  }
  // Commits made on each other in a circle, which only a damaged file can say. They stay where they are.
  if (out.length < end || out.every((r, i) => r === own[i])) return history;
  return [...out, ...history.slice(end)];
}
