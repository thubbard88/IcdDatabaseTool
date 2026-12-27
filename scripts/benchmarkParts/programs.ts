import { fork, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checked, jsonRepository, postgresRepository } from '../../test/present';
import { KeptEdits } from '../../src/extension/keptEdits';
import { Pictures } from '../../src/extension/pictures';
import { SessionHost } from '../../src/extension/session';
import type { Project } from '../../src/core/model/types';
import { named } from '../../src/core/stored/names';
import { received, toSend } from '../../src/core/stored/records';
import { confirmed, edit, open as opened, startSave, type State } from '../../src/webview/model/workingCopy';
import type { ToHost, ToWebview } from '../../src/storage/messages';
import type { DatabaseLocation } from '../../src/storage/location';
import { connect } from '../../src/storage/postgresDriver';
import { describe } from './project';
import { writer, type Saved } from './writers';

/**
 * What runs as a program of its own: each writer, and the extension host. The benchmark starts itself again for them, and
 * says in BENCHMARK_AS what it is to be.
 */

export type Where = { folder: string } | { postgres: DatabaseLocation; password: string };
const repositoryAt = (at: Where) => checked('folder' in at ? jsonRepository(at.folder)
  : postgresRepository(at.postgres.project, { user: 'me', connect: () => connect(at.postgres, at.password, { encryption: 'auto' }) }));

type ToWriter = { open: Where; who: number; rounds: number } | { save: number };
type ToProgram = { start: string; own: string } | { page: string } | { settle: true } | { memory: true };

/** The most memory this program has used at any moment, in bytes. */
function mostMemory(): number {
  // On Linux the figure of the system starts with that of the program that started this one, so it is asked for another way.
  if (process.platform === 'linux') return Number(/VmHWM:\s*(\d+)/.exec(readFileSync('/proc/self/status', 'utf8'))![1]) * 1024;
  return process.resourceUsage().maxRSS * 1024;
}

const say = (m: unknown) => void process.send!(m);

function asWriter(): void {
  let save: ((i: number) => Promise<Saved>) | undefined;
  process.on('message', (m: ToWriter) => {
    void (async () => {
      if ('open' in m) { save = await writer(repositoryAt(m.open), m.who, m.rounds); say({ ready: true }); }
      else say({ saved: await save!(m.save) });
    })().catch((e) => { console.error(e); process.exit(1); });
  });
}

/** The host, with the edits and the picture it keeps beside the project, as the extension sets it up. The page is in the other program. */
function asHost(): void {
  let host: SessionHost;
  let kept: KeptEdits;
  let pictures: Pictures;
  const failed = (e: unknown) => { console.error(e); process.exit(1); };
  process.on('message', (m: ToProgram) => {
    void (async () => {
      if ('start' in m) {
        kept = new KeptEdits(join(m.own, 'unsaved'), { onError: failed });
        pictures = new Pictures(join(m.own, 'pictures'));
        host = new SessionHost((at) => repositoryAt({ folder: (at as { path: string }).path }), {
          // As the extension sends it.
          post: (out) => { if (out.type !== 'access') say({ text: JSON.stringify('project' in out && out.project ? { ...out, project: toSend(out.project as Project) } : out) }); },
          ask: async () => undefined, error: (e) => failed(new Error(e)), show: () => {}, reopen: () => {},
        }, { need: async () => 'Test Engineer', known: 'Test Engineer' }, undefined, kept, undefined, pictures);
        await host.start({ kind: 'folder', path: m.start });
      } else if ('page' in m) {
        const message = JSON.parse(m.page) as ToHost;
        await host.receive(message);
        // A save is answered by the host itself.
        if (message.type === 'draft') { await kept.flush(); say({ told: true }); }
      } else if ('settle' in m) {
        await kept.flush();
        await pictures.flush();
        say({ settled: true });
      } else say({ memory: mostMemory() });
    })().catch(failed);
  });
}

export function runProgram(): boolean {
  if (process.env.BENCHMARK_AS === 'writer') asWriter();
  else if (process.env.BENCHMARK_AS === 'host') asHost();
  else return false;
  return true;
}

function start(as: 'writer' | 'host'): { child: ChildProcess; next: <T>() => Promise<T>; tell: (m: ToWriter | ToProgram) => void } {
  const child = fork(__filename, [], { env: { ...process.env, BENCHMARK_AS: as }, serialization: 'advanced' });
  const heard: unknown[] = [];
  let waiting: { done: (m: unknown) => void; failed: (e: Error) => void } | undefined;
  let ended: Error | undefined;
  child.on('message', (m) => { if (waiting) { waiting.done(m); waiting = undefined; } else heard.push(m); });
  child.on('exit', (code) => { ended = new Error(`The program that was the ${as} ended with ${code}.`); waiting?.failed(ended); });
  const next = <T,>() => new Promise<T>((done, failed) => {
    if (heard.length) done(heard.shift() as T);
    else if (ended) failed(ended);
    else waiting = { done: done as (m: unknown) => void, failed };
  });
  return { child, next, tell: (m) => void child.send(m) };
}

/** `count` writers on one project. All save at the same moment, `rounds` times. */
export async function writersAtOnce(at: Where, count: number, rounds: number): Promise<Saved[]> {
  const programs = Array.from({ length: count }, () => start('writer'));
  try {
    await Promise.all(programs.map((p, who) => { p.tell({ open: at, who, rounds }); return p.next(); }));
    const all: Saved[] = [];
    for (let i = 0; i < rounds; i++) all.push(...await Promise.all(programs.map(async (p) => { p.tell({ save: i }); return (await p.next<{ saved: Saved }>()).saved; })));
    return all;
  } finally {
    for (const p of programs) p.child.kill();
  }
}

export interface PageTimes { told: number[]; saved: number[]; memory: number }

/**
 * A page and its host. Each run changes one word, tells the host of it, as the page does after every edit, and saves. The
 * page is here, with the working copy of the page; the messages go to the host as text, as between a webview and VS Code.
 * Not in it: what VS Code does itself, and drawing.
 */
export async function pageAndHost(folder: string, own: string, runs: number): Promise<PageTimes> {
  const host = start('host');
  const about = { kind: 'folder' };
  const fromHost = async () => JSON.parse((await host.next<{ text: string }>()).text) as ToWebview;
  const settle = async () => { host.tell({ settle: true }); await host.next(); };
  try {
    host.tell({ start: folder, own });
    const first = await fromHost();
    if (first.type !== 'project' || !first.project) throw new Error(`The project did not open: ${JSON.stringify(first).slice(0, 300)}`);
    let state: State = opened(named(received(first.project)), { session: first.session, base: first.revision }).state;
    // The history is held against the design behind the opening.
    await new Promise((done) => setTimeout(done, state.saved.history.length * 6));
    const times: PageTimes = { told: [], saved: [], memory: 0 };
    for (let i = 0; i < runs; i++) {
      const made = edit(state, (p) => describe(p, i, `Changed ${i}`), about);
      if ('refused' in made) throw new Error(made.refused);
      state = made.state;
      const { session, version, base } = state;
      let start = performance.now();
      host.tell({ page: JSON.stringify({ type: 'draft', session, version, base, project: toSend(state.working) } satisfies ToHost) });
      const told = await host.next<{ told?: true }>();
      times.told.push(performance.now() - start);
      if (!told.told) throw new Error(`The host did not take the edit: ${JSON.stringify(told).slice(0, 300)}`);
      await settle();

      start = performance.now();
      const saving = startSave(state, about);
      if (!saving?.saving) throw new Error('The page would not save.');
      host.tell({ page: JSON.stringify({ type: 'save', session, version, base, project: toSend(saving.working) } satisfies ToHost) });
      const answer = await fromHost();
      if (answer.type !== 'saved') throw new Error(`Not saved: ${JSON.stringify(answer).slice(0, 300)}`);
      state = confirmed(saving, { ...answer, stored: answer.stored && named(received(answer.stored)) }).state;
      times.saved.push(performance.now() - start);
      if (state.saved.signals[i].description !== `Changed ${i}` || state.working !== state.saved) throw new Error('The page does not hold what was saved.');
      await settle();
    }
    host.tell({ memory: true });
    times.memory = (await host.next<{ memory: number }>()).memory;
    return times;
  } finally {
    host.child.kill();
  }
}
