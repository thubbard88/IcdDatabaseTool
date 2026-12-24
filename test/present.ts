import type { Project } from '../src/model/types';
import { checked as wholeChecked, readProject as wholeRead } from '../src/storage/checked';
import * as files from '../src/storage/jsonFiles';
import { JsonRepository as WholeJson, type RepositoryOptions } from '../src/storage/jsonRepository';
import { LAYOUT, type Layout } from '../src/storage/layout';
import { stored } from '../src/storage/names';
import { PostgresRepository as WholePostgres, type PostgresOptions } from '../src/storage/postgresRepository';
import { present } from '../src/storage/present';
import { converted, opened } from '../src/storage/records';
import type { ProjectRepository } from '../src/storage/repository';
import type { StoredProject } from '../src/storage/storedProject';

/** Storage as seen from the present form, for the many tests that put a project together in it. */

export const toFiles = (p: Project, layout: Layout = LAYOUT) => files.toFiles(layout.format < 4 ? stored(p) : converted(stored(p)), layout);
export const fromFiles = (set: files.FileSet, newest?: Layout): Project => opened(files.fromFiles(set, newest));
export const readFiles = (set: files.FileSet) => { const { project, warnings } = files.readFiles(set); return { project: opened(project), warnings }; };
export const readProject = (raw: unknown): Project => opened(wholeRead(raw));

/** The backend itself, without a word of the present form, for `checked` below. */
const whole = new WeakMap<object, ProjectRepository<StoredProject>>();
type Seen = ProjectRepository & Required<Pick<ProjectRepository, 'watch'>>;
const seen = (r: ProjectRepository<StoredProject>): Seen => { const p = present(r) as Seen; whole.set(p, r); return p; };
export const jsonRepository = (folder: string, options?: RepositoryOptions) => seen(new WholeJson(folder, options));
export const postgresRepository = (name: string, options: PostgresOptions) => seen(new WholePostgres(name, options));
export const checked = (r: ProjectRepository): ProjectRepository => { const own = whole.get(r); return present(wholeChecked(own ?? r as unknown as ProjectRepository<StoredProject>)); };
