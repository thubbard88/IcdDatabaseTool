import { isDeepStrictEqual } from 'node:util';
import type { Project } from '../core/model/types';
import { asOrdinary } from '../core/releaseRule';
import { ConflictError, EMPTY, type ProjectRepository } from './repository';

export interface Copied<P = Project> {
  project: P;
  /** Values this version does not know, which were taken along. */
  unknown: string[];
}

const TAKEN = 'There is a project already, and it was left alone. Choose a place that holds none.';
/** Without differences that mean nothing: undefined for a value that is absent, and an empty list of who changed what for none. */
const plain = ({ lastChanged, ...project }: Pick<Project, 'lastChanged'>, unknown: object = {}): unknown =>
  JSON.parse(JSON.stringify([{ ...project, lastChanged: lastChanged ?? {} }, unknown]));

/**
 * Copies what is stored in one place to another that holds nothing, history
 * and baselines included, whatever backends keep them. Never writes over a
 * project. Reads the copy back and compares it before calling it done. The copy of a governed project is an ordinary one, so
 * its release policy asks for no second check.
 */
export async function copyProject<P extends Pick<Project, 'lastChanged' | 'integrationNewer' | 'releasePolicy' | 'selfApproval'>>(from: ProjectRepository<P>, to: ProjectRepository<P>): Promise<Copied<P>> {
  const stored = await from.load();
  if (!stored) throw new Error('Nothing is stored yet, so there is nothing to copy. Save the project first.');
  if (await to.load()) throw new Error(TAKEN);
  if (stored.project.integrationNewer !== undefined) throw new Error('Nothing was copied. The project has integration data made by a newer version of ICD Workbench, which this version cannot read and so would leave out. Update the extension and copy again.');
  const unknown = stored.unknown ?? {};
  const project = asOrdinary(stored.project);
  try {
    await to.save(project, EMPTY, unknown);
  } catch (e) {
    throw e instanceof ConflictError ? new Error(TAKEN) : e;
  }
  const back = await to.load();
  if (!back || !isDeepStrictEqual(plain(back.project, back.unknown), plain(project, unknown))) {
    throw new Error('The copy was written, but does not read back the same as the original. Do not use it. The original has not been changed.');
  }
  return { project, unknown: Object.keys(unknown) };
}
