// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Project } from '../src/core/model/types';
import { KeptEdits } from '../src/extension/keptEdits';
import { SessionHost } from '../src/extension/session';
import type { EditKeeper } from '../src/extension/unsavedEdits';
import type { Location } from '../src/storage/location';
import type { ToWebview } from '../src/storage/messages';
import { ConflictError, UnreachableError, type ProjectRepository } from '../src/storage/repository';
import { held, played, type Played } from './playedStorage';
import { releasable } from './releaseFixture';

/* Issue #389: what the host does when things happen while others are under way. docs/design/session.md says what must hold. */

const described = (text: string, i = 0) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
const texts = (p: Project | undefined) => p?.signals.slice(0, 2).map((s) => s.description);
const at = (path: string): Location => ({ kind: 'folder', path });

let places: Record<string, Played>;
let posts: ToWebview[];
let errors: string[];
let asked: string[];
let reopened: number;
let answer: (message: string) => string | undefined | Promise<string | undefined>;
let dir: string;
let keepers: KeptEdits[];
const [START, OTHER] = [described('was', 1)(described('was')(releasable())), described('B', 1)(described('B')(releasable()))];

beforeEach(() => {
  places = { '/a': played(START), '/b': played(OTHER) };
  [posts, errors, asked, reopened, keepers] = [[], [], [], 0, []];
  answer = () => undefined;
  dir = mkdtempSync(join(tmpdir(), 'icd-races-'));
});
afterEach(async () => { for (const k of keepers) await k.dispose(); rmSync(dir, { recursive: true, force: true, maxRetries: 20 }); });

const last = <T extends ToWebview['type']>(type: T) => posts.filter((m): m is Extract<ToWebview, { type: T }> => m.type === type).pop()!;
const keeper = () => { const k = new KeptEdits(dir, { onError: (e) => errors.push(e.message), quietMs: 1, mostMs: 5 }); keepers.push(k); return k; };
const host = (keep?: EditKeeper) => new SessionHost((l) => places[(l as { path: string }).path].open(), {
  post: (m) => posts.push(m), ask: async (m) => { asked.push(m); return answer(m); }, error: (m) => errors.push(m), show: () => {}, reopen: () => { reopened += 1; },
}, { known: 'me', need: async () => 'me' }, undefined, keep);

/** Opens a place and gives what a page there would say. */
async function opened(path = '/a', keep?: EditKeeper) {
  const h = host(keep);
  await h.start(at(path));
  const { session, revision: base } = last('project');
  return {
    h, session, base,
    draft: (version: number, project?: Project, on = base) => h.receive({ type: 'draft', session, version, base: on, ...(project ? { project } : {}) }),
    save: (version: number, project: Project, on = base) => h.receive({ type: 'save', session, version, base: on, project }),
  };
}
const CLOSED = 'The ICD Workbench was closed with unsaved changes.';
const UNSAVED = 'There are unsaved changes.';

describe('choosing another project while a save is under way', () => {
  it('stores nothing in the other one, and does not tell it of the save', async () => {
    const { h, session, draft, save } = await opened();
    const mine = described('mine')(START);
    await draft(1, mine);
    const slow = held();
    places['/a'].before = slow.wait;
    const saving = save(1, mine);
    await slow.reached;
    answer = () => 'Discard';
    expect(await h.switchTo(at('/b'))).toBe(true);
    const seen = posts.length;
    slow.go();
    await saving;
    expect(posts.slice(seen)).toEqual([]);
    expect(last('project').session).not.toBe(session);
    expect(texts(places['/b'].stored()?.project)).toEqual(['B', 'B']);
    expect(texts(h.shown?.project)).toEqual(['B', 'B']);
    expect(h.unsaved).toBe(false);
  });

  it('and Save there: does not say that it was not saved when it was', async () => {
    const { h, draft, save } = await opened();
    const mine = described('mine')(START);
    await draft(1, mine);
    const slow = held();
    places['/a'].before = slow.wait;
    const saving = save(1, mine);
    await slow.reached;
    answer = () => { setTimeout(slow.go); return 'Save'; };
    const moved = await h.switchTo(at('/b'));
    await saving;
    expect([moved, errors]).toEqual([true, []]);
    expect(texts(places['/a'].stored()?.project)).toEqual(['mine', 'was']);
  });

  it('keeps an edit that is made during that Save, and can save it as well', async () => {
    const { h, draft } = await opened();
    const mine = described('mine')(START);
    await draft(1, mine);
    const slow = held();
    places['/a'].before = slow.wait;
    answer = () => 'Save';
    const moving = h.switchTo(at('/b'));
    await slow.reached;
    await draft(2, described('later', 1)(mine));
    slow.go();
    expect([await moving, errors, asked]).toEqual([true, [], [UNSAVED, UNSAVED]]);
    expect(texts(places['/a'].stored()?.project)).toEqual(['mine', 'later']);
  });
});

describe('choosing a project that a window left edits of', () => {
  beforeEach(async () => {
    const { draft, h } = await opened('/b', keeper());
    await draft(1, described('left')(OTHER));
    await keepers[0].flush();
    keepers[0].hold = () => {};
    void h;
    posts = [];
  });
  const QUESTION = /were not saved/;

  it('does not lose an edit made while it is asked about them', async () => {
    const { h, draft } = await opened('/a', keeper());
    const mine = described('mine')(START);
    answer = async (m) => {
      if (m === UNSAVED) return undefined;
      if (!asked.includes(UNSAVED)) await draft(1, mine);
      return 'Restore';
    };
    expect(await h.switchTo(at('/b'))).toBe(false);
    expect(asked[0]).toMatch(QUESTION);
    expect(asked).toContain(UNSAVED);
    expect([h.location, h.unsaved, texts(h.shown?.project)]).toEqual([at('/a'), true, ['mine', 'was']]);
    // The others are still there to be asked about.
    expect(await keeper().find(at('/b'))).toHaveLength(1);
  });

  it('still knows of edits that were given up, when the project they are of is chosen again', async () => {
    const { h, draft } = await opened('/a', keeper());
    await draft(1, described('mine')(START));
    let back: Promise<boolean> | undefined;
    answer = (m) => { if (m === UNSAVED) return 'Discard'; back = h.switchTo(at('/a')); return 'Restore'; };
    expect(await h.switchTo(at('/b'))).toBe(false);
    expect(await back).toBe(true);
    // The page never left, and shows them as unsaved.
    expect([h.location, h.unsaved, texts(h.shown?.project)]).toEqual([at('/a'), true, ['mine', 'was']]);
  });

  it('puts them back in the project they are of', async () => {
    const { h } = await opened('/a', keeper());
    answer = () => 'Restore';
    expect(await h.switchTo(at('/b'))).toBe(true);
    expect(texts(last('restore').project as Project)).toEqual(['left', 'B']);
    expect([h.location, h.unsaved]).toEqual([at('/b'), true]);
  });
});

describe('an edit that comes after its project was left', () => {
  const KEPT = /^Your last edits of \/a were made while another project was being opened\. They are kept/;

  it('is kept, said in one line, and asked about when the project is opened again', async () => {
    const { h, draft } = await opened('/a', keeper());
    const mine = described('mine')(START);
    await draft(1, mine);
    answer = () => 'Discard';
    expect(await h.switchTo(at('/b'))).toBe(true);
    asked = [];
    await draft(2, described('late', 1)(mine));
    await draft(3, described('later', 1)(mine));
    expect([errors.length, errors[0], asked, h.unsaved]).toEqual([1, expect.stringMatching(KEPT), [], false]);
    expect(texts(h.shown?.project)).toEqual(['B', 'B']);
    answer = () => 'Restore';
    expect(await h.switchTo(at('/a'))).toBe(true);
    expect(asked).toEqual([expect.stringMatching(/were not saved/)]);
    expect([texts(last('restore').project as Project), h.unsaved]).toEqual([['mine', 'later'], true]);
    // Taken over, and not there twice.
    expect(await keeper().find(at('/a'))).toHaveLength(1);
  });

  it('is not kept when it says only what was asked about already', async () => {
    const { h, draft } = await opened('/a', keeper());
    await draft(1, described('mine')(START));
    answer = () => 'Discard';
    await h.switchTo(at('/b'));
    await draft(1, described('mine')(START));
    // Another version of the page, but nothing in it that is not stored.
    await draft(2, structuredClone(START));
    expect([errors, await keeper().find(at('/a'))]).toEqual([[], []]);
  });

  it('is kept with a save that the page asked for, and no save is carried out', async () => {
    const { h, save } = await opened('/a', keeper());
    await h.switchTo(at('/b'));
    await save(1, described('mine')(START));
    expect([last('saveFailed').version, places['/a'].saves, errors]).toEqual([1, 0, [expect.stringMatching(KEPT)]]);
  });

  it('is said to be lost where there is no place to keep it', async () => {
    const { h, draft } = await opened();
    await h.switchTo(at('/b'));
    await draft(1, described('mine')(START));
    expect(errors).toEqual([expect.stringMatching(/could not be kept/)]);
  });

  it('joins the edits that are asked about after closing, and is stored with them', async () => {
    const { h, draft } = await opened();
    const mine = described('mine')(START);
    await draft(1, mine);
    let first = true;
    answer = async () => { if (first) await draft(2, described('late', 1)(mine)); first = false; return 'Save'; };
    await h.closed();
    expect([asked, errors, h.unsaved]).toEqual([[CLOSED], [], false]);
    expect(texts(places['/a'].stored()?.project)).toEqual(['mine', 'late']);
  });
});

describe('a commit that is being stored', () => {
  it('is waited for before it is asked about the edits it holds', async () => {
    const { h, session, base, draft } = await opened();
    const mine = described('mine')(START);
    await draft(1, mine);
    const [slow, reading] = [held(), held()];
    places['/a'].before = slow.wait;
    places['/b'].reading = reading.wait;
    const moving = h.switchTo(at('/b'));
    await reading.reached;
    const committing = h.receive({ type: 'save', session, version: 1, base, project: mine, act: 'commit' });
    await slow.reached;
    reading.go();
    setTimeout(slow.go);
    expect([await moving, asked, errors]).toEqual([true, [], []]);
    await committing;
    expect(texts(places['/a'].stored()?.project)).toEqual(['mine', 'was']);
  });
});

describe('a page that starts while another project is being read', () => {
  it('gets that one with a later number, however long before it was begun', async () => {
    const { h } = await opened();
    const reading = held();
    places['/b'].reading = reading.wait;
    const moving = h.switchTo(at('/b'));
    await reading.reached;
    await h.start(at('/a'));
    const before = last('project').session;
    reading.go();
    expect(await moving).toBe(true);
    // The page drops what is of an opening before the one it has.
    expect([last('project').folder, last('project').session > before]).toEqual(['/b', true]);
  });
});

describe('a save that is stored while the project is read again', () => {
  it('is not put back to what was read before it', async () => {
    const { h, draft, save } = await opened();
    const mine = described('mine')(START);
    await draft(1, mine);
    const load = held();
    const before = places['/a'].stored()!;
    const repository = (h as unknown as { active: { repository: ProjectRepository } }).active.repository;
    const real = repository.load.bind(repository);
    // Read before the save, and given back after it.
    repository.load = async () => { repository.load = real; await load.wait(); return before; };
    const again = h.refresh();
    await load.reached;
    await save(1, mine);
    load.go();
    await again;
    expect([last('project').reason, texts(h.shown?.project)]).toEqual(['load', ['mine', 'was']]);
  });
});

describe('storage that changes twice while a save is refused', () => {
  it('is told of as it is, and not as the refusal had it', async () => {
    const { draft, save } = await opened();
    const mine = described('mine')(START);
    await draft(1, mine);
    places['/a'].put(described('first', 1)(START));
    // The refusal is on its way with the first change when the watch brings the second.
    const open = places['/a'].stored()!;
    places['/a'].before = () => { places['/a'].put(described('second', 1)(START)); places['/a'].tell(); throw new ConflictError(open); };
    await save(1, mine);
    expect(texts(last('conflict').project as Project)).toEqual(['was', 'second']);
  });
});

describe('closing the workbench', () => {
  it('and Save, slowly: what is opened meanwhile waits, and shows what was stored', async () => {
    const { h, draft } = await opened('/a', keeper());
    await draft(1, described('mine')(START));
    const slow = held();
    places['/a'].before = slow.wait;
    answer = () => 'Save';
    const closing = h.closed();
    await slow.reached;
    const seen = posts.length;
    const starting = h.start(at('/a'));
    await new Promise((done) => setTimeout(done, 5));
    // An edit made on the version before would take the place of those that are being stored.
    expect(posts.slice(seen)).toEqual([]);
    slow.go();
    await Promise.all([closing, starting]);
    expect([texts(last('project').project as Project), asked, h.unsaved]).toEqual([['mine', 'was'], [CLOSED], false]);
  });

  it('and Save, which fails after another project was opened: the edits come back, in their own project', async () => {
    const { h, draft } = await opened('/a', keeper());
    await draft(1, described('mine')(START));
    const slow = held();
    places['/a'].before = async () => { await slow.wait(); throw new Error('disk full'); };
    answer = () => 'Save';
    const closing = h.closed();
    await slow.reached;
    const starting = h.start(at('/b'));
    slow.go();
    await Promise.all([closing, starting]);
    expect([h.location, texts(last('restore').project as Project), h.unsaved]).toEqual([at('/a'), ['mine', 'was'], true]);
    expect([places['/b'].saves, texts(h.shown?.project)]).toEqual([0, ['mine', 'was']]);
  });

  it('twice while a commit is being stored, which then fails: still asks about the edits', async () => {
    const k = keeper();
    const { h, session, base, draft } = await opened('/a', k);
    const mine = described('mine')(START);
    await draft(1, mine);
    const slow = held();
    places['/a'].before = async () => { await slow.wait(); throw new Error('disk full'); };
    const committing = h.receive({ type: 'save', session, version: 1, base, project: mine, act: 'commit' });
    await slow.reached;
    const first = h.closed();
    const starting = h.start(at('/a'));
    const second = h.closed();
    slow.go();
    await Promise.all([committing, first, starting, second]);
    expect(asked).toEqual([CLOSED]);
    expect([reopened, h.unsaved]).toEqual([1, true]);
  });

  it('before the page has heard that its save was stored: a later edit goes on top of it', async () => {
    const { h, draft, save, base } = await opened();
    const mine = described('mine')(START);
    await draft(1, mine);
    await save(1, mine);
    await draft(2, described('later', 1)(mine), base);
    answer = () => 'Save';
    await h.closed();
    expect([asked, errors, texts(places['/a'].stored()?.project)]).toEqual([[CLOSED], [], ['mine', 'later']]);
  });

  it('during a save, and Save then: does not say that it was not saved when it was', async () => {
    const { h, draft, save } = await opened();
    const mine = described('mine')(START);
    await draft(1, mine);
    const slow = held();
    places['/a'].before = slow.wait;
    const saving = save(1, mine);
    await slow.reached;
    answer = async () => { slow.go(); await saving; return 'Save'; };
    await h.closed();
    expect([asked, errors, reopened, h.unsaved]).toEqual([[CLOSED], [], 0, false]);
    expect(texts(places['/a'].stored()?.project)).toEqual(['mine', 'was']);
  });

  it('during a save that then fails: the edits are still there to be saved', async () => {
    const { h, draft, save } = await opened();
    const mine = described('mine')(START);
    await draft(1, mine);
    const slow = held();
    places['/a'].before = async () => { await slow.wait(); throw new Error('disk full'); };
    const saving = save(1, mine);
    await slow.reached;
    answer = async () => { slow.go(); await saving; places['/a'].before = undefined; return 'Save'; };
    await h.closed();
    expect([errors, reopened, h.unsaved]).toEqual([[], 0, false]);
    expect(texts(places['/a'].stored()?.project)).toEqual(['mine', 'was']);
  });

});

describe('the connection', () => {
  it('lost and back: the edits stay unsaved until a save is confirmed', async () => {
    const { h, draft, save } = await opened();
    const mine = described('mine')(START);
    await draft(1, mine);
    places['/a'].away = true;
    await save(1, mine);
    expect(last('saveFailed')).toMatchObject({ version: 1, message: 'no answer' });
    expect(last('storage').trouble).toEqual({ offline: true, message: 'no answer' });
    expect(posts.some((m) => m.type === 'saved')).toBe(false);
    expect(h.unsaved).toBe(true);
    places['/a'].away = false;
    await save(1, mine);
    expect(last('storage').trouble).toBeUndefined();
    expect(last('saved').version).toBe(1);
    expect(h.unsaved).toBe(false);
  });

  it('lost while a save is confirmed: it is not called saved, and what is stored comes in after', async () => {
    const { h, draft, save } = await opened();
    const mine = described('mine')(START);
    await draft(1, mine);
    places['/a'].after = () => { throw new UnreachableError('not known'); };
    await save(1, mine);
    expect(posts.some((m) => m.type === 'saved')).toBe(false);
    expect(h.unsaved).toBe(true);
    places['/a'].after = undefined;
    await h.refresh();
    expect(last('project')).toMatchObject({ reason: 'external', revision: 'v1' });
    // Until the page says that nothing is left of them.
    expect(h.unsaved).toBe(true);
  });
});

describe('a crash', () => {
  it('during a commit leaves the edits to be put back, and no commit', async () => {
    const k = keeper();
    const { h, session, base, draft } = await opened('/a', k);
    const mine = described('mine')(START);
    await draft(1, mine);
    places['/a'].before = () => new Promise(() => {});
    void h.receive({ type: 'save', session, version: 1, base, project: { ...mine, history: [{ ...mine.history[0], id: 'new' }, ...mine.history] }, act: 'commit' });
    await k.flush();
    k.hold = () => {};
    places['/a'].before = undefined;
    posts = [];
    answer = () => 'Restore';
    const again = await opened('/a', keeper());
    const back = last('restore').project as Project;
    expect(texts(back)).toEqual(['mine', 'was']);
    expect(back.history).toHaveLength(mine.history.length);
    expect([again.h.unsaved, places['/a'].saves]).toEqual([true, 0]);
  });

  it('after a save that was stored: nothing is asked', async () => {
    const k = keeper();
    const { draft, save } = await opened('/a', k);
    const mine = described('mine')(START);
    await draft(1, mine);
    await k.flush();
    k.hold = () => {};
    await save(1, mine);
    posts = [];
    const { h } = await opened('/a', keeper());
    expect([asked, h.unsaved]).toEqual([[], false]);
  });
});

describe('what a page says of a project that is not open any more', () => {
  it('changes nothing, and is answered where an answer is waited for', async () => {
    const { h, draft, save, session, base } = await opened();
    await h.switchTo(at('/b'));
    const seen = posts.length;
    await draft(1, described('mine')(START));
    await h.receive({ type: 'place', session, page: { screen: 'signals' } });
    expect([h.unsaved, posts.length]).toEqual([false, seen]);
    await save(1, described('mine')(START));
    await h.receive({ type: 'govern', session, id: 1, base, act: { kind: 'approve', role: 'x' } });
    await h.receive({ type: 'question', session, id: 2, question: { about: 'rights' } });
    expect(posts.slice(seen).map((m) => [m.type, 'session' in m && m.session])).toEqual([['saveFailed', session], ['governed', session], ['answer', session]]);
    expect([places['/a'].saves, places['/b'].saves]).toEqual([0, 0]);
    expect(texts(h.shown?.project)).toEqual(['B', 'B']);
  });

  it('twice changes nothing more: a draft and a save that come again', async () => {
    const { h, draft, save } = await opened();
    const mine = described('mine')(START);
    await draft(1, mine);
    await draft(1, mine);
    await save(1, mine);
    expect(h.unsaved).toBe(false);
    await save(1, mine);
    // Put on top of what is stored now, where it is in already.
    expect([last('saved').revision, texts(places['/a'].stored()?.project)]).toEqual([places['/a'].stored()?.revision, ['mine', 'was']]);
  });
});

describe('the rights', () => {
  it('taken away during the edits: nothing is written, and the edits stay until the right is back', async () => {
    const { h, draft, save } = await opened();
    const mine = described('mine')(START);
    await draft(1, mine);
    places['/a'].access = { edit: false, why: 'Only to read.' };
    places['/a'].tell();
    expect(last('access').readOnly).toBe('Only to read.');
    await save(1, mine);
    expect([places['/a'].saves, h.unsaved]).toEqual([0, true]);
    places['/a'].access = { edit: true };
    places['/a'].tell();
    expect(last('access').readOnly).toBeUndefined();
    await save(1, mine);
    expect([places['/a'].saves, h.unsaved]).toEqual([1, false]);
  });

  it('of a project that was left are not told to the one that is open', async () => {
    const { h } = await opened();
    await h.switchTo(at('/b'));
    const seen = posts.length;
    places['/a'].access = { edit: false, why: 'Only to read.' };
    places['/a'].tell();
    expect(posts).toHaveLength(seen);
  });
});
