import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { cpus, release, tmpdir, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { embedded, hasReal, real } from '../test/postgresServer';
import { readFolder } from '../test/folder';
import { checked, jsonRepository, postgresRepository } from '../test/present';
import { Pictures } from '../src/extension/pictures';
import { SessionHost } from '../src/extension/session';
import type { ToWebview } from '../src/storage/messages';
import { named, stored } from '../src/core/stored/names';
import { toSend } from '../src/core/stored/records';
import { setUpTables } from '../src/storage/postgresRepository';
import { ConflictError, EMPTY, type ProjectRepository } from '../src/storage/repository';
import { designAt, pendingChanges } from '../src/core/changes';
import { lostCoverage } from '../src/core/lostCoverage';
import { runChecks } from '../src/core/checks';
import { generateHeader } from '../src/core/codegen';
import { historyProblems } from '../src/core/commits';
import { projectRequirements } from '../src/core/requirements';
import type { Project } from '../src/core/model/types';
import { arrange } from '../src/core/blocks/arrange';
import { dragStep, edited, large } from '../test/blocks/arrange/models';
import { pageAndHost, runProgram, writersAtOnce, type Where } from './benchmarkParts/programs';
import { commit, describe, LARGE, makeProject, SMALL } from './benchmarkParts/project';
import { lostEdits, savedAgain, triesText } from './benchmarkParts/writers';

/**
 * How long the storage and the calculations take on a large invented project, without a screen: npm run benchmark
 *   -- --check         fails when the slowest of 20 runs is over the limit in scripts/benchmark.limits.json
 *   -- --part=project  storage, opening and calculations on the large project
 *   -- --part=people   what people wait for: a save from the page to the disk and back, four who save at once, the memory
 *                      of the extension host, and a small project. Without --part, both. CI runs them side by side.
 *   -- --small         a tenth of the size in place of the large one, to try it out
 * The limits show a loss of speed on the computers of CI. docs/operations.md has the budgets that they are to come down to.
 */
const small = process.argv.includes('--small');
const BIG = small ? SMALL : LARGE;
const part = process.argv.find((a) => a.startsWith('--part='))?.slice(7);
const EDITORS = 4;
const ROUNDS = 5;

const results: { what: string; p50: number; p95: number; unit: 'ms' | 'MB' }[] = [];
async function measure(what: string, runs: number, work: (i: number) => unknown): Promise<void> {
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    await work(i);
    times.push(performance.now() - start);
  }
  record(what, times);
}
function record(what: string, times: number[]): void {
  times.sort((a, b) => a - b);
  // The nearest rank: of 20 runs the 10th and the 19th.
  const at = (share: number) => times[Math.ceil(share * times.length) - 1];
  results.push({ what, p50: at(0.5), p95: at(0.95), unit: 'ms' });
  console.log(`${what}: ${ms(at(0.5))}, 95 % within ${ms(at(0.95))}`);
}
/** One figure and no spread: the most there was. */
function recordMemory(what: string, bytes: number): void {
  const n = Math.round(bytes / 1e6);
  results.push({ what, p50: n, p95: n, unit: 'MB' });
  console.log(`${what}: ${n} MB`);
}

async function storage(name: string, open: () => ProjectRepository, first: Project): Promise<void> {
  let revision = await open().save(first, EMPTY);
  await measure(`${name}: open`, 20, async () => { if ((await open().load())!.revision !== revision) throw new Error('Read something else.'); });
  const r = open();
  let { project: p } = (await r.load())!;
  await measure(`${name}: save one edit`, 20, async (i) => { p = describe(p, i, `Saved ${i}`); revision = await r.save(p, revision); });
}

/** What people wait for: the project on its way to the screen, first as it was last time, and then the word that the folder still holds that. */
async function opening(dir: string, pictures: string, first: Project): Promise<void> {
  const open = () => checked(jsonRepository(dir));
  const at = { kind: 'folder', path: dir } as const;
  const make = new Pictures(pictures, { slowMs: 0 });
  make.keep(at, { project: first, revision: (await open().load())!.revision });
  await make.flush();
  const shown: number[] = [];
  const known: number[] = [];
  for (let i = 0; i < 20; i++) {
    const start = performance.now();
    let early = false;
    await new Promise<void>((done, failed) => {
      const post = (m: ToWebview) => {
        // As the extension sends it.
        JSON.stringify('project' in m && m.project ? { ...m, project: toSend(m.project as Project) } : m);
        const now = performance.now() - start;
        if (m.type === 'project' && m.unchecked) { early = true; shown.push(now); }
        else if (m.type === 'checked' && early) { known.push(now); void host.closed(); done(); }
        else failed(new Error(`Not the way it was meant to open: ${JSON.stringify(m).slice(0, 200)}`));
      };
      const host = new SessionHost(open, { post, ask: async () => undefined, error: (e) => failed(new Error(e)), show: () => {}, reopen: () => {} }, { need: async () => undefined }, undefined, undefined, undefined, new Pictures(pictures));
      host.start(at).catch(failed);
    });
  }
  record('Folder: shown', shown);
  record('Folder: checked', known);
}

/**
 * All press Save at the same moment, five times. Each saves its own edit, and starts again from what another one saved. The next
 * time is when all are through: with everybody saving without a pause, who is overtaken how often is a matter of luck, and
 * the slowest of 20 took from 39 to 120 seconds on the same computers with the same program.
 */
async function together(name: string, open: () => ProjectRepository): Promise<void> {
  const times: number[] = [];
  let overtaken = 0;
  const editors = await Promise.all(Array.from({ length: EDITORS }, async () => { const r = open(); const { project: p, revision } = (await r.load())!; return { r, p, revision }; }));
  for (let i = 0; i < 5; i++) await Promise.all(editors.map(async (e, who) => {
    const start = performance.now();
    for (;;) {
      try {
        const edited = describe(e.p, 100 + who * 10 + i, `Editor ${who}, ${i}`);
        e.revision = await e.r.save(edited, e.revision);
        e.p = edited;
        break;
      } catch (x) {
        if (!(x instanceof ConflictError)) throw x;
        overtaken += 1;
        ({ project: e.p, revision: e.revision } = x.stored!);
      }
    }
    times.push(performance.now() - start);
  }));
  const end = (await open().load())!.project;
  for (let who = 0; who < EDITORS; who++) for (let i = 0; i < 5; i++) if (end.signals[100 + who * 10 + i].description !== `Editor ${who}, ${i}`) throw new Error('An edit was lost.');
  record(`${name}: save one edit while ${EDITORS} save at once`, times);
  console.log(`  overtaken ${overtaken} times, no edit lost`);
}

const ms = (t: number) => `${t < 10 ? t.toFixed(1) : t.toFixed(0)} ms`;
const mb = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;
const heap = () => { (globalThis as { gc?: () => void }).gc?.(); return process.memoryUsage().heapUsed; };

/** Four writers, each a program of its own. */
async function programs(name: string, at: Where, load: () => Promise<Project>): Promise<void> {
  const all = await writersAtOnce(at, EDITORS, ROUNDS);
  const lost = lostEdits(await load(), EDITORS, ROUNDS);
  const again = savedAgain(all);
  if (again) throw new Error(`${again} times somebody had to save a second time, though each edits something else.`);
  if (lost.length) throw new Error(`Lost: ${lost.join('; ')}.`);
  record(`${name}: save one edit while ${EDITORS} programs save at once`, all.map((x) => x.ms));
  console.log(`  ${triesText(all)}; no edit lost`);
  // In the first round each program does everything for the first time.
  console.log(`  the slowest of each round: ${Array.from({ length: ROUNDS }, (_, i) => ms(Math.max(...all.slice(i * EDITORS, (i + 1) * EDITORS).map((x) => x.ms)))).join(', ')}`);
}

/** What a person waits for who works on a project in a folder: a program for the page, one for the host, and one for each writer. */
async function inFolder(name: string, dir: string, first: Project): Promise<void> {
  const save = (to: string) => checked(jsonRepository(to)).save(first, EMPTY);
  const whole = join(dir, 'page');
  await save(whole);
  // For the writers, as it was before anybody saved.
  const shared = join(dir, 'writers');
  cpSync(whole, shared, { recursive: true });
  // Read files are read again when they were written less than two seconds before.
  await new Promise((done) => setTimeout(done, 2500));
  const times = await pageAndHost(whole, join(dir, 'own'), 20);
  record(`${name}: an edit told to the host`, times.told);
  record(`${name}: one save, page to page`, times.saved);
  recordMemory(`${name}: most memory of one host`, times.memory);
  await programs(name, { folder: shared }, async () => (await checked(jsonRepository(shared)).load())!.project);
}

async function parts(dir: string, server: Awaited<ReturnType<typeof real>>): Promise<string> {
  const database = hasReal ? 'PostgreSQL' : 'Embedded PostgreSQL';
  const folder = () => checked(jsonRepository(join(dir, 'icd'), { lockWaitMs: 60_000 }));
  const db = (name: string) => () => checked(postgresRepository(name, { user: 'me', connect: () => server.connect() }));
  const p = makeProject(BIG);
  const inFiles = stored(p);

  if (part !== 'people') {
    await storage('Folder', folder, inFiles);
    await together('Folder', folder);
    await opening(join(dir, 'icd'), join(dir, 'pictures'), (await folder().load())!.project);
    await storage(database, db('Large'), inFiles);
    if (hasReal) await together(database, db('Large'));
  }

  if (part !== 'project') {
    await inFolder('Folder', join(dir, 'large'), inFiles);
    // The embedded engine has one connection, so it cannot show what several do at once.
    if (hasReal) {
      await db('Writers')().save(inFiles, EMPTY);
      await programs(database, { postgres: { ...server.at('Writers'), user: server.at('').user }, password: server.password }, async () => (await db('Writers')().load())!.project);
    }
    const little = makeProject(SMALL);
    const littleFiles = stored(little);
    await storage('Small folder', () => checked(jsonRepository(join(dir, 'small-icd'))), littleFiles);
    await inFolder('Small folder', join(dir, 'small'), littleFiles);
    const v = named(little);
    await measure('Checks of the whole project, small', 20, (i) => runChecks(describe(v, i, 'x')));
  }

  const about = `${BIG.signals} signals, ${BIG.devices} LRUs, ${BIG.buses} buses, ${BIG.commits} commits`;
  if (part === 'people') return about;

  const files = Object.values(readFolder(join(dir, 'icd'))).map((t) => Buffer.byteLength(t));
  const before = heap();
  const { project: opened } = (await folder().load())!;
  const v = named(opened);
  const held = heap() - before;
  // Used after the figure, so that the project the files were made of is not collected while it is taken.
  if (inFiles.signals.length !== p.signals.length) throw new Error('The signals are not the same in the files.');
  // A new object each time, as after an edit, so that nothing is answered from memory.
  await measure('Checks of the whole project', 20, (i) => runChecks(describe(v, i, 'x')));
  await measure('What is not committed', 20, (i) => { if (pendingChanges(describe(v, i + 200, 'x')).length < 1) throw new Error('Missed an edit.'); });
  await measure('Commit', 20, (i) => commit(describe(v, i + 200, 'x'), 5000));
  await measure('The history explains the design', 20, (i) => { if (historyProblems(describe(v, i, 'x')).length) throw new Error('It does not.'); });
  await measure('The design as of the first commit', 20, (i) => { if (!designAt(describe(v, i, 'x'), v.history.at(-1)!.rev)) throw new Error('Not found.'); });
  // As for someone who has the page of the changes open: the last commit is worked out once, and each edit again. A third of the signals has a limit, and one loses it.
  const limited = (x: Project['signals']) => x.map((s, i) => (i % 3 ? s : { ...s, endToEndMs: 300 }));
  const last = { ...v.committed, signals: limited(v.committed.signals) };
  const later = { ...v, signals: limited(v.signals).map((s, i) => { const { endToEndMs: _limit, ...rest } = s; return i ? s : rest; }) } as Project;
  await measure('Coverage lost since the last commit', 20, (i) => { if (lostCoverage(last, describe(later, i + 1, 'x'), v.history).length !== 1) throw new Error('One limit was removed.'); });
  await measure('Draft of all requirements', 20, (i) => projectRequirements(describe(v, i, 'x')));
  await measure('C header of one LRU', 20, (i) => { if (!generateHeader(describe(v, i, 'x'), v.devices[i].id, 'c', 'values').context) throw new Error('No header.'); });
  // 300 blocks and 1,000 lines. The tests count the work, and here is the time.
  const [free, close, moved, drag] = [large(0), large(33), edited(0), dragStep()];
  await measure('Arrange a block diagram', 20, () => arrange(free));
  await measure('Arrange a block diagram, a few blocks moved', 20, () => arrange(moved));
  await measure('Arrange a block diagram, a third of the blocks close together', 20, () => arrange(close));
  const first = arrange(drag.before);
  await measure('One step while a block is dragged', 20, () => arrange(drag.after, first));
  console.log(`\nThe open project takes ${mb(held)}; the most this program used at any moment was ${mb(process.resourceUsage().maxRSS * 1024)}.`);
  return `${about}; ${mb(files.reduce((a, b) => a + b, 0))} in ${files.length} files`;
}

async function main(): Promise<void> {
  if (part && part !== 'project' && part !== 'people') throw new Error(`There is no part "${part}".`);
  const dir = mkdtempSync(join(tmpdir(), 'icd-benchmark-'));
  const server = await (hasReal ? real() : embedded());
  try {
    const c = await server.connect();
    await setUpTables(c);
    c.close();
    const about = await parts(dir, server);
    console.log(`\n${process.platform} ${release()}, ${cpus()[0].model.trim()}, ${cpus().length} threads, ${Math.round(totalmem() / 2 ** 30)} GB, Node ${process.version}`);
    console.log(`${about}\n`);
    console.log('| | Median | 95 % within |\n|---|---|---|');
    for (const r of results) console.log(r.unit === 'MB' ? `| ${r.what} | ${r.p50} MB | ${r.p95} MB |` : `| ${r.what} | ${ms(r.p50)} | ${ms(r.p95)} |`);

    if (process.argv.includes('--check')) {
      const limits = JSON.parse(readFileSync(resolve('scripts/benchmark.limits.json'), 'utf8')) as Record<string, number>;
      const unknown = results.filter((r) => limits[r.what] === undefined);
      const over = results.filter((r) => r.p95 > limits[r.what]);
      for (const r of unknown) console.error(`No limit is given for "${r.what}".`);
      for (const r of over) console.error(r.unit === 'MB' ? `Too much: ${r.what} was ${r.p95} MB, over the limit of ${limits[r.what]} MB.` : `Too slow: ${r.what} took ${ms(r.p95)}, over the limit of ${limits[r.what]} ms.`);
      if (unknown.length || over.length) process.exitCode = 1;
      else console.log('\nAll within the limits.');
    }
  } finally {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}
if (!runProgram()) void main().catch((e) => { console.error(e); process.exitCode = 1; });
