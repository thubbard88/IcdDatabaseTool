import type { Project } from '../src/model/types';
import { assertStorable, checked as wholeChecked, readProject as wholeRead } from '../src/storage/checked';
import * as files from '../src/storage/jsonFiles';
import { JsonRepository as WholeJson, type RepositoryOptions } from '../src/storage/jsonRepository';
import { LAYOUT, type Layout } from '../src/storage/layout';
import { stored } from '../src/storage/names';
import { PostgresRepository as WholePostgres, type PostgresOptions } from '../src/storage/postgresRepository';
import { present } from '../src/storage/present';
import { converted, kept, opened } from '../src/storage/records';
import { ConflictError, type ProjectRepository, type Stored } from '../src/storage/repository';
import type { StoredProject } from '../src/storage/storedProject';

/** Storage as seen from the present form, for the many tests that put a project together in it. */

export const toFiles = (p: Project, layout: Layout = LAYOUT) => { assertStorable(p); return whole4(p, layout); };
const withoutRecords = (p: Project): Project => { const bare = <T extends object>(x: T): T => { const { records: _r, ...rest } = x as T & { records?: unknown }; return rest as T; }; return { ...bare(p), ...(p.committed ? { committed: bare(p.committed) } : {}) }; };
const whole4 = (p: Project, layout: Layout) => files.toFiles(layout.format < 4 ? withoutRecords(stored(p)) : p.records ? kept(p) : converted(p), layout);
export const fromFiles = (set: files.FileSet, newest?: Layout): Project => opened(files.fromFiles(set, newest));
export const readFiles = (set: files.FileSet) => { const { project, warnings } = files.readFiles(set); return { project: opened(project), warnings }; };
export const readProject = (raw: unknown): Project => opened(wholeRead(raw));

/** The backend itself, without a word of the present form, for `checked` below. */
const whole = new WeakMap<object, ProjectRepository<StoredProject>>();
type Seen = ProjectRepository & Required<Pick<ProjectRepository, 'watch'>>;
const seen = (r: ProjectRepository<StoredProject>): Seen => { const p = present(r) as Seen; whole.set(p, r); return p; };
export const jsonRepository = (folder: string, options?: RepositoryOptions) => seen(new WholeJson(folder, options));
export const postgresRepository = (name: string, options: PostgresOptions) => seen(new WholePostgres(name, options));
/** One put together in a test, that takes the present form: the way back, so that what is checked is the whole all the same. */
const backed = (r: ProjectRepository): ProjectRepository<StoredProject> => {
  // In the form it has: "checked" brings it up to date, as it does with old data.
  const kept = (x: Stored) => x as unknown as Stored<StoredProject>;
  const again = (e: unknown) => (e instanceof ConflictError && e.stored ? new ConflictError(kept(e.stored as Stored)) : e);
  return {
    load: async () => { const x = await r.load(); return x && kept(x); },
    save: async (p, base, unknown) => { try { return await r.save(opened(p), base, unknown); } catch (e) { throw again(e); } },
    ...(r.conversion && { conversion: () => r.conversion!() }),
    ...(r.others && { others: () => r.others!() }),
    ...(r.watch && { watch: (on, onError, onFine) => r.watch!((x) => on(kept(x)), onError, onFine) }),
  };
};
export const checked = (r: ProjectRepository): ProjectRepository => present(wholeChecked(whole.get(r) ?? backed(r)));
