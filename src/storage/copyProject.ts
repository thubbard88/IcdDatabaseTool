import { isDeepStrictEqual } from 'node:util';
import type { Project } from '../model/types';
import { ConflictError, EMPTY, type ProjectRepository } from './repository';

export interface Copied {
  project: Project;
  /** Values this version does not know, which were taken along. */
  unknown: string[];
}

const TAKEN = 'There is a project already, and it was left alone. Choose a place that holds none.';
/** Without the difference between a value that is absent and one that is undefined, which storage does not keep. */
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/**
 * Copies what is stored in one place to another that holds nothing, history
 * and baselines included, whatever backends keep them. Never writes over a
 * project. Reads the copy back and compares it before calling it done.
 */
export async function copyProject(from: ProjectRepository, to: ProjectRepository): Promise<Copied> {
  const stored = await from.load();
  if (!stored) throw new Error('Nothing is stored yet, so there is nothing to copy. Save the project first.');
  if (await to.load()) throw new Error(TAKEN);
  const unknown = stored.unknown ?? {};
  try {
    await to.save(stored.project, EMPTY, unknown);
  } catch (e) {
    throw e instanceof ConflictError ? new Error(TAKEN) : e;
  }
  const back = await to.load();
  if (!back || !isDeepStrictEqual(plain([back.project, back.unknown ?? {}]), plain([stored.project, unknown]))) {
    throw new Error('The copy was written, but does not read back the same as the original. Do not use it. The original has not been changed.');
  }
  return { project: stored.project, unknown: Object.keys(unknown) };
}
