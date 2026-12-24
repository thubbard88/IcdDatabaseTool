import type { Project } from '../model/types';
import { migrate } from './migrate';
import { stored as inStoredForm, TwoFormsError } from './names';
import { ConflictError, type ProjectRepository, type Stored } from './repository';
import { refusal, storeProblems } from './storable';
import { describe, shapeProblems } from './validate';

/**
 * The checks every backend goes through, on the way in and on the way out. A
 * backend only has to keep and give back values; `checked` sees to it that
 * nothing wrong reaches the screens and nothing unreadable reaches storage.
 */

/** What is stored, or was about to be, is not a project that can be used. */
export class ProjectFileError extends Error {}

/** The parts of a stored project. An optional one was added after the first release, so older data does not have it. */
const PARTS: Record<Exclude<keyof Project, 'records'>, 'required' | 'optional'> = {
  baselineLabel: 'required', baseline: 'required', nextRelease: 'required', approvals: 'required', commitDraft: 'required',
  signals: 'required', subsystems: 'required', messages: 'required', devices: 'required', buses: 'required', realizations: 'required',
  roles: 'required', mappings: 'required', discreteLinks: 'required', connectors: 'required', connectorTypes: 'required',
  history: 'required', baselines: 'required',
  committed: 'optional', samplingMethods: 'optional', deviceTypes: 'optional', busTypes: 'optional', requirementIds: 'optional', dispositions: 'optional', removedIds: 'optional', approvalRecords: 'optional',
  lastChanged: 'optional', missingApprovals: 'optional', oldNames: 'optional',
};
export const PROJECT_KEYS = Object.keys(PARTS) as (keyof typeof PARTS)[];
export const isOptional = (key: keyof typeof PARTS) => PARTS[key] === 'optional';

const MAX_SHOWN = 5;

/** "signals at [3].rateHz". A backend with better names for its places gives its own. */
const place = (key: keyof Project, path: string) => (path ? `${key} at ${path}` : key);

/**
 * Turns values read from storage into a project: checks the shape of every
 * collection, then brings older data up to date, in which devices and buses are
 * referred to by ID (see names.ts). Throws, naming the place, when
 * the result would not be safe to show. Values not known here are left out.
 */
export function readProject(raw: unknown, where: (key: keyof Project, path: string) => string = place): Project {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new ProjectFileError(`The stored project: expected an object, found ${describe(raw)}.`);
  const values = raw as Record<string, unknown>;
  const present = PROJECT_KEYS.filter((k) => values[k] !== undefined);
  const missing = PROJECT_KEYS.filter((k) => values[k] === undefined && !isOptional(k));
  if (missing.length) throw new ProjectFileError(`The stored project has no ${missing.map((k) => `"${k}"`).join(', ')}.`);
  const problems = present.flatMap((k) => shapeProblems(k, values[k]).map((x) => `${where(k, x.path)}: expected ${x.expected}, found ${x.actual}.`));
  if (problems.length) {
    const more = problems.length - MAX_SHOWN;
    throw new ProjectFileError(problems.slice(0, MAX_SHOWN).join(' ') + (more > 0 ? ` And ${more} more.` : ''));
  }
  try {
    return migrate(Object.fromEntries(present.map((k) => [k, values[k]])));
  } catch (e) {
    throw e instanceof TwoFormsError ? new ProjectFileError(e.message) : e;
  }
}

/** The project in the form it is stored in. Throws, naming the record, when it could not be read back from that. */
export function storable(given: Project): Project {
  assertStorable(given);
  const project = inStoredForm(given);
  if (project !== given) assertStorable(project);
  return project;
}

/** Throws, naming the record, when a project could not be read back once stored. */
export function assertStorable(project: Project): void {
  const missing = PROJECT_KEYS.filter((k) => project[k] === undefined && !isOptional(k)).map((k) => `The project has no "${k}".`);
  const problems = [...missing, ...storeProblems(project)];
  if (problems.length) throw new ProjectFileError(refusal(problems));
}

/** Puts the checks around a backend. Whoever opens one passes it through here, so that no backend has to remember them. */
export function checked(repository: ProjectRepository): ProjectRepository {
  const accept = (stored: Stored): Stored => ({ ...stored, project: readProject(stored.project) });
  return {
    async load() {
      const stored = await repository.load();
      return stored && accept(stored);
    },
    async save(given, base, unknown) {
      const project = storable(given);
      try {
        return await repository.save(project, base, unknown);
      } catch (e) {
        if (!(e instanceof ConflictError) || !e.stored) throw e;
        let stored: Stored;
        try {
          stored = accept(e.stored);
        } catch (why) {
          throw new Error(`Nothing was written, because what is stored has changed and cannot be read. ${(why as Error).message}`);
        }
        throw new ConflictError(stored);
      }
    },
    ...(repository.conversion && { conversion: () => repository.conversion!() }),
    ...(repository.others && { others: () => repository.others!() }),
    ...(repository.watch && {
      watch: (onChange: (stored: Stored) => void, onError: (error: Error) => void, onFine?: (read: boolean) => void) => repository.watch!((stored) => {
        let good: Stored;
        try {
          good = accept(stored);
        } catch (e) {
          return onError(e as Error);
        }
        onChange(good);
      }, onError, onFine),
    }),
  };
}
