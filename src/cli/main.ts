import { writeSync } from 'node:fs';
import { run } from './run';

/** Written to the end before the program stops, also into a pipe that takes it slowly. */
function say(to: 1 | 2, text: string): void {
  const bytes = Buffer.from(text);
  for (let at = 0; at < bytes.length;) {
    try {
      at += writeSync(to, bytes, at);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EAGAIN') throw e;
    }
  }
}

void run(process.argv.slice(2)).then(({ code, stdout, stderr }) => {
  process.exitCode = code;
  try {
    if (stderr) say(2, stderr);
    if (stdout) say(1, stdout);
  } catch (e) {
    // Whoever read the output has seen enough, such as `head`.
    if ((e as NodeJS.ErrnoException).code !== 'EPIPE') throw e;
  }
});
