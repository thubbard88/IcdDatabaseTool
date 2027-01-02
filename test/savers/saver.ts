/**
 * One program that saves into a data folder, again and again, for severalWriters.test.ts. Writer `k` owns the signal and the
 * LRU at place `k`, and writes one number into both, so a save that is half there shows as two numbers. It tells what it does
 * in lines on its output: "has n" after opening, "saving n" before a save, "stored n" after it, and "fault ..." for what it
 * saw that must not be. "dies" comes before it kills itself, as on Windows that looks from outside like any other end with 1.
 *
 * `dieAt`: it kills itself at that file write of the second save that writes, as when the computer stops it in the middle.
 */
import { writeSync } from 'node:fs';
import { JsonRepository, replaceFile } from '../../src/storage/jsonRepository';
import { ConflictError } from '../../src/storage/repository';
import type { StoredProject } from '../../src/core/stored/storedProject';

const [dir, writer, writers, until, dieAt] = process.argv.slice(2);
const k = Number(writer);
const tell = (line: string) => writeSync(1, `${line}\n`);

const seen = new Array<number>(Number(writers)).fill(0);
/** What each writer has stored, as far as this project says. Never less than seen before, and the same in both places. */
function look(p: StoredProject) {
  for (let i = 0; i < seen.length; i++) {
    const [a, b] = [p.signals[i].description, p.devices[i].title].map((x) => Number(/^saved (\d+)$/.exec(x ?? '')?.[1] ?? 0));
    if (a !== b) tell(`fault half of save ${Math.max(a, b)} of writer ${i} is there`);
    if (a < seen[i]) tell(`fault save ${seen[i]} of writer ${i} is gone, there is ${a}`);
    seen[i] = a;
  }
}
const mine = (p: StoredProject, n: number): StoredProject => ({
  ...p,
  signals: p.signals.map((s, i) => (i === k ? { ...s, description: `saved ${n}` } : s)),
  devices: p.devices.map((d, i) => (i === k ? { ...d, title: `saved ${n}` } : d)),
});

/**
 * How long it goes on trying after the end. A program that is killed between making the lock and writing into it leaves an
 * empty one, which says nothing of who made it, so the others believe it for 30 s. That can happen twice, one after the
 * other: once before the end, and once to the last life of the writer that is killed from outside. Nobody is killed after that.
 */
const TRIES_MS = 75_000;

/** Nobody saves again in the same moment. Without this the others, who look for the lock now and then, would hardly get a turn. */
const pause = () => new Promise((done) => setTimeout(done, 40));

async function main() {
  let saves = 0;
  let writes = 0;
  const repo = new JsonRepository(dir, {
    lockWaitMs: 1000,
    ...(dieAt ? { replace: async (file: string, text: string, last?: () => Promise<void>) => { if (saves === 2 && ++writes === Number(dieAt)) { tell('dies'); process.kill(process.pid, 'SIGKILL'); } await replaceFile(file, text, last); } } : {}),
  });
  // While another is saving, or holds the lock because it was killed, it is tried again.
  const patiently = async <T>(work: () => Promise<T>): Promise<T> => {
    for (;;) {
      try { return await work(); } catch (e) {
        if (!/Another program is saving|The files keep changing/.test((e as Error).message)) throw e;
        if (Date.now() > Number(until) + TRIES_MS) throw e;
      }
    }
  };
  const opened = (await patiently(() => repo.load()))!;
  if (opened.warning) tell(`fault opened with: ${opened.warning}`);
  let { project, revision } = opened;
  look(project);
  tell(`has ${seen[k]}`);
  // As the workbench does it now: what this one changes is put on whatever is stored by then.
  if (process.env.ICD_SAVER === 'change') for (let n = seen[k] + 1; Date.now() < Number(until); n++) {
    tell(`saving ${n}`);
    saves += 1;
    const { stored } = await patiently(() => repo.change((now) => { look(now.project); return mine(now.project, n); }, { base: revision, known: project }));
    ({ project, revision } = stored);
    look(project);
    if (seen[k] !== n) tell(`fault save ${n} is not in what came back`);
    tell(`stored ${n}`);
    await pause();
  }
  for (let n = seen[k] + 1; Date.now() < Number(until); n++) {
    for (;;) {
      tell(`saving ${n}`);
      // Counted for each try that gets as far as writing: a refused one writes nothing.
      saves += 1;
      try {
        const next = mine(project, n);
        revision = await patiently(() => repo.save(next, revision));
        project = next;
        break;
      } catch (e) {
        saves -= 1;
        if (!(e instanceof ConflictError)) throw e;
        ({ project, revision } = e.stored!);
        look(project);
      }
    }
    seen[k] = n;
    tell(`stored ${n}`);
    await pause();
  }
}
/** All that is known of the error, in one line, so that the test can say what the program died of. */
const died = (e: unknown) => {
  const { stack, code, syscall, path } = e as NodeJS.ErrnoException;
  tell(`fault ended by ${JSON.stringify({ code, syscall, path, stack: stack ?? String(e) })}`);
  process.exit(1);
};
process.on('uncaughtException', died).on('unhandledRejection', died);
main().catch(died);
