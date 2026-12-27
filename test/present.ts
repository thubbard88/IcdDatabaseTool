import type { Project } from '../src/core/model/types';
import { assertStorable, checked as wholeChecked, readProject as wholeRead } from '../src/storage/checked';
import * as files from '../src/storage/jsonFiles';
import { JsonRepository as WholeJson, type RepositoryOptions } from '../src/storage/jsonRepository';
import { LAYOUT, type Layout } from '../src/storage/layout';
import { stored } from '../src/core/stored/names';
import { PostgresRepository as WholePostgres, type PostgresOptions } from '../src/storage/postgresRepository';
import { inMemory } from '../src/storage/inMemory';
import { asRead, ChangedDirectlyError, kept as keptForm, opened } from '../src/core/stored/records';
import { ConflictError, type ProjectRepository, type Stored } from '../src/storage/repository';
import type { StoredProject } from '../src/core/stored/storedProject';

/** Storage as seen from the present form, for the many tests that put a project together in it. */

const plainly = opened;
/** A project that a test changes directly from here on, past the records. */
export const byHand = (p: Project): Project => { const { committed, ...rest } = asRead(p); return { ...rest, committed: committed && asRead(committed) } as Project; };
/** A test may put a project together by hand, or change the form that is read of one: then that is what it means. */
export function fromPlain(p: Project): StoredProject {
  try { return keptForm(p); } catch (e) {
    if (!(e instanceof ChangedDirectlyError)) throw e;
    return keptForm(byHand(stored(p)));
  }
}
const present = (r: ProjectRepository<StoredProject>) => inMemory(r, plainly, fromPlain);

export const toFiles = (p: Project, layout: Layout = LAYOUT) => { assertStorable(p); return whole4(p, layout); };
const whole4 = (p: Project, layout: Layout) => files.toFiles(layout.format < 4 ? byHand(stored(p)) : fromPlain(p), layout);
export const fromFiles = (set: files.FileSet, newest?: Layout): Project => plainly(files.fromFiles(set, newest));
export const readFiles = (set: files.FileSet) => { const { project, warnings } = files.readFiles(set); return { project: plainly(project), warnings }; };
export const readProject = (raw: unknown): Project => plainly(wholeRead(raw));

/** The backend itself, without a word of the present form, for `checked` below. */
const whole = new WeakMap<object, ProjectRepository<StoredProject>>();
type Seen = ProjectRepository & Required<Pick<ProjectRepository, 'watch'>>;
const seen = (r: ProjectRepository<StoredProject>): Seen => { const p = present(r) as Seen; whole.set(p, r); return p; };
export const jsonRepository = (folder: string, options?: RepositoryOptions) => seen(new WholeJson(folder, options));
export const postgresRepository = (name: string, options: PostgresOptions) => seen(new WholePostgres(name, options));
/** One put together in a test, that takes the present form: the way back, so that what is checked is the whole all the same. */
const backed = (r: ProjectRepository): ProjectRepository<StoredProject> => {
  // In the form it has: "checked" brings it up to date, as it does with old data.
  const kept = (x: Stored) => ({ ...x, project: x.project.records ? byHand(x.project) : x.project }) as unknown as Stored<StoredProject>;
  const again = (e: unknown) => (e instanceof ConflictError && e.stored ? new ConflictError(kept(e.stored as Stored)) : e);
  return {
    load: async () => { const x = await r.load(); return x && kept(x); },
    save: async (p, base, unknown, progress) => { try { return await r.save(byHand(plainly(p)), base, unknown, progress); } catch (e) { throw again(e); } },
    ...(r.conversion && { conversion: () => r.conversion!() }),
    ...(r.others && { others: () => r.others!() }),
    ...(r.watch && { watch: (on, onError, onFine) => r.watch!((x) => on(kept(x)), onError, onFine) }),
  };
};
export const checked = (r: ProjectRepository): ProjectRepository => present(wholeChecked(whole.get(r) ?? backed(r)));
