import { setImmediate as soon } from 'node:timers';
import { act, cleanup, render } from '@testing-library/react';
import { changeId } from '../src/core/diff';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { conflictId } from '../src/core/diff';
import type { Project } from '../src/core/model/types';
import type { Found, Unsaved } from '../src/extension/keptEdits';
import { Places } from '../src/extension/places';
import { sameContent } from '../src/extension/leftEdits';
import type { UnsavedEdits } from '../src/extension/unsavedEdits';
import { SessionHost } from '../src/extension/session';
import { sameLocation, type Location } from '../src/storage/location';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { ConflictError, EMPTY, UnreachableError, type ProjectRepository, type Stored } from '../src/storage/repository';
import { HandOver } from '../src/webview/model/handOver';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { releasable } from './releaseFixture';

/**
 * A page, its host, two people's storage and the kept edits, where whatever is waited for is let go by dice: messages both ways,
 * reading, writing, answers to questions. `played(seed)` plays one course and gives what did not hold. Issue #389.
 *
 * Each edit writes a word of its own into the description of one of four signals. A word lives until the person writes over it,
 * takes it back, gives it up in an answer, or somebody else changes it where it is stored. One that lives has to be somewhere.
 *
 * In most courses some of what either side sends is damaged on its way, or a draft comes once more later (issue #388). Whatever
 * the host makes of a message has to be what the page had, or it asks for the whole. A page that cannot use a set of the host
 * asks for the whole too. In some courses a set of `project` is also lost, comes twice, or comes behind later messages. VS Code
 * does none of that while the page is there. Such a page may be behind until somebody stores something, and then it is not.
 */

const SLOTS = 4;
const described = (i: number, text: string) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
const START = Array.from({ length: SLOTS }, (_, i) => described(i, '')).reduce((p, f) => f(p), releasable());
const wordsOf = (p: Project | undefined) => (p?.signals ?? []).slice(0, SLOTS).map((s) => s.description ?? '');
const NOWHERE = 'none';
const pathOf = (at: Location | undefined) => (at?.kind === 'folder' ? at.path : NOWHERE);
const at = (path: string): Location | undefined => (path === NOWHERE ? undefined : { kind: 'folder', path });

/** Numbers that are the same each time for the same seed. */
export function dice(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** The page has one link for as long as this file is loaded, so it leads to the course that is played. */
let link: ((m: ToHost) => void) | undefined;
(globalThis as Record<string, unknown>).acquireVsCodeApi = () => ({ postMessage: (m: ToHost) => link?.(m) });

/** What the page hands over at the moment, whole. */
let handing: Project | undefined;
const { send } = HandOver.prototype;
HandOver.prototype.send = function (this: HandOver, message, project, saved) {
  handing = project;
  try { send.call(this, message, project, saved); } finally { handing = undefined; }
};

/** The text of a change set with a fault in it. */
export function damaged(text: string, next: () => number): string {
  const set = JSON.parse(text) as { v: number; base: string; whole: number; records: { at: string[]; was?: number; v?: unknown }[] };
  const what = Math.floor(next() * 6);
  const [first] = set.records;
  if (what === 0) set.v = 2;
  else if (what === 1) set.base = 'v0' === set.base ? 'v1' : 'v0';
  else if (what === 2 || !first) set.whole += 1;
  else if (what === 3) { if (first.was === undefined) first.v = 'damaged'; else first.was += 1; }
  else if (what === 4) set.records.shift();
  else return text.slice(0, -5);
  return JSON.stringify(set);
}

interface Kept { of: string; edits: Unsaved; late?: string }
interface Gate { what: string; run: number; go: (how: 'done' | 'failed' | 'lost') => void }
interface Asked { message: string; choices: string[]; run: number; answer: (choice: string | undefined) => void }
/** `states`: all it ever held. As in a folder, a revision tells what is there, so it comes back with an earlier state. */
interface Place { project?: Project; states: string[]; number: number; watchers: Set<{ look: () => void }>; readOnly: boolean }

export interface Course { problems: string[]; log: string[]; steps: number; /** How the edits went to the host, and how often it asked for the whole. */ sets: number; wholes: number; wanted: number; /** Sets of the host, and how often the page asked for the whole in the place of one. */ told: number; unfit: number }

export async function played(seed: number, length = 40): Promise<Course> {
  const next = dice(seed);
  /** Of its own, so that the rest of a course is as it was without faults, up to the first one. */
  const fault = dice(seed ^ 0x5f3759df);
  const faulty = fault() < 0.7;
  /** The same for the sets of the host. */
  const otherFault = dice(seed ^ 0x2545f491);
  const roughly = dice(seed ^ 0x1b873593);
  const rough = roughly() < 0.3;
  const chance = (p: number) => next() < p;
  const one = <T,>(xs: T[]): T => xs[Math.floor(next() * xs.length)];
  const log: string[] = [];
  const problems = new Set<string>();
  const wrong = (what: string) => { if (!problems.has(what)) log.push(`!! ${what}`); problems.add(what); };

  const places: Record<string, Place> = Object.fromEntries(['/a', '/b', '/c'].map((k) => [k, { project: k === '/c' ? undefined : START, states: k === '/c' ? [] : [JSON.stringify(START)], number: 0, watchers: new Set(), readOnly: false }]));
  /** Words of the person here that have to be somewhere, and where they were written. */
  const living = new Map<string, string>();
  const [seen, written, commits] = [new Set<string>(), new Set<string>(), new Map<string, string>()];
  /** Words that somebody else wrote over. One comes back to the screen with Undo until that has been heard. */
  const gone = new Set<string>();
  const committed = new Set<string>();
  let [count, run, opening, calm, lost, back] = [0, 0, 0, false, false, false];
  let gates: Gate[] = [];
  let questions: Asked[] = [];
  let sets: Kept[] = [];
  let toPage: ToWebview[] = [];
  let toHost: ToHost[] = [];
  /** Messages to the page that had their fault already. */
  const late = new WeakSet<ToWebview>();
  /** What the page had when it sent a message, and what it had for those that the host could not use and has not had again. */
  const meantBy = new WeakMap<ToHost, Project>();
  let unused: { session: number; version: number; meant: Project }[] = [];
  const sent = { sets: 0, wholes: 0, wanted: 0, told: 0, unfit: 0 };
  let now: ReturnType<typeof useProject> | undefined;
  let page: { unmount: () => void } | undefined;
  let home: Location | undefined = at(chance(0.1) ? NOWHERE : '/a');
  let giving = false;
  const failures: unknown[] = [];
  /** The host has asked for the whole of the message that it was just given. */
  let asking = false;
  const pictures = chance(0.3) ? new Map<string, Stored>() : undefined;

  const tick = async () => { for (let i = 0; i < 3; i++) await new Promise((done) => soon(done)); };
  const gate = (what: string) => (!calm && chance(0.7) ? new Promise<'done' | 'failed' | 'lost'>((go) => { gates.push({ what, run, go }); }) : Promise.resolve('done' as const));
  const kill = (words: Iterable<string>) => { for (const w of words) living.delete(w); };

  /** What the storage of `k` holds changes. `by` this person, or somebody else. */
  const put = (k: string, project: Project, mine: boolean) => {
    const place = places[k];
    const [was, is] = [wordsOf(place.project), wordsOf(project)];
    was.forEach((w, i) => { if (w && w !== is[i] && w.startsWith('other') && mine && !seen.has(w)) wrong(`a save went over what somebody else stored and nobody here has seen: ${w}`); });
    if (!mine) was.forEach((w, i) => { if (w !== is[i]) { gone.add(w); living.delete(w); } });
    for (const w of is) {
      if (w && !w.includes(`${k}-`) && !w.includes(`${NOWHERE}-`)) wrong(`a word of another project was stored in ${k}: ${w}`);
      written.add(w);
    }
    project.history.forEach((h) => committed.add(h.message));
    const state = JSON.stringify(project);
    if (!place.states.includes(state)) place.states.push(state);
    place.project = structuredClone(project);
    place.number = place.states.indexOf(state);
  };
  const repository = (l: Location, mine: number): ProjectRepository => {
    const place = places[pathOf(l)];
    const now = (): Stored | undefined => place.project && { project: structuredClone(place.project), revision: `v${place.number}` };
    const self = { known: '', look: () => {} };
    return {
      load: async () => {
        if ((await gate(`reading ${pathOf(l)}`)) !== 'done') throw new Error('it could not be read');
        const s = now();
        self.known = s?.revision ?? EMPTY;
        return s;
      },
      save: async (project, base) => {
        const how = await gate(`storing in ${pathOf(l)}`);
        if (mine !== run && !chance(0.3)) return new Promise(() => {});
        if (how === 'failed') throw new Error('disk full');
        const s = now();
        if ((s?.revision ?? EMPTY) !== base) throw new ConflictError(s);
        put(pathOf(l), project, true);
        const revision = self.known = `v${place.number}`;
        log.push(`   stored in ${pathOf(l)} as ${revision}: ${wordsOf(project).join(' ')}`);
        if (how === 'lost') { lost = true; throw new UnreachableError('It is not known whether it was stored.'); }
        await gate(`answering from ${pathOf(l)}`);
        return revision;
      },
      others: async () => [],
      access: async () => (place.readOnly ? { edit: false, why: 'Only to read.' } : { edit: true }),
      watch: (onChange, _onError, onFine, onAccess) => {
        self.look = () => {
          onAccess?.(place.readOnly ? { edit: false, why: 'Only to read.' } : { edit: true });
          const s = now();
          if (!s || s.revision === self.known) return onFine?.(true);
          self.known = s.revision;
          onChange(s);
        };
        if (mine === run) place.watchers.add(self);
        return { dispose: () => void place.watchers.delete(self) };
      },
    } as ProjectRepository;
  };

  const make = () => {
    const mine = run;
    const alive = () => mine === run;
    let own: Kept | undefined;
    const without = (k: Kept | undefined) => { sets = sets.filter((x) => x !== k); };
    const copy = (u: Unsaved): Kept => ({ of: pathOf(u.at), edits: { ...u, stored: u.stored && structuredClone(u.stored), project: structuredClone(u.project) } });
    const keeper = {
      hold: (current: () => Unsaved | undefined) => {
        if (!alive()) return;
        const u = current();
        without(own);
        own = u && copy(u);
        if (own) sets.push(own);
      },
      any: async (l: Location | undefined) => sets.some((x) => x.of === pathOf(l) && x !== own),
      find: async (l: Location | undefined): Promise<Found[]> => sets.filter((x) => x.of === pathOf(l) && x !== own).map((x) => ({ file: String(sets.indexOf(x)), time: new Date(0), edits: x.edits })),
      adopt: async (f: Found, still = () => true) => {
        await Promise.resolve();
        const found = sets.find((x) => x.edits === f.edits);
        if (!still() || !found) return false;
        without(own);
        own = found;
        return true;
      },
      drop: async (f: Found) => { if (giving) kill(wordsOf(f.edits!.project)); without(sets.find((x) => x.edits === f.edits)); },
      leave: async (u: Unsaved, before?: Promise<string>) => {
        const [file, last] = [`late ${++count}`, await before];
        if (!alive()) return file;
        sets = sets.filter((x) => !last || x.late !== last);
        sets.push({ ...copy(u), late: file });
        return file;
      },
    };
    const host = new SessionHost((l) => repository(l, mine), {
      post: (m) => { if (m.type === 'wanted' && alive()) { sent.wanted += 1; asking = true; } if (m.type === 'project' && alive()) opening = m.session; if (alive() && page) toPage.push(structuredClone(m)); },
      ask: (message, _detail, ...choices) => new Promise((answer) => { if (alive()) { log.push(`   asked: ${message} [${choices.join(', ')}]`); questions.push({ message, choices, run: mine, answer }); } }),
      error: (m) => {
        if (!alive()) return;
        log.push(`   said: ${m}`);
        if (/did not arrive whole/.test(m)) { kill(unused.flatMap((x) => wordsOf(x.meant))); unused = []; }
        if (/changes were not saved/.test(m) && !lost && own && wordsOf(own.edits.project).join() === wordsOf(places[own.of]?.project).join()) wrong('it was said that the changes were not saved, and they are');
      },
      show: () => {}, reopen: () => { if (alive()) open(); },
    }, { known: 'me', need: async () => 'me' }, undefined, keeper, undefined, pictures && {
      find: async (l) => structuredClone(pictures.get(pathOf(l))),
      keep: (l, s) => { if (l) pictures.set(pathOf(l), structuredClone({ project: s.project, revision: s.revision })); },
    });
    const moves = new Places(host, { named: () => home, write: async (l) => { home = l; } }, () => !!page, () => {});
    return { host, moves, keeping: () => own };
  };
  let made = make();
  const held = () => (made.host as unknown as { edits: UnsavedEdits }).edits;

  function open() {
    if (page) return;
    now = undefined;
    const Spy = () => { now = useProject(); return null; };
    link = (m) => {
      const copy = structuredClone(m);
      if (handing) { meantBy.set(copy, handing); sent[(m as { set?: string }).set === undefined ? 'wholes' : 'sets'] += 1; }
      if (m.type === 'wanted' && m.version === undefined) sent.unfit += 1;
      toHost.push(copy);
    };
    act(() => { page = render(<ProjectProvider><Spy /></ProjectProvider>); });
  }
  const shut = () => { act(() => page?.unmount()); [page, now, toPage] = [undefined, undefined, []]; };
  const started = (work: Promise<unknown>) => void work.catch((e: unknown) => failures.push(e));
  const hand = () => {
    const m = toHost.shift()!;
    if (m.type === 'ready') return started(made.host.start(home, m.sets));
    const meant = meantBy.get(m);
    asking = false;
    let broken = false;
    if (faulty && !calm && m.type === 'draft' && meant && fault() < 0.05) { log.push('   it comes once more later'); const again = { ...m }; meantBy.set(again, meant); toHost.push(again); }
    if (faulty && !calm && 'set' in m && m.set !== undefined && fault() < 0.2) { m.set = damaged(m.set, fault); broken = true; log.push('   damaged on its way'); }
    started(made.host.receive(m));
    if (!meant || !(m.type === 'draft' || m.type === 'save')) return;
    // A commit is held nowhere: its edits were told before it.
    const commits = m.type === 'save' && !!m.act;
    if (asking) log.push('   the host asks for the whole');
    // Of a project that was left nothing is asked: the page sends the whole by itself.
    if (asking || broken) { if (!commits) unused.push({ session: m.session, version: m.version, meant }); return; }
    const had = () => { unused = unused.filter((x) => x.session !== m.session || x.version > m.version); };
    if (m.project && !commits) had();
    const { draft } = held().now;
    if (commits || draft?.session.id !== m.session || draft.version !== m.version) return;
    had();
    if (draft.base === m.base && !sameContent(draft.project, meant)) wrong('the host made something else of the edits than the page has');
  };
  const give = () => {
    const m = toPage.shift()!;
    if (rough && !calm && m.type === 'project' && m.set !== undefined && !late.has(m)) {
      const how = roughly();
      if (how < 0.15) { log.push('   lost on its way to the page'); return; }
      if (how < 0.3) { log.push('   it comes once more to the page'); toPage.unshift(structuredClone(m)); late.add(toPage[0]); }
      else if (how < 0.45 && toPage.length) { log.push('   it comes later to the page'); late.add(m); toPage.splice(1 + Math.floor(roughly() * toPage.length), 0, m); return; }
    }
    if ((m.type === 'project' || m.type === 'conflict') && m.set !== undefined) {
      sent.told += 1;
      if (faulty && !calm && otherFault() < 0.2) { m.set = damaged(m.set, otherFault); log.push('   damaged on its way to the page'); }
    }
    act(() => void window.dispatchEvent(new MessageEvent('message', { data: m })));
  };

  /** The host remembers five openings that were left. No message, either way, is on its way for longer than that. */
  const hasten = async () => {
    while (page && toPage.some((x) => 'session' in x && x.session < opening - 1)) { give(); await tick(); }
    while (toHost.some((x) => 'session' in x && x.session < opening - 1)) { hand(); await tick(); }
  };

  /** Where the page shows what is stored. */
  const here = () => now!.source.folder ?? NOWHERE;
  const look = () => {
    if (!now) return;
    for (const w of [...wordsOf(now.project), ...wordsOf(now.saved)]) seen.add(w);
    if (now.blocked) for (const w of wordsOf(places[here()]?.project)) seen.add(w);
    if (!now.dirty) for (const w of wordsOf(now.project)) if (living.has(w) && !written.has(w)) wrong(`called saved, and it is not: ${w}`);
  };
  /** Does something the person means to do: words that go from the screen with it are given up, and those that come back live. */
  const meant = (what: () => void, also: string[] = []) => {
    const was = wordsOf(now!.project);
    act(what);
    const is = wordsOf(now!.project);
    kill([...was, ...also].filter((w) => !is.includes(w)));
    for (const w of is) if (w && !was.includes(w) && !gone.has(w) && !w.startsWith('other')) living.set(w, here());
  };

  const edit = () => {
    const [i, word] = [Math.floor(next() * SLOTS), `me${here()}-${++count}`];
    log.push(`edit ${i} ${word}`);
    meant(() => void now!.update((p) => described(i, word)(p.signals.length ? p : START)));
  };
  const commit = () => {
    const [seenNow, message] = [now!.project, `commit ${++count}`];
    act(() => now!.settle({ act: 'commit', seen: seenNow, change: (p) => commitChanges(p, pendingChanges(p).map(changeId), { message, author: 'me', date: '2026-01-01T00:00:00Z' }), done: (how) => commits.set(message, how.ok ? 'done' : how.why) }));
  };
  const answer = () => {
    const [q] = questions.splice(Math.floor(next() * questions.length), 1);
    const choice = calm ? undefined : chance(0.2) ? undefined : one(q.choices);
    log.push(`answer ${choice ?? 'nothing'} to: ${q.message}`);
    giving = false;
    if (choice?.startsWith('Discard')) {
      if (/^Edits from/.test(q.message)) giving = true;
      else kill([...wordsOf(now?.project), ...wordsOf(made.keeping()?.edits.project)]);
    }
    q.answer(choice);
  };
  const crash = () => {
    log.push('crash');
    // What the page has not told anybody goes with it.
    kill([...toHost.flatMap((m) => meantBy.get(m) ?? []), ...unused.map((x) => x.meant)].flatMap(wordsOf).filter((w) => !sets.some((x) => wordsOf(x.edits.project).includes(w))));
    run += 1;
    lost = true;
    for (const p of Object.values(places)) p.watchers.clear();
    const storing = gates.filter((g) => g.what.startsWith('storing'));
    [gates, questions, toHost, unused] = [[], [], [], []];
    shut();
    for (const g of storing) g.go('done');
    made = make();
  };

  const moves: [number, () => boolean, () => void][] = [
    [6, () => toPage.length > 0 && !!page, () => { log.push(`to the page: ${toPage[0].type}`); give(); }],
    [6, () => toHost.length > 0, () => { log.push(`to the host: ${toHost[0].type}`); hand(); }],
    [5, () => gates.length > 0, () => { const [g] = gates.splice(Math.floor(next() * gates.length), 1); const how = chance(0.85) ? 'done' : g.what.startsWith('storing') && chance(0.5) ? 'lost' : 'failed'; log.push(`${g.what}: ${how}`); g.go(how); }],
    [3, () => questions.length > 0, answer],
    [6, () => !!now, edit],
    [1, () => !!now && now.edits > 0, () => { log.push('undo'); meant(() => now!.undo()); }],
    [3, () => !!now && now.dirty, () => { log.push('save'); act(() => now!.save()); }],
    [1, () => !!now, () => { log.push('commit'); commit(); }],
    [0.3, () => !!now && now.dirty, () => { log.push('discard'); meant(() => now!.discard()); }],
    [2, () => !!now?.blocked, () => { const c = one(['local', 'disk'] as const); log.push(`resolve ${c}`); meant(() => now!.resolve(Object.fromEntries(now!.conflicts.map((x) => [conflictId(x), c]))), wordsOf(places[here()]?.project)); }],
    [1, () => true, () => { const k = one(['/a', '/b']); const w = `other${k}-${++count}`; const i = Math.floor(next() * SLOTS); log.push(`somebody else stores ${w} at ${i}`); put(k, described(i, w)(places[k].project!), false); }],
    [0.4, () => true, () => { const k = one(['/a', '/b']); log.push(`somebody else goes back to an earlier state of ${k}`); back = true; put(k, JSON.parse(one(places[k].states)) as Project, false); }],
    [1.5, () => true, () => { log.push('the watch looks'); for (const p of Object.values(places)) for (const w of [...p.watchers]) w.look(); }],
    [1.2, () => true, () => { const to = one(['/a', '/b', '/b', '/c']); log.push(`choose ${to}`); started(made.moves.moveTo(at(to)!).then((ok) => { if (ok) open(); })); }],
    [0.5, () => !!page, () => { while (toHost.length) hand(); log.push('close'); shut(); started(made.host.closed()); }],
    [3, () => !page, () => { log.push('open'); open(); }],
    [0.2, () => true, crash],
    [0.2, () => !!page, () => { while (toHost.length) hand(); log.push('the page starts again'); shut(); open(); }],
    [0.3, () => true, () => { const k = one(['/a', '/b']); places[k].readOnly = !places[k].readOnly; log.push(`${k} ${places[k].readOnly ? 'is only to read' : 'can be edited'}`); }],
    [0.3, () => !!page, () => { log.push('refresh'); started(made.host.refresh()); }],
  ];

  /** Everything that is on its way arrives, and each question is dismissed. */
  const settle = async () => {
    calm = true;
    for (let i = 0; i < 400; i++) {
      await new Promise((done) => setTimeout(done));
      await tick();
      await hasten();
      look();
      if (gates.length) gates.shift()!.go('done');
      else if (toHost.length) hand();
      else if (toPage.length && page) give();
      else if (questions.length) answer();
      else return;
    }
    wrong('it does not come to an end');
  };

  open();
  await tick();
  for (let i = 0; i < length; i++) {
    const can = moves.filter(([, able]) => able());
    let r = next() * can.reduce((n, [w]) => n + w, 0);
    (can.find(([w]) => (r -= w) < 0) ?? can[can.length - 1])[2]();
    await tick();
    if (pictures) await new Promise((done) => setTimeout(done));
    await hasten();
    look();
  }
  log.push('-- the end');
  await settle();
  for (const p of Object.values(places)) { p.readOnly = false; for (const w of [...p.watchers]) w.look(); }
  await settle();

  const last = rough && now && here() !== NOWHERE && places[here()].project ? here() : undefined;
  if (last) {
    log.push('somebody else stores something once more');
    put(last, described(0, `other${last}-${++count}`)(places[last].project!), false);
    for (const w of [...places[last].watchers]) w.look();
    await settle();
  }

  const shown = wordsOf(now?.project);
  for (const [w, k] of living) {
    const inPlace = Object.entries(places).some(([path, p]) => (path === k || k === NOWHERE) && wordsOf(p.project).includes(w));
    if (!inPlace && !shown.includes(w) && !sets.some((x) => wordsOf(x.edits.project).includes(w))) wrong(`lost: ${w}`);
  }
  if (now) {
    const stored = wordsOf(places[here()]?.project).join();
    // Changed and put back by others during one save, it can be shown as it was in between until the next change.
    if (!now.dirty && (last || !back) && here() !== NOWHERE && shown.join() !== stored) wrong(`shown as saved: ${shown.join()}, stored: ${stored}`);
    if (now.dirty && !made.host.unsaved && shown.join() === stored) wrong('shown as unsaved, and it is stored');
    const kept = shown.every((w) => !living.has(w) || stored.includes(w) || sets.some((x) => wordsOf(x.edits.project).includes(w)));
    if (now.dirty ? !made.host.unsaved && !kept : made.host.unsaved) wrong(now.dirty ? 'the host does not know of the edits on the page' : 'the host holds edits that the page has not');
    const { draft } = held().now;
    if (now.dirty && draft && !sameContent(draft.project, now.project)) wrong('the host holds other edits than the page');
    if (!sameLocation(made.host.location, at(here()))) wrong('the page and the host show another project');
  }
  for (const [message, how] of commits) {
    if (how === 'done' && !committed.has(message)) wrong(`said to be committed, and it is not: ${message}`);
    if (how !== 'done' && !/not known|before the answer came/.test(how) && committed.has(message)) wrong(`said not to be committed, and it is: ${message}`);
  }
  for (const e of failures) wrong(`an error nobody takes: ${(e as Error).stack?.split('\n').slice(0, 3).join(' ')}`);
  shut();
  toHost = [];
  started(made.host.closed());
  await settle();
  if (page) { shut(); questions = []; started(made.host.closed()); await tick(); }
  if (Object.values(places).some((p) => p.watchers.size)) wrong('somebody still watches after closing');
  run += 1;
  link = undefined;
  cleanup();
  return { problems: [...problems], log, steps: length, ...sent };
}
