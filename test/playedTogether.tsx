import { setImmediate as soon } from 'node:timers';
import { act, cleanup, render } from '@testing-library/react';
import { vi } from 'vitest';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId, conflictId } from '../src/core/diff';
import type { Project } from '../src/core/model/types';
import { rename } from '../src/core/rename';
import { settled as withIds } from '../src/core/stored/names';
import { kept } from '../src/core/stored/records';
import { sameContent } from '../src/extension/leftEdits';
import { SessionHost } from '../src/extension/session';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { ConflictError, UnreachableError, type ProjectRepository, type Stored } from '../src/storage/repository';
import { damaged, dice } from './playedWorkbench';
import { releasable } from './releaseFixture';

/**
 * Two people at one place, each with a page and a host of their own, where whatever is waited for is let go by dice. Issue
 * #388. `playedTogether(seed)` plays one course and gives what did not hold.
 *
 * Each edit writes a word of its own: into one of two fields of a signal, into the name of a new signal, or into the name of
 * an LRU. A stored word goes only when somebody who has had it on screen writes over it, or removes what it is in. In the
 * end both save until nothing is left. Then both pages, both hosts and the storage hold the same project, with every word.
 */

const SLOTS = 3;
const EXTRA = ['ICD-SIG-900001', 'ICD-SIG-900002'];
const PEOPLE = ['Ann', 'Ben'] as const;
type Who = (typeof PEOPLE)[number];
const START = withIds(releasable());
const WORD = /\b(?:Ann|Ben)_\d+\b/g;
const WORDS_IN = /^\[(?:Ann|Ben)_\d+\]$/;
const wordsOf = (p: Project | undefined): Set<string> => new Set(p ? JSON.stringify([p.signals, p.devices]).match(WORD) ?? [] : []);
const field = (i: number, k: 'description' | 'owner', word: string) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, n) => (n === i ? { ...s, [k]: word } : s)) });

type Store = ReturnType<typeof import('../src/webview/model/store').useProject>;
interface Loaded { Provider: typeof import('../src/webview/model/store').ProjectProvider; useProject: () => Store; way: { toHost?: (m: ToHost) => void; toPage?: (m: ToWebview) => void } }

/** Each page has its own copy of the program, as two windows have. */
let loaded: Promise<Record<Who, Loaded>> | undefined;
async function load(): Promise<Loaded> {
  const way: Loaded['way'] = {};
  const link = { postMessage: (m: ToHost) => way.toHost?.(m) };
  vi.resetModules();
  vi.doMock('../src/webview/model/host', () => ({
    host: () => link,
    onHostMessage: (take: (m: ToWebview) => void) => { way.toPage = take; return () => { way.toPage = undefined; }; },
  }));
  const { ProjectProvider: Provider, useProject } = await import('../src/webview/model/store');
  vi.doUnmock('../src/webview/model/host');
  return { Provider, useProject, way };
}

interface Gate { who: Who; run: number; what: string; go: (how: 'done' | 'failed' | 'lost') => void }
interface Person {
  who: Who; host: SessionHost; run: number; now?: Store; unmount?: () => void;
  toPage: ToWebview[]; toHost: ToHost[];
  /** Words that were on this screen. */
  seen: Set<string>;
  /** Counts edits. What the page had done when it last pressed Save, and whether that was a commit. */
  edits: number; pressed: number; act: boolean;
  /** Names for which they were held up, as two signals had them. */
  asked: Set<string>;
}

export interface Together { problems: string[]; log: string[]; onTop: number; asked: number; wanted: number; whole: number; /** Sets of `project` and `conflict`, and how often a page asked for the whole in the place of a `project`. */ told: number; unfit: number }

export async function playedTogether(seed: number, length = 45): Promise<Together> {
  const pages = await (loaded ??= (async () => ({ Ann: await load(), Ben: await load() }))());
  const next = dice(seed);
  const chance = (p: number) => next() < p;
  const one = <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)];
  const log: string[] = [];
  const problems = new Set<string>();
  const wrong = (what: string) => { if (!problems.has(what)) log.push(`!! ${what}`); problems.add(what); };
  const failures: unknown[] = [];
  /** Names that somebody was asked about, also in a program that has ended since. */
  const everAsked = new Set<string>();
  const started = (work: Promise<unknown>) => void work.catch((e: unknown) => failures.push(e));
  const count = { onTop: 0, asked: 0, wanted: 0, whole: 0, told: 0, unfit: 0 };
  /** Of its own, so that the faults of what the hosts send leave the rest of a course as it was. */
  const otherFault = dice(seed ^ 0x2545f491);
  /** Whether this storage has a `change` of its own, or whole saves have to do. */
  const own = chance(0.5);
  const faulty = chance(0.5);
  /** Many saves are stored without an answer, and many new signals get one ID. */
  const lossy = seed % 4 === 0;
  /** Others' work comes in before Save nearly always, and often both have a new thing with one name. */
  const early = seed % 4 === 1;
  let [calm, number] = [false, 0];
  let gates: Gate[] = [];

  // ---- The place. As in a folder, a revision tells what is there.
  const states = [JSON.stringify(START)];
  let held: Project = START;
  const revision = () => `v${states.indexOf(JSON.stringify(held))}`;
  const watchers = new Map<Who, { look: () => void }>();
  /** Words that are stored, or were written and are to be stored. */
  const living = new Set<string>();
  /** Every word that was ever stored, and who ever had one in a signal, or put it there. */
  const ever = new Set<string>();
  const wrote = new Map<string, Set<string>>();
  const authorsOf = (x: object) => (JSON.stringify(x).match(WORD) ?? []).map((w) => w.slice(0, 3));
  const stored = (): Stored => ({ project: structuredClone(held), revision: revision() });
  const put = (who: Who, project: Project) => {
    const [was, is] = [wordsOf(held), wordsOf(project)];
    for (const w of was) if (!is.has(w)) { if (!people[who].seen.has(w)) wrong(`${who} went over what was never on their screen: ${w}`); living.delete(w); }
    for (const w of is) { ever.add(w); if (!was.has(w)) living.add(w); }
    for (const x of project.signals) wrote.set(x.id, new Set([...wrote.get(x.id) ?? [], ...authorsOf(x), ...(held.signals.some((y) => y.id === x.id) ? [] : [who])]));
    const twins = (p: Project) => p.signals.filter((s) => s.name === '[Twin]').length;
    if (twins(project) > 1 && twins(held) < 2 && !people[who].asked.has('[Twin]')) wrong(`${who} stored two things with one name and was not asked`);
    held = structuredClone(project);
    const state = JSON.stringify(held);
    if (!states.includes(state)) states.push(state);
    log.push(`   stored by ${who} as ${revision()}: ${[...is].join(' ')}`);
  };
  const tick = async () => { for (let i = 0; i < 3; i++) await new Promise((done) => soon(done)); };

  const repository = (who: Who, run: number): ProjectRepository => {
    const gate = (what: string) => (!calm && chance(0.75) ? new Promise<'done' | 'failed' | 'lost'>((go) => { gates.push({ who, run, what, go }); }) : Promise.resolve('done' as const));
    const self = { known: '', look: () => {} };
    const alive = () => people[who].run === run;
    /** Writes in one moment, as with a lock. The program can end before that, or before it hears of it. */
    const write = async (make: (now: Stored) => Project): Promise<Stored> => {
      const how = await gate('storing');
      if (!alive() && chance(0.5)) return new Promise(() => {});
      if (how === 'failed') throw new Error('disk full');
      const project = make(stored());
      put(who, project);
      const made = { project, revision: revision() };
      // Not known to it either, so the watch brings it, as with a database.
      if (how === 'lost') throw new UnreachableError('It is not known whether it was stored.');
      self.known = made.revision;
      await gate('answering');
      return made;
    };
    return {
      load: async () => { if ((await gate('reading')) !== 'done') throw new Error('it could not be read'); const s = stored(); self.known = s.revision; return s; },
      save: async (project, base) => (await write((s) => { if (s.revision !== base) throw new ConflictError(s); return project; })).revision,
      ...(own ? {
        change: async (work, { base }) => {
          let over = false;
          const made = await write((s) => { over = s.revision !== base; return work(s, !over); });
          return { stored: made, over, made: false };
        },
      } as Pick<ProjectRepository, 'change'> : {}),
      watch: (onChange, _onError, onFine) => {
        self.look = () => { const s = stored(); if (s.revision === self.known) return onFine?.(true); self.known = s.revision; onChange(s); };
        if (alive()) watchers.set(who, self);
        return { dispose: () => { if (watchers.get(who) === self) watchers.delete(who); } };
      },
    };
  };

  const begin = (who: Who, run: number, seen = new Set<string>()): Person => {
    const alive = () => people[who] === self;
    const host = new SessionHost(() => repository(who, run), {
      post: (m) => { if (alive()) self.toPage.push(structuredClone(m)); },
      ask: async (message, _detail, ...choices) => { log.push(`   ${who} is asked: ${message}`); return calm || chance(0.7) ? choices[0] : undefined; },
      error: (m) => { if (alive()) log.push(`   ${who} is told: ${m}`); }, show: () => {}, reopen: () => {},
    }, { known: who, need: async () => who });
    const self: Person = { who, host, run, toPage: [], toHost: [], seen, edits: 0, pressed: -1, act: false, asked: new Set() };
    return self;
  };
  const people = {} as Record<Who, Person>;
  const open = (who: Who, run = 0) => {
    const x = people[who] = begin(who, run, people[who]?.seen);
    const { Provider, useProject, way } = pages[who];
    way.toHost = (m) => { if (people[who] === x) x.toHost.push(structuredClone(m)); };
    const Spy = () => { x.now = useProject(); return null; };
    act(() => { x.unmount = render(<Provider><Spy /></Provider>).unmount; });
  };
  const ready = (x: Person) => !!x.now?.project.signals.length;

  const hand = (x: Person) => {
    const m = x.toHost.shift()!;
    if (m.type === 'ready') return started(x.host.start({ kind: 'folder', path: 'shared' }, m.sets));
    if (m.type === 'wanted') { count.whole += 1; if (m.version === undefined) count.unfit += 1; log.push(`   ${x.who} asks for the whole`); }
    if (faulty && !calm && 'set' in m && m.set !== undefined && chance(0.1)) { m.set = damaged(m.set, next); log.push('   damaged on its way'); }
    started(x.host.receive(m));
  };
  const give = (x: Person) => {
    const m = x.toPage.shift()!;
    if (m.type === 'wanted') count.wanted += 1;
    if (m.type === 'saved' && m.onTop) { count.onTop += 1; if (faulty && m.onTop.set !== undefined && chance(0.2)) { m.onTop.set = damaged(m.onTop.set, next); log.push('   damaged on its way'); } }
    const versioned = m.type === 'project' || m.type === 'conflict';
    if (versioned && m.set !== undefined) {
      count.told += 1;
      if (faulty && otherFault() < 0.4) { m.set = damaged(m.set, otherFault); log.push('   damaged on its way to the page'); }
    }
    const before = x.toHost.length;
    act(() => pages[x.who].way.toPage?.(m));
    look(x);
    const refused = x.toHost.slice(before).some((y) => y.type === 'wanted');
    // With no edit and no save under way, what the page shows as stored is the version that the message named.
    if (versioned && !refused && x.now && !x.now.saving && !x.now.dirty && !x.now.blocked) {
      const named = states[Number(m.revision.slice(1))];
      if (named && !sameContent(x.now.saved, JSON.parse(named) as Project)) wrong(`${x.who} shows as ${m.revision} something else than was stored`);
    }
    // A save whose answer could not be used still waits.
    if (m.type !== 'conflict' || refused) return;
    count.asked += 1;
    // Nothing is refused without a reason: something to choose, or something that does not fit.
    if (!x.act && x.edits === x.pressed && !m.why && !x.now!.blocked && x.now!.dirty) wrong(`${x.who} has to save a second time, and nothing says why`);
  };
  const askedIn = (x: Person, text: string) => { for (const [, name] of text.matchAll(/Two signals are called (\[\w+\]) now/g)) { x.asked.add(name); everAsked.add(name); } };
  const look = (x: Person) => {
    if (!x.now) return;
    if (/^Nothing was (?:saved yet|committed)/.test(x.now.notice ?? '')) askedIn(x, x.now.notice!);
    for (const p of [x.now.project, x.now.saved, ...(x.now.blocked ? [held] : [])]) for (const w of wordsOf(p)) x.seen.add(w);
  };
  /** What a person does on purpose: words that go from the screen with it are given up. */
  const meant = (x: Person, what: () => void, also: Iterable<string> = []) => {
    const was = [...wordsOf(x.now!.project), ...also];
    act(what);
    const is = wordsOf(x.now!.project);
    for (const w of was) if (!is.has(w) && !wordsOf(held).has(w)) living.delete(w);
    for (const w of is) if (w.startsWith(x.who) && !was.includes(w) && !x.now!.blocked && !ever.has(w)) living.add(w);
    x.edits += 1;
    look(x);
  };
  const press = (x: Person) => { if (!x.now!.saving) { x.pressed = x.edits; x.act = false; } act(() => x.now!.save()); look(x); };
  const resolve = (x: Person) => {
    const c = one(['local', 'disk'] as const);
    log.push(`${x.who} resolves ${c}`);
    meant(x, () => x.now!.resolve(Object.fromEntries(x.now!.conflicts.map((k) => [conflictId(k), c]))));
  };

  const EDITS: [string, (x: Person, word: string) => (p: Project) => Project][] = [
    ['description', (_x, w) => field(Math.floor(next() * SLOTS), 'description', w)],
    ['description', (_x, w) => field(Math.floor(next() * SLOTS), 'description', w)],
    ['owner', (_x, w) => field(Math.floor(next() * SLOTS), 'owner', w)],
    ['new signal', (_x, w) => { const id = one(EXTRA); return (p) => (p.signals.some((s) => s.id === id) ? p : { ...p, signals: [...p.signals, { id, name: `[${w}]`, type: 'float' }] }); }],
    ['one name', (_x, w) => { const id = `ICD-SIG-91000${number % 10}`; return (p) => (p.signals.some((s) => s.name === '[Twin]' || s.id === id) ? p : { ...p, signals: [...p.signals, { id, name: '[Twin]', type: 'float', description: w }] }); }],
    ['removed signal', () => { const id = one(EXTRA); return (p) => (p.signals.some((s) => s.id === id) ? { ...p, signals: p.signals.filter((s) => s.id !== id) } : p); }],
    ['new name of an LRU', (_x, w) => { const at = Math.floor(next() * 2); return (p) => rename(p, 'devices', p.devices[at].id, w); }],
    ['title of an LRU', (_x, w) => { const at = Math.floor(next() * 2); return (p) => ({ ...p, devices: p.devices.map((d, i) => (i === at ? { ...d, title: w } : d)) }); }],
  ];
  const edit = (x: Person) => {
    const word = `${x.who}_${++number}`;
    const [what, make] = lossy && chance(0.4) ? EDITS.find(([x]) => x === 'new signal')! : early && chance(0.4) ? EDITS.find(([x]) => x === 'one name')! : one(EDITS);
    log.push(`${x.who} edits: ${what} ${word}`);
    const change = make(x, word);
    meant(x, () => void x.now!.update(change));
  };
  const commit = (x: Person) => {
    const { project } = x.now!;
    if (!x.now!.saving) { x.pressed = x.edits; x.act = true; }
    act(() => x.now!.settle({ act: 'commit', seen: project, change: (p) => commitChanges(p, pendingChanges(p).map(changeId), { message: `commit ${++number}`, author: x.who, date: '2026-01-01T00:00:00Z' }), done: (how) => { if (!how.ok) askedIn(x, how.why); } }));
  };
  /** The program ends, and is started again. What was not stored goes with it, as no edits are kept in this play. */
  const end = (x: Person) => {
    const mine = gates.filter((g) => g.who === x.who);
    gates = gates.filter((g) => g.who !== x.who);
    const there = wordsOf(held);
    for (const w of [...living]) if (w.startsWith(x.who) && !there.has(w)) living.delete(w);
    act(() => x.unmount?.());
    watchers.delete(x.who);
    open(x.who, x.run + 1);
    for (const g of mine) g.go('done');
  };

  const moves: [number, (x: Person) => boolean, (x: Person) => void][] = [
    [7, (x) => x.toPage.length > 0, (x) => { log.push(`to ${x.who}'s page: ${x.toPage[0].type}`); give(x); }],
    [7, (x) => x.toHost.length > 0, (x) => { log.push(`to ${x.who}'s host: ${x.toHost[0].type}`); hand(x); }],
    [6, (x) => gates.some((g) => g.who === x.who), (x) => { const g = gates.find((y) => y.who === x.who)!; gates = gates.filter((y) => y !== g); const how = chance(lossy ? 0.6 : 0.9) ? 'done' : g.what === 'storing' && chance(0.5) ? 'lost' : 'failed'; log.push(`${x.who} ${g.what}: ${how}`); g.go(how); }],
    [5, ready, edit],
    [4, (x) => ready(x) && x.now!.dirty, (x) => { log.push(`${x.who} saves`); press(x); }],
    [0.7, (x) => ready(x) && x.now!.edits > 0, (x) => { log.push(`${x.who} undoes`); meant(x, () => x.now!.undo()); }],
    [0.6, ready, (x) => { log.push(`${x.who} commits`); commit(x); }],
    [3, (x) => !!x.now?.blocked, resolve],
    [early ? 8 : 1.5, (x) => watchers.has(x.who), (x) => { log.push(`${x.who}'s watch looks`); watchers.get(x.who)!.look(); }],
    [0.2, () => true, (x) => { log.push(`${x.who}'s program ends`); end(x); }],
  ];

  const settle = async () => {
    calm = true;
    for (let i = 0; i < 400; i++) {
      await new Promise((done) => setTimeout(done));
      await tick();
      const x = PEOPLE.map((w) => people[w]).find((y) => y.toHost.length || y.toPage.length);
      if (gates.length) gates.shift()!.go('done');
      else if (x?.toHost.length) hand(x);
      else if (x) give(x);
      else return;
    }
    wrong('it does not come to an end');
  };

  for (const who of PEOPLE) open(who);
  await tick();
  for (let i = 0; i < length; i++) {
    const x = people[one(PEOPLE)];
    const can = moves.filter(([, able]) => able(x));
    if (!can.length) continue;
    let r = next() * can.reduce((n, [w]) => n + w, 0);
    (can.find(([w]) => (r -= w) < 0) ?? can[can.length - 1])[2](x);
    await tick();
    for (const w of PEOPLE) look(people[w]);
  }

  log.push('-- the end');
  await settle();
  for (const who of PEOPLE) if (!ready(people[who])) { log.push(`${who} opens again`); end(people[who]); await settle(); }
  for (let i = 0; i < 40 && PEOPLE.some((w) => people[w].now!.dirty); i++) {
    const x = people[PEOPLE[i % 2]];
    if (!x.now!.dirty) continue;
    if (x.now!.blocked) resolve(x);
    log.push(`${x.who} saves`);
    press(x);
    await settle();
  }
  for (const w of [...watchers.values()]) w.look();
  await settle();

  const there = wordsOf(held);
  for (const w of living) if (!there.has(w)) wrong(`lost: ${w}`);
  // The word of a new signal is its name. What was stored without its author hearing of it is not stored once more, unless they
  // were asked: others' work can have given it another ID here before that is known.
  const called = held.signals.map((s) => s.name).filter((n) => WORDS_IN.test(n));
  for (const n of called) if (called.indexOf(n) !== called.lastIndexOf(n) && !everAsked.has(n)) wrong(`stored twice: ${n}`);
  for (const who of PEOPLE) {
    const { now, host } = people[who];
    if (now!.dirty) wrong(`${who} cannot get everything saved: ${now!.notice ?? ''}`);
    else if (!sameContent(now!.project, held)) wrong(`${who}'s page shows something else than what is stored`);
    if (host.unsaved) wrong(`${who}'s host still holds edits`);
    if (host.shown && !sameContent(host.shown.project, held)) wrong(`${who}'s host knows something else than what is stored`);
  }
  // A mark is by somebody who wrote what is there, never by whoever only took it over.
  const design = kept(held);
  for (const s of design.signals) {
    const by = design.lastChanged?.[`signals/${s.id}`]?.by;
    // Undo during a save takes a word back that is stored by then, or brings a signal back. So it counts who ever did something there.
    const authors = wrote.get(s.id) ?? new Set();
    if (authorsOf(s).length && !authors.has(by ?? '')) wrong(`the change of ${s.id} by ${[...authors].join(' and ')} is marked as by ${by}`);
  }
  for (const e of failures) wrong(`an error nobody takes: ${(e as Error).stack?.split('\n').slice(0, 3).join(' ')}`);
  for (const who of PEOPLE) { act(() => people[who].unmount?.()); started(people[who].host.closed()); }
  await settle();
  cleanup();
  return { problems: [...problems], log, ...count };
}
