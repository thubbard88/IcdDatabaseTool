import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contentSum } from '../src/core/contentSum';
import type { Project } from '../src/core/model/types';
import { toSend } from '../src/core/stored/records';
import { SessionHost } from '../src/extension/session';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { played, type Played } from './playedStorage';
import { releasable } from './releaseFixture';

/* Issue #388: what others stored reaches the page as what differs from the version that it has, and never as a wrong state. docs/design/change-sets.md. */

const described = (text: string, i = 0) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
const texts = (p: Project | undefined) => p?.signals.slice(0, 2).map((s) => s.description);
const START = described('was', 1)(described('was')(releasable()));

type Store = ReturnType<typeof import('../src/webview/model/store').useProject>;
type Told = Extract<ToWebview, { type: 'project' | 'conflict' }>;
let place: Played;
let host: SessionHost;
let now: Store;
let running: Promise<unknown>[];
let told: ToWebview[];
let asked: ToHost[];
/** Keeps what the host says from reaching the page, until it is let go. */
let late: ToWebview[] | undefined;
let here: boolean;
let oldBuild: boolean;
/** Keeps what the page says from reaching the host, until it is handed over. */
let holding: ((m: ToHost) => boolean) | undefined;
/** What happens to a message on its way. */
let onTheWay: (m: ToWebview) => ToWebview;

const give = (m: ToWebview) => act(() => void window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) })));
const settled = async () => { await act(async () => { while (running.length) await running.shift(); }); };
const edit = (change: (p: Project) => Project) => act(() => void now.update(change));
const versions = () => told.filter((m): m is Told => m.type === 'project' || m.type === 'conflict');
const how = () => versions().map((m) => (m.set !== undefined ? 'set' : 'whole'));
const wanted = () => asked.filter((m) => m.type === 'wanted').length;
/** Somebody else stores this, and the watch finds it. */
const others = async (change: (p: Project) => Project) => { place.put(change(place.stored()!.project)); act(() => place.tell()); await settled(); };
/** As the extension sends it. */
const asSent = (m: ToWebview): ToWebview => ('project' in m && m.project ? { ...m, project: toSend(m.project as Project) } as ToWebview : m);
const otherBase = (m: ToWebview): ToWebview => (('set' in m && m.set !== undefined) ? { ...m, set: m.set.replace(/"base":"[^"]*"/, '"base":"another"') } : m);

async function mount() {
  vi.resetModules();
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  const Spy = () => { now = useProject(); return null; };
  now = undefined!;
  here = true;
  render(<ProjectProvider><Spy /></ProjectProvider>);
  await settled();
  await waitFor(() => expect(now).toBeTruthy());
}

beforeEach(() => {
  place = played(START);
  [running, told, asked, late, here, oldBuild] = [[], [], [], undefined, true, false];
  [onTheWay, holding] = [(m) => m, undefined];
  host = new SessionHost(() => place.open(), {
    post: (m) => { told.push(m); if (late) late.push(m); else if (here) give(onTheWay(asSent(m))); },
    ask: async () => undefined, error: () => {}, show: () => {}, reopen: () => {},
  }, { known: 'me', need: async () => 'me' });
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => {
    if (!here || holding?.(m)) return;
    asked.push(m);
    running.push(m.type === 'ready' ? host.start({ kind: 'folder', path: '/a' }, oldBuild ? undefined : m.sets) : host.receive(structuredClone(m)));
  } }));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { here = false; cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('what others stored, on a page that', () => {
  it('has the version it starts from: only what differs is sent, and unsaved edits stay', async () => {
    await mount();
    edit(described('mine', 1));
    await others(described('theirs'));
    await others(described('theirs again'));
    expect([how(), wanted(), texts(now.project), texts(now.saved), now.dirty]).toEqual([['whole', 'set', 'set'], 0, ['theirs again', 'mine'], ['theirs again', 'was'], true]);
    expect(versions()[1].project).toBeUndefined();
  });

  it('has that version no more: nothing of the set is used, and the whole is asked for', async () => {
    await mount();
    edit(described('mine', 1));
    late = [];
    place.put(described('lost on the way')(place.stored()!.project));
    act(() => place.tell());
    late = undefined;
    await others(described('theirs'));
    expect([how(), wanted(), texts(now.project), now.dirty]).toEqual([['whole', 'set', 'set', 'whole'], 1, ['theirs', 'mine'], true]);
    await others(described('next'));
    expect([how().at(-1), wanted(), texts(now.saved)]).toEqual(['set', 1, ['next', 'was']]);
  });

  it('asks for the whole, and saves before it comes: what was saved stays', async () => {
    await mount();
    await others(described('theirs'));
    // The page asks, and the host has not had that yet.
    const held: ToHost[] = [];
    const hand = (globalThis as unknown as { acquireVsCodeApi: () => { postMessage: (m: ToHost) => void } }).acquireVsCodeApi().postMessage;
    holding = (m) => { held.push(m); return true; };
    late = [];
    place.put(described('lost on the way')(place.stored()!.project));
    act(() => place.tell());
    late = undefined;
    await others(described('theirs again'));
    edit(described('mine', 1));
    act(() => now.save());
    holding = undefined;
    await act(async () => { for (const m of held) hand(m); });
    await settled();
    expect([wanted(), texts(now.saved), texts(now.project), now.dirty, texts(place.stored()!.project)]).toEqual([1, ['theirs again', 'mine'], ['theirs again', 'mine'], false, ['theirs again', 'mine']]);
  });

  it('is told of a version that starts from another one', async () => {
    await mount();
    edit(described('mine', 1));
    let was: unknown;
    onTheWay = (m) => { const out = otherBase(m); if (out !== m) was = [texts(now.project), texts(now.saved)]; return out; };
    await others(described('theirs'));
    expect([was, how(), wanted(), texts(now.project), now.dirty]).toEqual([[['was', 'mine'], ['was', 'was']], ['whole', 'set', 'whole'], 1, ['theirs', 'mine'], true]);
  });

  it('is given another order, and what this version does not know: it has the same as is stored', async () => {
    await mount();
    await others((p) => ({ ...p, signals: [...p.signals].reverse(), laterThing: { of: [1, 2] }, laterRecords: [{ id: 'x', n: 1 }, { id: 'y', n: 2 }] }) as Project);
    await others((p) => ({ ...p, laterRecords: [{ id: 'y', n: 3 }, { id: 'x', n: 1 }], signals: p.signals.map((s, i) => (i ? s : { ...s, laterField: ['z'] })) }) as Project);
    const [page, there] = [now.saved, place.stored()!.project].map((p) => toSend(p) as unknown as Record<string, unknown>);
    expect([how(), wanted()]).toEqual([['whole', 'set', 'set'], 0]);
    for (const k of ['signals', 'laterThing', 'laterRecords']) expect(page[k]).toEqual(there[k]);
    expect(contentSum({ ...page, lastChanged: undefined })).toBe(contentSum({ ...there, lastChanged: undefined }));
  });

  it('can only read: a set shows what is stored, and the rights stay, also after the whole was asked for', async () => {
    place.access = { edit: false, why: 'Only to read.' };
    await mount();
    await others(described('theirs'));
    expect([how(), texts(now.project), now.dirty, now.source.readOnly]).toEqual([['whole', 'set'], ['theirs', 'was'], false, 'Only to read.']);
    onTheWay = otherBase;
    await others(described('next'));
    expect([how().slice(2), texts(now.project), now.dirty, now.source.readOnly]).toEqual([['set', 'whole'], ['next', 'was'], false, 'Only to read.']);
  });

  it('is of an older build: it gets the whole project', async () => {
    oldBuild = true;
    await mount();
    await others(described('theirs'));
    expect([how(), texts(now.project)]).toEqual([['whole', 'whole'], ['theirs', 'was']]);
  });

  it('was closed and opened again while a set was on its way: the new one starts from nothing', async () => {
    await mount();
    late = [];
    place.put(described('theirs')(place.stored()!.project));
    act(() => place.tell());
    const [missed] = late as Told[];
    expect(missed.set).toBeDefined();
    late = undefined;
    cleanup();
    await mount();
    give(missed);
    await settled();
    expect([how().at(-1), texts(now.project)]).toEqual(['whole', ['theirs', 'was']]);
    await others(described('next'));
    expect([how().at(-1), wanted(), texts(now.project)]).toEqual(['set', 0, ['next', 'was']]);
  });

  it('has nothing and gets a set all the same, asks for the whole', async () => {
    await mount();
    late = [];
    place.put(described('theirs')(place.stored()!.project));
    act(() => place.tell());
    const [missed] = late as Told[];
    late = undefined;
    cleanup();
    here = false;
    vi.resetModules();
    const { ProjectProvider } = await import('../src/webview/model/store');
    render(<ProjectProvider><span /></ProjectProvider>);
    here = true;
    give(missed);
    await settled();
    expect(asked).toContainEqual({ type: 'wanted', session: missed.session });
  });
});

describe('the whole that a page asked for', () => {
  /** What the page says waits here, so that something else can come first. */
  let held: ToHost[];
  const hold = () => { held = []; holding = (m) => { held.push(m); return true; }; };
  const letGo = async () => {
    holding = undefined;
    const { postMessage } = (globalThis as unknown as { acquireVsCodeApi: () => { postMessage: (m: ToHost) => void } }).acquireVsCodeApi();
    await act(async () => { for (const m of held.splice(0)) postMessage(m); });
    await settled();
  };
  const spoiled = async (change: (p: Project) => Project) => { onTheWay = otherBase; await others(change); onTheWay = (m) => m; };

  it('leaves what is known of the storage: that it cannot be reached', async () => {
    await mount();
    hold();
    await spoiled(described('theirs'));
    place.away = true;
    act(() => place.tell());
    expect(now.source.trouble?.offline).toBe(true);
    await letGo();
    expect([texts(now.project), now.source.trouble?.offline]).toEqual([['theirs', 'was'], true]);
  });

  it('ends a conflict when somebody has gone back to the version that the edits were made on', async () => {
    await mount();
    const first = place.stored()!;
    edit(described('mine'));
    await others(described('theirs'));
    expect(now.blocked).toBe(true);
    hold();
    onTheWay = otherBase;
    place.back(first);
    act(() => place.tell());
    onTheWay = (m) => m;
    await letGo();
    expect([now.blocked, texts(now.saved), texts(now.project), now.dirty]).toEqual([false, ['was', 'was'], ['mine', 'was'], true]);
    act(() => now.save());
    await settled();
    expect([texts(place.stored()!.project), now.dirty]).toEqual([['mine', 'was'], false]);
  });

  it('ends the check of the folder, also when it is the version that was shown until then', async () => {
    const picture = place.stored()!;
    place.put(described('theirs')(START));
    host = new SessionHost(() => place.open(), {
      post: (m) => { told.push(m); if (here) give(onTheWay(asSent(m))); },
      ask: async () => undefined, error: () => {}, show: () => {}, reopen: () => {},
    }, { known: 'me', need: async () => 'me' }, undefined, undefined, undefined, { find: async () => structuredClone(picture), keep: () => {} });
    onTheWay = otherBase;
    holding = (m) => { if (m.type !== 'wanted') return false; (held ??= []).push(m); return true; };
    held = [];
    await mount();
    await waitFor(() => expect(held).toHaveLength(1));
    place.back(picture);
    act(() => place.tell());
    onTheWay = (m) => m;
    await letGo();
    edit(described('mine', 1));
    act(() => now.save());
    await settled();
    expect([now.source.unchecked, now.dirty, texts(place.stored()!.project)]).toEqual([undefined, false, ['was', 'mine']]);
  });

  it('does not come over a save that was made after somebody had gone back', async () => {
    await mount();
    const first = place.stored()!;
    hold();
    await spoiled(described('theirs'));
    place.back(first);
    edit(described('mine', 1));
    act(() => now.save());
    await letGo();
    expect([texts(place.stored()!.project), texts(now.project), texts(now.saved), now.dirty]).toEqual([['was', 'mine'], ['was', 'mine'], ['was', 'mine'], false]);
  });
});

describe('a save that is refused', () => {
  const save = () => act(() => now.save());
  /** Both change one value, and the watch has not told of the other one. */
  const clash = async () => {
    await mount();
    edit(described('mine'));
    place.put(described('theirs')(place.stored()!.project));
    save();
    await settled();
  };

  it('says what differs from the version that the save was made on', async () => {
    await clash();
    expect([how(), wanted(), now.blocked, now.saving, texts(now.project)]).toEqual([['whole', 'set'], 0, true, false, ['mine', 'was']]);
  });

  it('waits for the whole where the set does not fit, and loses no edit', async () => {
    onTheWay = (m) => (m.type === 'conflict' ? otherBase(m) : m);
    await clash();
    expect([how(), wanted(), now.blocked, now.saving, texts(now.project)]).toEqual([['whole', 'set', 'whole'], 1, true, false, ['mine', 'was']]);
  });
});
