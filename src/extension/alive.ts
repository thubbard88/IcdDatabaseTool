import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/**
 * A file that is there while this run of the extension is. The pages it makes read it, which the editor does for them
 * without the extension host, so a busy host or a computer that slept is never taken for one that has gone. After a
 * restart of the extensions an open tab stays, with nothing to answer it, and this is how its page finds out: the run
 * that ends removes its file, and for one that was killed the next run does.
 *
 * Beside the marks is a file that stays. A page reads it to know that reading works at all. It is not one of the
 * extension's own files, as after an update the editor may delete the folder of the version that made the page.
 *
 * Knows nothing of the editor, so it can be tested on its own.
 */

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

export interface Mark {
  file: string;
  control: string;
  /** At once, as the editor may not wait. */
  remove(): void;
}

export function markRun(dir: string, run: string, { pid = process.pid, host = os.hostname(), alive = running } = {}): Mark {
  // A storage folder can be shared by computers, where a process number means nothing on another one.
  const here = `${host.replace(/[^\w-]/g, '_').slice(0, 40)}.`;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith(here) && !alive(Number(name.slice(here.length).split('.')[0]))) fs.rmSync(path.join(dir, name), { force: true });
  }
  // Without a dot, so that no name of a computer makes it one of the marks.
  const control = path.join(dir, 'control');
  fs.writeFileSync(control, '');
  const file = path.join(dir, `${here}${pid}.${run}`);
  fs.writeFileSync(file, '');
  return { file, control, remove: () => fs.rmSync(file, { force: true }) };
}
