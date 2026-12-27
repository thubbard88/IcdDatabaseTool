import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '../src/core/model/types';
import type { Found, Unsaved } from '../src/extension/keptEdits';
import { SessionHost } from '../src/extension/session';
import type { Location } from '../src/storage/location';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { UnreachableError } from '../src/storage/repository';
import { held, played, type Played } from './playedStorage';
import { releasable } from './releaseFixture';

/* Issue #389: the page and its host together, when things happen while others are under way. docs/design/session.md says what must hold. */

const at = (path: string): Location => ({ kind: 'folder', path });
const described = (text: string, i = 0) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
const texts = (p: Project | undefined) => p?.signals.slice(0, 2).map((s) => s.description);
const START = described('was', 1)(described('was')(releasable()));

let places: Record<string, Played>;
let host: SessionHost;
let now: ReturnType<typeof import('../src/webview/model/store').useProject>;
let posted: ToHost[];
let told: ToWebview[];
let errors: string[];
let asked: string[];
let answer: (message: string) => string | undefined | Promise<string | undefined>;
let running: Promise<unknown>[];
let kept: () => Unsaved | undefined;
let left: Found[];
/** Keeps what the host says from reaching the page, until it is let go. */
let late: ToWebview[] | undefined;
let here: boolean;

const give = (m: ToWebview) => act(() => void window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) })));
const settled = async () => { await act(async () => { while (running.length) await running.shift(); }); };
const edit = (change: (p: Project) => Project) => act(() => void now.update(change));
const save = () => act(() => now.save());
const stored = (path = '/a') => texts(places[path].stored()?.project);

async function mount(path = '/a') {
  vi.resetModules();
  const { ProjectProvider, useProject } = await import('../src/webview/model/store');
  const Spy = () => { now = useProject(); return null; };
  now = undefined!;
  home = at(path);
  render(<ProjectProvider><Spy /></ProjectProvider>);
  await settled();
  await waitFor(() => expect(now).toBeTruthy());
}
let home: Location;

const makeHost = () => new SessionHost((l) => places[(l as { path: string }).path].open(), {
  post: (m) => { told.push(m); if (late) late.push(m); else if (here) give(m); },
  ask: async (m) => { asked.push(m); return answer(m); }, error: (m) => errors.push(m), show: () => {}, reopen: () => {},
}, { known: 'me', need: async () => 'me' }, undefined, { hold: (of) => { kept = of; }, any: async () => !!left.length, find: async () => left, adopt: async () => { left = []; return true; }, drop: async () => { left = []; } });

beforeEach(() => {
  places = { '/a': played(START), '/b': played(described('B', 1)(described('B')(releasable()))) };
  [posted, told, errors, asked, running, left, late, here] = [[], [], [], [], [], [], undefined, true];
  kept = () => undefined;
  answer = () => undefined;
  host = makeHost();
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => {
    if (!here) return;
    posted.push(m);
    running.push(m.type === 'ready' ? host.start(home) : host.receive(structuredClone(m)));
  } }));
});
afterEach(() => { here = false; cleanup(); vi.unstubAllGlobals(); });

describe('edits during a save', () => {
  it('stay, unsaved, on top of what was stored, and are stored by the next one', async () => {
    await mount();
    edit(described('mine'));
    const slow = held();
    places['/a'].before = slow.wait;
    save();
    edit(described('later', 1));
    expect(now.saving).toBe(true);
    slow.go();
    await settled();
    expect([now.dirty, now.edits, now.saving, texts(now.project), texts(now.saved), stored()]).toEqual([true, 1, false, ['mine', 'later'], ['mine', 'was'], ['mine', 'was']]);
    expect([host.unsaved, kept()!.base, texts(kept()!.project)]).toEqual([true, 'v1', ['mine', 'later']]);
    places['/a'].before = undefined;
    save();
    await settled();
    expect([now.dirty, host.unsaved, stored()]).toEqual([false, false, ['mine', 'later']]);
  });

  it('that take back what is being saved are an edit of their own afterwards', async () => {
    await mount();
    edit(described('mine'));
    const slow = held();
    places['/a'].before = slow.wait;
    save();
    act(() => now.undo());
    expect(now.dirty).toBe(false);
    slow.go();
    await settled();
    expect([now.dirty, texts(now.project), texts(now.saved), host.unsaved]).toEqual([true, ['was', 'was'], ['mine', 'was'], true]);
    save();
    await settled();
    expect(stored()).toEqual(['was', 'was']);
  });

  it('that take back what is being saved are asked about when the workbench is closed meanwhile', async () => {
    await mount();
    edit(described('mine'));
    const slow = held();
    places['/a'].before = slow.wait;
    save();
    act(() => now.undo());
    expect([now.dirty, host.unsaved]).toEqual([false, true]);
    here = false;
    answer = () => { slow.go(); places['/a'].before = undefined; return 'Save'; };
    await host.closed();
    expect([asked.length, errors, stored()]).toEqual([1, [], ['was', 'was']]);
  });

  it('that take back what is being saved are none when the save fails', async () => {
    await mount();
    edit(described('mine'));
    places['/a'].before = () => { throw new Error('disk full'); };
    save();
    act(() => now.undo());
    await settled();
    expect([now.dirty, host.unsaved]).toEqual([false, false]);
  });

  it('are all still there when the save fails', async () => {
    await mount();
    edit(described('mine'));
    const slow = held();
    places['/a'].before = async () => { await slow.wait(); throw new Error('disk full'); };
    save();
    edit(described('later', 1));
    slow.go();
    await settled();
    expect([now.failed, now.dirty, now.edits, texts(now.project), host.unsaved]).toEqual(['disk full', true, 2, ['mine', 'later'], true]);
  });
});

describe('another project', () => {
  it('opened during a save hears nothing of it, on the page either', async () => {
    await mount();
    edit(described('mine'));
    const slow = held();
    places['/a'].before = slow.wait;
    save();
    await slow.reached;
    answer = () => 'Discard';
    await act(async () => { await host.switchTo(at('/b')); });
    edit(described('in B'));
    slow.go();
    await settled();
    expect([now.source.folder, now.saving, now.dirty, texts(now.project), texts(now.saved)]).toEqual(['/b', false, true, ['in B', 'B'], ['B', 'B']]);
    expect([stored('/b'), places['/b'].saves]).toEqual([['B', 'B'], 0]);
    save();
    await settled();
    expect(stored('/b')).toEqual(['in B', 'B']);
  });

  it('is left alone by every answer about the one before', async () => {
    await mount();
    const old = now.session;
    await act(async () => { await host.switchTo(at('/b')); });
    edit(described('in B'));
    save();
    const before = [now.source, now.project, now.saved, now.dirty, now.notice, now.failed];
    const { project, revision } = places['/a'].stored()!;
    const version = 1;
    const all: ToWebview[] = [
      { type: 'saved', session: old, version, revision: 'x' }, { type: 'saveFailed', session: old, version, message: 'x' }, { type: 'conflict', session: old, version, revision, project }, { type: 'conflict', session: old, version, revision },
      { type: 'project', reason: 'external', session: old, revision, project }, { type: 'project', reason: 'load', session: old, revision, project }, { type: 'access', session: old, readOnly: 'x' }, { type: 'storage', session: old, trouble: { offline: true, message: 'x' } },
      { type: 'restore', session: old, project }, { type: 'savedAs', session: old, version, revision, project, folder: '/a' }, { type: 'checked', session: old }, { type: 'governed', session: old, id: 1, why: 'x' }, { type: 'answer', session: old, id: 1, why: 'x' }, { type: 'signalDraft', session: old, text: '{' },
    ];
    expect(now.saving).toBe(true);
    for (const m of all) give(m);
    // The save that is under way is told of by nobody but its own answer.
    expect(now.saving).toBe(true);
    expect([now.source, now.project, now.saved, now.dirty, now.notice, now.failed]).toEqual(before);
    await settled();
    expect([now.saving, now.dirty, stored('/b')]).toEqual([false, false, ['in B', 'B']]);
  });
});

describe('an edit in the moment another project is shown', () => {
  it('is told to the host, although it was never drawn, and nothing of it is in the other project', async () => {
    await mount();
    const old = now.session;
    late = [];
    await host.switchTo(at('/b'));
    const messages = late;
    late = undefined;
    const { update } = now;
    // As in a click that ends while the project is already on its way: no time to draw in between.
    act(() => {
      update(described('last'));
      for (const m of messages) window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) }));
    });
    await settled();
    expect(posted.filter((m) => m.type === 'draft' && m.session === old && m.project).map((m) => texts((m as { project: Project }).project))).toEqual([['last', 'was']]);
    expect([now.source.folder, now.dirty, texts(now.project), stored('/b')]).toEqual(['/b', false, ['B', 'B'], ['B', 'B']]);
    expect(errors).toEqual([expect.stringMatching(/^Your last edits of \/a were made while another project was being opened/)]);
  });
});

describe('Save in the question before another project is opened', () => {
  const stay = async (between: () => void) => {
    await mount();
    edit(described('mine'));
    let read = 0;
    places['/b'].reading = () => { if (++read === 2) { between(); throw new Error('gone'); } };
    answer = () => 'Save';
    let moved: boolean | undefined;
    await act(async () => { moved = await host.switchTo(at('/b')); });
    await settled();
    expect([moved, stored()]).toEqual([false, ['mine', 'was']]);
  };

  it('and then staying: the edits are shown as saved', async () => {
    await stay(() => {});
    expect([now.dirty, now.edits, host.unsaved, texts(now.project), texts(now.saved)]).toEqual([false, 0, false, ['mine', 'was'], ['mine', 'was']]);
  });

  it('and a commit asked for meanwhile: goes on from what was stored, and is not put back to it', async () => {
    await mount();
    edit(described('mine'));
    const slow = held();
    places['/a'].before = slow.wait;
    answer = () => 'Save';
    let [moving, read] = [undefined as Promise<boolean> | undefined, 0];
    places['/b'].reading = () => { if (++read > 1) throw new Error('gone'); };
    act(() => { moving = host.switchTo(at('/b')); });
    await slow.reached;
    edit(described('more', 1));
    act(() => now.settle({ act: 'commit', seen: now.project, change: (p) => ({ ...p, nextRelease: 'x' }), done: () => {} }));
    // What was stored without the page comes to it like a change by others, during its commit.
    places['/a'].after = () => { const { project, revision } = places['/a'].stored()!; places['/a'].after = undefined; give({ type: 'project', reason: 'external', session: now.session, revision, project, folder: '/a' }); };
    slow.go();
    await act(async () => { await moving; });
    await settled();
    expect([stored(), places['/a'].stored()!.project.nextRelease]).toEqual([['mine', 'more'], 'x']);
    expect([now.source.folder, now.dirty, texts(now.project), texts(now.saved)]).toEqual(['/a', false, ['mine', 'more'], ['mine', 'more']]);
  });

  it('does not answer a commit of the same edits, which then fails', async () => {
    await mount();
    edit(described('mine'));
    const slow = held();
    let [moving, read] = [undefined as Promise<boolean> | undefined, 0];
    places['/b'].reading = () => { if (++read > 1) throw new Error('gone'); };
    places['/a'].before = slow.wait;
    answer = () => 'Save';
    act(() => { moving = host.switchTo(at('/b')); });
    await slow.reached;
    const said: { ok: boolean }[] = [];
    act(() => now.settle({ act: 'commit', seen: now.project, change: (p) => ({ ...p, nextRelease: 'x' }), done: (how) => said.push(how) }));
    places['/a'].before = () => { if (places['/a'].saves) throw new Error('disk full'); };
    slow.go();
    await act(async () => { await moving; });
    await settled();
    expect([said, places['/a'].stored()!.project.nextRelease, stored()]).toEqual([[{ ok: false, why: 'Nothing was committed. disk full' }], START.nextRelease, ['mine', 'was']]);
  });

  it('with an edit since: only that one is unsaved, and it is stored by the next save without a question', async () => {
    await mount();
    edit(described('mine'));
    const slow = held();
    places['/a'].before = slow.wait;
    answer = (m) => (asked.length > 1 ? undefined : (void m, 'Save'));
    let moving: Promise<boolean>;
    act(() => { moving = host.switchTo(at('/b')); });
    await slow.reached;
    edit(described('more'));
    slow.go();
    await act(async () => { expect(await moving).toBe(false); });
    await settled();
    expect([now.dirty, texts(now.project), texts(now.saved), host.unsaved]).toEqual([true, ['more', 'was'], ['mine', 'was'], true]);
    places['/a'].before = undefined;
    save();
    await settled();
    expect([now.dirty, now.blocked, stored()]).toEqual([false, false, ['more', 'was']]);
  });
});

describe('others who change what is stored', () => {
  const checkout = (change: (p: Project) => Project, path = '/a') => { places[path].put(change(places[path].stored()!.project)); };
  const heard = () => act(() => places['/a'].tell());

  it('by another checkout: it comes in, and goes under edits that do not touch it', async () => {
    await mount();
    checkout(described('checked out', 1));
    heard();
    expect([now.dirty, texts(now.project)]).toEqual([false, ['was', 'checked out']]);
    edit(described('mine'));
    checkout(described('again', 1));
    heard();
    expect([now.dirty, now.edits, texts(now.project), texts(now.saved)]).toEqual([true, 1, ['mine', 'again'], ['was', 'again']]);
    save();
    await settled();
    expect(stored()).toEqual(['mine', 'again']);
  });

  it('during a save that comes too late: both are stored, and an edit made since stays one that is not saved', async () => {
    await mount();
    edit(described('mine'));
    const slow = held();
    places['/a'].before = slow.wait;
    save();
    await slow.reached;
    checkout(described('theirs', 1));
    heard();
    edit(described('later', 2));
    expect(now.saving).toBe(true);
    slow.go();
    await settled();
    expect([now.saving, now.dirty, texts(now.project), now.project.signals[2].description, stored()]).toEqual([false, true, ['mine', 'theirs'], 'later', ['mine', 'theirs']]);
    expect(now.notice).toMatch(/^Saved\. .* stored changes meanwhile: 1 signal\. They are in your project now\./);
    act(() => now.undo());
    // One step back is what is stored, with the work of both.
    expect([now.dirty, texts(now.project)]).toEqual([false, ['mine', 'theirs']]);
    edit(described('later', 2));
    places['/a'].before = undefined;
    save();
    await settled();
    expect([now.dirty, stored()]).toEqual([false, ['mine', 'theirs']]);
  });

  it('in the same value: nothing is stored until somebody has chosen', async () => {
    await mount();
    edit(described('mine'));
    checkout(described('theirs'));
    save();
    await settled();
    expect([now.blocked, now.dirty, now.conflicts.length, stored()]).toEqual([true, true, 1, ['theirs', 'was']]);
    save();
    await settled();
    expect(places['/a'].saves).toBe(1);
    // What the watch brings is what the page has already.
    heard();
    expect(now.conflicts).toHaveLength(1);
    const { conflictId } = await import('../src/core/diff');
    act(() => now.resolve(Object.fromEntries(now.conflicts.map((c) => [conflictId(c), 'local']))));
    expect([now.blocked, now.dirty, texts(now.project)]).toEqual([false, true, ['mine', 'was']]);
    save();
    await settled();
    expect([now.dirty, stored()]).toEqual([false, ['mine', 'was']]);
  });

  it('right after a save: it is not put back to what was saved', async () => {
    await mount();
    edit(described('mine'));
    // They store on top of it, and the watch is faster than the answer.
    places['/a'].after = () => { checkout(described('theirs', 1)); act(() => places['/a'].tell()); };
    save();
    await settled();
    expect([now.dirty, now.saving, texts(now.project)]).toEqual([false, false, ['mine', 'theirs']]);
    places['/a'].after = undefined;
    edit(described('more'));
    save();
    await settled();
    expect([now.dirty, stored()]).toEqual([false, ['more', 'theirs']]);
  });
});

describe('the connection', () => {
  it('lost: edits go on, no save is called done, and all is stored once it is back', async () => {
    await mount();
    places['/a'].away = true;
    act(() => places['/a'].tell());
    expect(now.source.trouble).toMatchObject({ offline: true });
    edit(described('mine'));
    save();
    await settled();
    expect([now.failed, now.dirty, host.unsaved]).toEqual(['no answer', true, true]);
    edit(described('more', 1));
    places['/a'].away = false;
    places['/a'].tell();
    save();
    await settled();
    expect([now.source.trouble, now.failed, now.dirty, stored()]).toEqual([undefined, undefined, false, ['mine', 'more']]);
  });

  it('lost while a save is confirmed: the edits stay until what is stored has been read', async () => {
    await mount();
    edit(described('mine'));
    places['/a'].after = () => { throw new UnreachableError('It is not known whether it was stored.'); };
    save();
    edit(described('later', 1));
    await settled();
    expect([now.dirty, now.failed]).toEqual([true, 'It is not known whether it was stored.']);
    places['/a'].after = undefined;
    // Its own save, which it does not know of, comes like a change by somebody else.
    await act(async () => { await host.refresh(); });
    expect([now.dirty, now.blocked, texts(now.saved), texts(now.project)]).toEqual([true, false, ['mine', 'was'], ['mine', 'later']]);
    save();
    await settled();
    expect([now.dirty, stored(), places['/a'].saves]).toEqual([false, ['mine', 'later'], 2]);
  });
});

describe('the right to edit', () => {
  it('taken away during a save: the edits stay, nothing more is changed, and they are saved once it is back', async () => {
    await mount();
    edit(described('mine'));
    const slow = held();
    places['/a'].before = async () => { await slow.wait(); throw new Error('You may only read.'); };
    save();
    await slow.reached;
    places['/a'].access = { edit: false, why: 'Only to read.' };
    act(() => places['/a'].tell());
    edit(described('refused', 1));
    slow.go();
    await settled();
    expect([now.source.readOnly, now.dirty, texts(now.project), now.failed]).toEqual(['Only to read.', true, ['mine', 'was'], 'You may only read.']);
    const saves = posted.filter((m) => m.type === 'save').length;
    save();
    act(() => now.undo());
    expect([posted.filter((m) => m.type === 'save').length, texts(now.project)]).toEqual([saves, ['mine', 'was']]);
    places['/a'].access = { edit: true };
    places['/a'].before = undefined;
    act(() => places['/a'].tell());
    save();
    await settled();
    expect([now.dirty, stored()]).toEqual([false, ['mine', 'was']]);
  });
});

describe('after a crash', () => {
  it('the edits come back unsaved, with what others stored since under them', async () => {
    left = [{ file: 'x', time: new Date(), edits: { at: at('/a'), base: 'v0', stored: START, project: described('mine')(START) } }];
    places['/a'].put(described('theirs', 1)(START));
    answer = () => 'Restore';
    await mount();
    expect([now.dirty, now.blocked, now.edits, texts(now.project), texts(now.saved)]).toEqual([true, false, 1, ['mine', 'theirs'], ['was', 'theirs']]);
    expect([host.unsaved, stored(), places['/a'].saves]).toEqual([true, ['was', 'theirs'], 0]);
    save();
    await settled();
    expect([now.dirty, host.unsaved, stored()]).toEqual([false, false, ['mine', 'theirs']]);
  });

  it('while others changed the same value: it is asked, and nothing is overwritten', async () => {
    left = [{ file: 'x', time: new Date(), edits: { at: at('/a'), base: 'v0', stored: START, project: described('mine')(START) } }];
    places['/a'].put(described('theirs')(START));
    answer = () => 'Restore';
    await mount();
    expect([now.blocked, now.dirty, texts(now.project), stored()]).toEqual([true, true, ['mine', 'was'], ['theirs', 'was']]);
  });
});

describe('edits that are put back', () => {
  it('are there from the first moment: nothing can be edited that they would take away', async () => {
    left = [{ file: 'x', time: new Date(), edits: { at: at('/a'), base: 'v0', stored: START, project: described('mine')(START) } }];
    answer = () => 'Restore';
    vi.resetModules();
    const { ProjectProvider, useProject } = await import('../src/webview/model/store');
    const Spy = () => { now = useProject(); return null; };
    now = undefined!;
    home = at('/a');
    late = [];
    render(<ProjectProvider><Spy /></ProjectProvider>);
    await settled();
    const [first, ...others] = late;
    late = undefined;
    expect([first.type, others.map((m) => m.type)]).toEqual(['project', ['restore']]);
    give(first);
    expect(now).toBeUndefined();
    others.forEach(give);
    expect([now.dirty, now.edits, texts(now.project)]).toEqual([true, 1, ['mine', 'was']]);
  });
});

describe('a page that starts again', () => {
  it('during a save has the edits, and ends with what was stored', async () => {
    await mount();
    edit(described('mine'));
    const slow = held();
    places['/a'].before = slow.wait;
    save();
    await slow.reached;
    cleanup();
    const again = mount();
    slow.go();
    await again;
    await settled();
    await act(async () => { await host.refresh(); });
    expect([now.dirty, now.blocked, texts(now.project), stored()]).toEqual([false, false, ['mine', 'was'], ['mine', 'was']]);
  });
});

describe('others’ work that came in before Save and does not fit', () => {
  const signal = (id: string, words: string) => (p: Project): Project => ({ ...p, signals: [...p.signals, { id, name: '[Same]', type: 'float', description: words }] });
  const twins = () => places['/a'].stored()!.project.signals.filter((s) => s.name === '[Same]').map((s) => s.description);
  const QUESTION = /because the two versions do not fit together\..*Two signals are called \[Same\] now/;
  const meet = async () => {
    await mount();
    edit(signal('ICD-SIG-777771', 'mine'));
    places['/a'].put(signal('ICD-SIG-777772', 'theirs')(START));
    act(() => places['/a'].tell());
    await settled();
    expect([now.project.signals.filter((s) => s.name === '[Same]').length, now.dirty]).toEqual([2, true]);
  };
  const press = async () => { save(); await settled(); };

  it('holds the save back once, and the next one stores it', async () => {
    await meet();
    await press();
    expect([now.dirty, now.saving, twins()]).toEqual([true, false, ['theirs']]);
    expect(now.notice).toMatch(QUESTION);
    await press();
    expect([now.dirty, twins().sort()]).toEqual([false, ['mine', 'theirs']]);
    // The same case is not asked about any more, whatever else comes in.
    edit(described('more'));
    places['/a'].put(described('others', 1)(places['/a'].stored()!.project));
    act(() => places['/a'].tell());
    await settled();
    await press();
    expect([now.dirty, texts(places['/a'].stored()!.project)]).toEqual([false, ['more', 'others']]);
  });

  it('holds a commit back once', async () => {
    await meet();
    const answers: string[] = [];
    const commit = async () => { act(() => now.settle({ act: 'commit', seen: now.project, change: (p) => ({ ...p, commitDraft: 'made' }), done: (how) => answers.push(how.ok ? 'made' : how.why) })); await settled(); };
    await commit();
    expect([answers.length, twins()]).toEqual([1, ['theirs']]);
    expect(answers[0]).toMatch(/^Nothing was committed\. The two versions do not fit together\. Two signals are called \[Same\] now.* commit again to store it as it is\.$/);
    await commit();
    expect([answers[1], twins().length]).toEqual(['made', 2]);
  });

  it('asks nothing once one of the two has another name, or the edit was taken back', async () => {
    await meet();
    edit((p) => ({ ...p, signals: p.signals.map((s) => (s.id === 'ICD-SIG-777771' ? { ...s, name: '[Other]' } : s)) }));
    await press();
    expect([now.dirty, twins()]).toEqual([false, ['theirs']]);
  });

  it('asks as well when the workbench is closed and they are saved without it, and once more never', async () => {
    await meet();
    answer = () => 'Save';
    cleanup();
    await host.closed();
    expect(twins()).toEqual(['theirs']);
    expect(errors.join()).toMatch(/were not saved.*Two signals are called \[Same\] now/);
    await mount();
    expect(now.dirty).toBe(true);
    await press();
    expect([now.dirty, twins().length]).toEqual([false, 2]);
  });

  it('keeps the question with edits that are put back', async () => {
    await meet();
    const was = kept()!;
    expect(was.asks).toHaveLength(1);
    cleanup();
    left = [{ file: 'f', time: new Date(0), edits: structuredClone(was) }];
    answer = (m) => (/Restore|were not saved|not stored|edits/i.test(m) ? 'Restore' : undefined);
    host = makeHost();
    await mount();
    expect(now.dirty).toBe(true);
    await press();
    expect([now.notice, twins()]).toEqual([expect.stringMatching(QUESTION), ['theirs']]);
  });

  it('goes through where the two edited different things, or the same alike', async () => {
    await mount();
    edit(described('mine'));
    places['/a'].put(described('theirs', 1)(START));
    act(() => places['/a'].tell());
    await settled();
    await press();
    expect([now.dirty, stored()]).toEqual([false, ['mine', 'theirs']]);
  });
});

it('the host knows what somebody else stored on top of a save before its answer came', async () => {
  await mount();
  const slow = held();
  places['/a'].after = slow.wait;
  edit(described('mine'));
  save();
  await waitFor(() => expect(stored()).toEqual(['mine', 'was']));
  places['/a'].put(described('theirs', 1)(places['/a'].stored()!.project));
  act(() => places['/a'].tell());
  slow.go();
  await settled();
  expect([texts(now.project), now.dirty, texts(host.shown?.project)]).toEqual([['mine', 'theirs'], false, ['mine', 'theirs']]);
});
