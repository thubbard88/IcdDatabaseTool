import type { GovernedAct, Question } from '../core/model/governed';
import type { Project } from '../core/model/types';
import { migrate } from '../core/stored/migrate';
import { alongPolicy } from '../core/releasePolicy';
import { asOrdinary, ruledBy, withoutRules } from '../core/releaseRule';
import { TwoFormsError } from '../core/stored/names';
import { inOrder } from '../core/stored/order';
import { blocksInOrder } from '../core/stored/blocksInOrder';
import { converted } from '../core/stored/records';
import { ConflictError, EMPTY, type Access, type ChangeOptions, type ProjectRepository, type Stored, type Work } from './repository';
import { isSound, refusal, storeProblems } from '../core/stored/storable';
import type { StoredProject } from '../core/stored/storedProject';
import { describe, INSTANCE_KEYS, instanceShapeProblems, shapeProblems } from '../core/stored/validate';

/**
 * The checks every backend goes through, on the way in and on the way out. A
 * backend only has to keep and give back values; `checked` sees to it that
 * nothing wrong reaches the screens and nothing unreadable reaches storage.
 */

/** What is stored, or was about to be, is not a project that can be used. */
export class ProjectFileError extends Error {}

/** The parts of a stored project. An optional one was added after the first release, so older data does not have it. `selfApproval` is only ever read from a server. */
const PARTS: Record<Exclude<keyof Project, 'records' | 'selfApproval'>, 'required' | 'optional'> = {
  baselineLabel: 'required', baseline: 'required', nextRelease: 'required', approvals: 'required', commitDraft: 'required',
  signals: 'required', subsystems: 'required', messages: 'required', devices: 'required', buses: 'required', realizations: 'required',
  roles: 'required', mappings: 'required', discreteLinks: 'required', connectors: 'required', connectorTypes: 'required',
  history: 'required', baselines: 'required',
  committed: 'optional', samplingMethods: 'optional', deviceTypes: 'optional', busTypes: 'optional', requirementIds: 'optional', sourceNeeds: 'optional', blocks: 'optional', blockTypes: 'optional', blockPlaces: 'optional', blockSettings: 'optional', dispositions: 'optional', removedIds: 'optional', approvalRecords: 'optional',
  targets: 'optional', signalBindings: 'optional', configurations: 'optional', symbolLists: 'optional', integrationNewer: 'optional',
  lastChanged: 'optional', missingApprovals: 'optional', releasePolicy: 'optional', library: 'optional', oldNames: 'optional',
};
export const PROJECT_KEYS = Object.keys(PARTS) as (keyof typeof PARTS)[];
/**
 * The parts of a project in format 4 that have a shape. A release policy has none here: one that cannot be read does not
 * stop the project from opening, and core/releasePolicy.ts says what is wrong with it.
 */
export const STORED_KEYS: string[] = [...PROJECT_KEYS.filter((k) => k !== 'roles' && k !== 'releasePolicy' && !INSTANCE_KEYS.includes(k)), ...INSTANCE_KEYS];
/** All parts of a project in format 4 that this version knows. */
export const KNOWN_KEYS: string[] = [...STORED_KEYS, 'releasePolicy'];
export const isOptional = (key: string) => key === 'unplaced' || PARTS[key as keyof typeof PARTS] === 'optional';
/** Whether these values are in format 4, whatever is wrong with them otherwise. */
export const isShared = (values: object): boolean => 'definitions' in values;
const keysOf = (values: object): string[] => (isShared(values) ? KNOWN_KEYS : PROJECT_KEYS);

const MAX_SHOWN = 5;

/** "signals at [3].rateHz". A backend with better names for its places gives its own. */
const place = (key: string, path: string) => (path ? `${key} at ${path}` : key);

/**
 * Turns values read from storage into a project: checks the shape of every
 * collection, then brings older data up to date (migrate.ts), and at last into
 * the form with shared definitions (records.ts). Throws, naming the place, when
 * the result would not be safe to show. Values not known here are left out.
 */
export function readProject(raw: unknown, where: (key: string, path: string) => string = place): StoredProject {
  if (typeof raw === 'object' && raw !== null && good.has(raw)) return raw as StoredProject;
  const project = projectOf(raw, where);
  // Read once more, it would come out the very same. One in an older form, or without these two, gets its parts in another order.
  const { definitions, removedIds, approvalRecords } = raw as Partial<StoredProject>;
  if (definitions && removedIds && approvalRecords) good.add(project);
  return project;
}
/** What was found good here. A backend that reads through this, and `checked` around it, ask the same of one object, and nobody changes a project that was read. */
const good = new WeakSet<object>();

function projectOf(raw: unknown, where: (key: string, path: string) => string): StoredProject {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new ProjectFileError(`The stored project: expected an object, found ${describe(raw)}.`);
  const values = raw as Record<string, unknown>;
  const present = keysOf(values).filter((k) => values[k] !== undefined);
  const shapes = isShared(values) ? instanceShapeProblems : shapeProblems;
  const missing = keysOf(values).filter((k) => values[k] === undefined && !isOptional(k));
  if (missing.length) throw new ProjectFileError(`The stored project has no ${missing.map((k) => `"${k}"`).join(', ')}.`);
  // Only the records that were not looked at before. Where one of them is not good, all are, to say what and where.
  const problems = present.every((k) => isSound(k, values[k], shapes)) ? [] : present.flatMap((k) => shapes(k, values[k]).map((x) => `${where(k, x.path)}: expected ${x.expected}, found ${x.actual}.`));
  if (problems.length) {
    const more = problems.length - MAX_SHOWN;
    throw new ProjectFileError(problems.slice(0, MAX_SHOWN).join(' ') + (more > 0 ? ` And ${more} more.` : ''));
  }
  const held = Object.fromEntries(present.map((k) => [k, values[k]]));
  if (isShared(values)) {
    const p = held as unknown as StoredProject;
    // The first two are always there, so that two people adding to them at once are merged record by record.
    return blocksInOrder(alongPolicy({ ...p, removedIds: p.removedIds ?? {}, approvalRecords: p.approvalRecords ?? [], history: inOrder(p.history) }));
  }
  try {
    return blocksInOrder(converted(migrate(held)));
  } catch (e) {
    throw e instanceof TwoFormsError ? new ProjectFileError(e.message) : e;
  }
}

/** Throws, naming the record, when a project could not be read back once stored. */
export function assertStorable(project: Project | StoredProject): void {
  const missing = keysOf(project).filter((k) => (project as unknown as Record<string, unknown>)[k] === undefined && !isOptional(k)).map((k) => `The project has no "${k}".`);
  const problems = [...missing, ...storeProblems(project)];
  if (problems.length) throw new ProjectFileError(refusal(problems));
}

/** Puts the checks around a backend. Whoever opens one passes it through here, so that no backend has to remember them. */
export function checked(repository: ProjectRepository<StoredProject>): ProjectRepository<StoredProject> {
  const accept = (stored: Stored<StoredProject>): Stored<StoredProject> => ({ ...stored, project: ruledBy(readProject(stored.project), stored.governed) });
  const conflict = (e: unknown): never => {
    if (!(e instanceof ConflictError) || !e.stored) throw e;
    let stored: Stored<StoredProject>;
    try {
      stored = accept(e.stored as Stored<StoredProject>);
    } catch (why) {
      throw new Error(`Nothing was written, because what is stored has changed and cannot be read. ${(why as Error).message}`);
    }
    throw new ConflictError(stored);
  };
  return {
    async load() {
      const stored = await repository.load();
      return stored && accept(stored);
    },
    async save(project, base, unknown, progress, made) {
      assertStorable(project);
      // What is new in its place is governed by nobody yet.
      return repository.save(blocksInOrder(alongPolicy((base === EMPTY ? asOrdinary : withoutRules)(project))), base, unknown, progress, made && ((stored) => made(accept(stored)))).catch(conflict);
    },
    ...(repository.change && {
      change: async (work: Work<StoredProject>, options: ChangeOptions<StoredProject>) => {
        const done = await repository.change!((stored, seen) => { const next = work(seen ? stored : accept(stored), seen); assertStorable(next); return blocksInOrder(alongPolicy(withoutRules(next))); }, options).catch(conflict);
        return { ...done, stored: accept(done.stored) };
      },
    }),
    ...(repository.act && { act: async (act: GovernedAct, base: string) => { const stored = await repository.act!(act, base).catch(conflict); return stored && accept(stored); } }),
    ...(repository.ask && { ask: (question: Question) => repository.ask!(question) }),
    ...(repository.conversion && { conversion: (project?: StoredProject) => repository.conversion!(project) }),
    ...(repository.others && { others: () => repository.others!() }),
    ...(repository.access && { access: (how?: 'save') => repository.access!(how) }),
    ...(repository.watch && {
      watch: (onChange: (stored: Stored<StoredProject>) => void, onError: (error: Error) => void, onFine?: (read: boolean) => void, onAccess?: (access: Access) => void) => repository.watch!((stored) => {
        let good: Stored<StoredProject>;
        try {
          good = accept(stored);
        } catch (e) {
          return onError(e as Error);
        }
        onChange(good);
      }, onError, onFine, onAccess),
    }),
  };
}
