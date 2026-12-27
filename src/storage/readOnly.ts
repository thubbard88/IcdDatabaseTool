import { checked } from './checked';
import { JsonRepository } from './jsonRepository';
import { ReadOnlyError, type Stored } from './repository';
import type { StoredProject } from '../core/stored/storedProject';

/** Longer than a save takes, so that one under way is waited for. */
const TRIES = 20;
const WAIT_MS = 100;

/**
 * The project in a folder, for a program that must not write there. Older data is brought up to date in memory only. A
 * save that was interrupted is not finished, which takes a lock and new files: it is reported.
 */
export async function loadReadOnly(folder: string, waitMs = WAIT_MS): Promise<Stored<StoredProject> | undefined> {
  const repository = checked(new JsonRepository(folder, { readOnly: true }));
  for (let i = 1; ; i++) {
    try {
      return await repository.load();
    } catch (e) {
      if (!(e instanceof ReadOnlyError)) throw e;
      if (i === TRIES) throw new ReadOnlyError('A save to this folder was interrupted, so its files may not belong together. Open the folder in ICD Workbench, which finishes the save, and try again. Nothing was changed here.');
      await new Promise((done) => setTimeout(done, waitMs));
    }
  }
}
