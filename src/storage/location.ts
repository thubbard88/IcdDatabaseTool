/**
 * Says where a project is kept, and so which backend keeps it. A new backend
 * adds a kind here, for example `{ kind: 'sql'; url: string }`; the compiler
 * then points at each place that has to know about it.
 */
export type Location = { kind: 'folder'; path: string };

/** What people are shown for it, in prompts and in the header. Must never hold a password. */
export function labelOf(at: Location): string {
  switch (at.kind) {
    case 'folder': return at.path;
  }
}

export function sameLocation(a: Location | undefined, b: Location | undefined): boolean {
  if (!a || !b) return a === b;
  switch (a.kind) {
    case 'folder': return b.kind === 'folder' && a.path === b.path;
  }
}
