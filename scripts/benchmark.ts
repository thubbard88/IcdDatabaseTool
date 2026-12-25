import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { cpus, release, tmpdir, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { embedded, hasReal, real } from '../test/postgresServer';
import { readFolder } from '../test/folder';
import { manyDevices } from '../test/largeProject';
import { checked, jsonRepository, postgresRepository } from '../test/present';
import { Pictures } from '../src/extension/pictures';
import { SessionHost } from '../src/extension/session';
import type { ToWebview } from '../src/storage/messages';
import { designOf } from '../src/storage/migrate';
import { named, stored } from '../src/storage/names';
import { toSend } from '../src/storage/records';
import { setUpTables } from '../src/storage/postgresRepository';
import { ConflictError, EMPTY, type ProjectRepository } from '../src/storage/repository';
import { commitChanges, designAt, pendingChanges } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { generateHeader } from '../src/webview/lib/codegen';
import { historyProblems } from '../src/webview/lib/commits';
import { changeId } from '../src/webview/lib/diff';
import { projectRequirements } from '../src/webview/lib/requirements';
import type { Project } from '../src/webview/model/types';

/**
 * How long the storage and the calculations take on a large invented project, without a screen: npm run benchmark
 *   -- --check   fails when the slowest of 20 runs is over the limit in scripts/benchmark.limits.json
 *   -- --small   a tenth of the size, to try it out
 * The limits are several times what the computers of CI need, so they show a large loss of speed only.
 */
const small = process.argv.includes('--small');
const [DEVICES, BUSES, SIGNALS, COMMITS] = small ? [40, 10, 1000, 100] : [300, 60, 10_000, 1000];
const EDITORS = 4;

const results: { what: string; p50: number; p95: number; runs: number }[] = [];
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
  results.push({ what, p50: at(0.5), p95: at(0.95), runs: times.length });
  console.log(`${what}: ${ms(at(0.5))}, 95 % within ${ms(at(0.95))}`);
}

const describe = (p: Project, i: number, description: string): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description } : s)) });
const commit = (p: Project, n: number): Project => commitChanges(p, pendingChanges(p).map(changeId), { message: `Commit ${n}`, author: 'Test Engineer', date: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString() });

function project(): Project {
  const all = manyDevices(DEVICES, BUSES, SIGNALS);
  // A commit compares the whole design. So most are made on the ten signals they are about, and only the last on all:
  // as many as the check of the history looks at with their checksums.
  const LAST = 30;
  const based = (p: Project): Project => ({ ...p, committed: designOf(stored(p)) as Project['committed'] });
  const go = (p: Project, from: number, to: number) => { let q = p; for (let n = from; n <= to; n++) q = commit(describe(q, n % 10, `Edit ${n}`), n); return q; };
  const few = go(based({ ...all, signals: all.signals.slice(0, 10), messages: [], realizations: [], roles: {}, mappings: [] }), 1, COMMITS - LAST);
  const whole = go(based({ ...all, signals: [...few.signals, ...all.signals.slice(10)], history: few.history }), COMMITS - LAST + 1, COMMITS);
  if (whole.history.length !== COMMITS || pendingChanges(whole).length || historyProblems(whole).length) throw new Error('The project was not made as intended.');
  return whole;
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

async function main(): Promise<void> {
  const p = project();
  const inFiles = stored(p);
  const dir = mkdtempSync(join(tmpdir(), 'icd-benchmark-'));
  const server = await (hasReal ? real() : embedded());
  const database = hasReal ? 'PostgreSQL' : 'Embedded PostgreSQL';
  try {
    const c = await server.connect();
    await setUpTables(c);
    c.close();
    const folder = () => checked(jsonRepository(join(dir, 'icd'), { lockWaitMs: 60_000 }));
    const db = () => checked(postgresRepository('Large', { user: 'me', connect: () => server.connect() }));
    await storage('Folder', folder, inFiles);
    await together('Folder', folder);
    await opening(join(dir, 'icd'), join(dir, 'pictures'), (await folder().load())!.project);
    await storage(database, db, inFiles);
    if (hasReal) await together(database, db);
    const files = Object.values(readFolder(join(dir, 'icd'))).map((t) => Buffer.byteLength(t));

    const before = heap();
    const { project: opened } = (await folder().load())!;
    const v = named(opened);
    const held = heap() - before;
    // A new object each time, as after an edit, so that nothing is answered from memory.
    await measure('Checks of the whole project', 20, (i) => runChecks(describe(v, i, 'x')));
    await measure('What is not committed', 20, (i) => { if (pendingChanges(describe(v, i + 200, 'x')).length < 1) throw new Error('Missed an edit.'); });
    await measure('Commit', 20, (i) => commit(describe(v, i + 200, 'x'), 5000));
    await measure('The history explains the design', 20, (i) => { if (historyProblems(describe(v, i, 'x')).length) throw new Error('It does not.'); });
    await measure('The design as of the first commit', 20, (i) => { if (!designAt(describe(v, i, 'x'), v.history.at(-1)!.rev)) throw new Error('Not found.'); });
    await measure('Draft of all requirements', 20, (i) => projectRequirements(describe(v, i, 'x')));
    await measure('C header of one LRU', 20, (i) => { if (!generateHeader(describe(v, i, 'x'), v.devices[i].id, 'c', 'values').context) throw new Error('No header.'); });

    console.log(`\n${process.platform} ${release()}, ${cpus()[0].model.trim()}, ${cpus().length} threads, ${Math.round(totalmem() / 2 ** 30)} GB, Node ${process.version}`);
    console.log(`${SIGNALS} signals in ${v.messages.length} messages, ${v.devices.length} LRUs, ${v.buses.length} buses, ${v.history.length} commits; ${mb(files.reduce((a, b) => a + b, 0))} in ${files.length} files\n`);
    console.log('| | Median | 95 % within |\n|---|---|---|');
    for (const r of results) console.log(`| ${r.what} | ${ms(r.p50)} | ${ms(r.p95)} |`);
    console.log(`\nMemory: the open project takes ${mb(held)}; the most this program used at any moment was ${mb(process.resourceUsage().maxRSS * 1024)}.`);

    if (process.argv.includes('--check')) {
      const limits = JSON.parse(readFileSync(resolve('scripts/benchmark.limits.json'), 'utf8')) as Record<string, number>;
      const unknown = results.filter((r) => limits[r.what] === undefined);
      const slow = results.filter((r) => r.p95 > limits[r.what]);
      for (const r of unknown) console.error(`No limit is given for "${r.what}".`);
      for (const r of slow) console.error(`Too slow: ${r.what} took ${ms(r.p95)}, over the limit of ${limits[r.what]} ms.`);
      if (unknown.length || slow.length) process.exitCode = 1;
      else console.log('\nAll within the limits.');
    }
  } finally {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}
void main().catch((e) => { console.error(e); process.exitCode = 1; });
