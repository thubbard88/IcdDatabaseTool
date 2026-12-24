/**
 * Says where a project is kept, and so which backend keeps it. A new backend
 * adds a kind here; the compiler then points at each place that has to know
 * about it.
 */
export type Location = FolderLocation | DatabaseLocation;
export interface FolderLocation { kind: 'folder'; path: string }

/** One project among those in a PostgreSQL database. There is no password here: it is in the editor's secret storage. */
export interface DatabaseLocation {
  kind: 'postgres';
  host: string;
  port: number;
  database: string;
  user: string;
  project: string;
}

/** Whether two locations are reached with the same password. */
export const accountOf = (at: DatabaseLocation) => JSON.stringify([at.host.toLowerCase(), at.port, at.database, at.user]);

export const serverOf = (at: DatabaseLocation) => `${at.database} on ${at.host}${at.port === 5432 ? '' : `:${at.port}`}`;

/** What people are shown for it, in prompts and in the header. Must never hold a password. */
export function labelOf(at: Location): string {
  switch (at.kind) {
    case 'folder': return at.path;
    case 'postgres': return `${at.project || 'a project with no name'} in database ${serverOf(at)}`;
  }
}

/** The project by its shortest name. Two folders can share it, so it is only shown beside, or as part of, the whole label. */
export function nameOf(at: Location): string {
  switch (at.kind) {
    case 'folder': return at.path.split(/[\\/]/).filter(Boolean).pop() ?? at.path;
    case 'postgres': return at.project || 'a project with no name';
  }
}

export function sameLocation(a: Location | undefined, b: Location | undefined): boolean {
  if (!a || !b) return a === b;
  switch (a.kind) {
    case 'folder': return b.kind === 'folder' && a.path === b.path;
    case 'postgres': return b.kind === 'postgres' && accountOf(a) === accountOf(b) && a.project === b.project;
  }
}
