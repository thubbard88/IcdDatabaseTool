import { parentPort, Worker, workerData } from 'node:worker_threads';
import { plural } from '../core/routing';
import { ProjectFileError } from '../storage/checked';
import { reportOn, type Report } from './report';
import { needShape, NotChecked, type Checker, type Reading } from './server';

/**
 * The work on one project, in a thread of its own that can be ended. So a project that takes too long, or too much memory, gets no
 * report, and the others get theirs.
 */

/** Undefined where the policy of the project asks for no second check. */
export type Judged = { checksum: string; report: Report } | undefined;
/** Works out the report on what was read, within so many seconds. */
export type Judge = (reading: Reading, checker: Checker, seconds: number) => Promise<Judged>;

type Told = { made: Judged } | { not: string } | { fault: string };

/** In this very thread, without a limit. */
export function judge(reading: Reading, checker: Checker): Judged {
  needShape(reading);
  return reportOn(reading, checker);
}

/** What the thread does. */
export function answer(): void {
  const { reading, checker } = workerData as { reading: Reading; checker: Checker };
  let told: Told;
  try {
    told = { made: judge(reading, checker) };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    told = e instanceof NotChecked || e instanceof ProjectFileError ? { not: message } : { fault: message };
  }
  parentPort!.postMessage(told);
}

/** `file`: a program that calls `answer` when it is started as a thread. */
export const apart = (file: string): Judge => (reading, checker, seconds) => new Promise((resolve, reject) => {
  // It needs nothing of the environment, which can hold the password.
  const thread = new Worker(file, { workerData: { reading, checker }, env: {} });
  const end = (settle: () => void) => { clearTimeout(timer); void thread.terminate(); settle(); };
  const timer = setTimeout(() => end(() => reject(new NotChecked(`The check took longer than ${plural(seconds, 'second')}, so it was ended. --time-limit gives it more time. If it never took that long before, look at what was committed last.`))), seconds * 1000);
  thread.once('message', (told: Told) => end(() => ('made' in told ? resolve(told.made) : reject('not' in told ? new NotChecked(told.not) : new Error(told.fault)))));
  thread.once('error', (e: NodeJS.ErrnoException) => end(() => reject(e.code === 'ERR_WORKER_OUT_OF_MEMORY' ? new NotChecked('The check needs more memory than Node gives it, so it was ended. NODE_OPTIONS=--max-old-space-size=8192 gives it more.') : e)));
  // After a message this comes too late to matter.
  thread.once('exit', () => end(() => reject(new Error('The thread of the check ended without an answer.'))));
});
