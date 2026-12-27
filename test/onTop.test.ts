// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import { othersWork, othersWorkText } from '../src/core/othersWork';
import type { Project } from '../src/core/model/types';
import { rename } from '../src/core/rename';
import { settled } from '../src/core/stored/names';
import { keptDesign, received, withDesign } from '../src/core/stored/records';
import { SessionHost } from '../src/extension/session';
import type { UnsavedEdits } from '../src/extension/unsavedEdits';
import type { ToWebview } from '../src/storage/messages';
import { putTogether } from '../src/webview/model/handOver';
import { held, played, type Played } from './playedStorage';
import { releasable } from './releaseFixture';

/* Issue #388: a save that goes on top of what others stored meanwhile, as the host does it. The page beside it is in twoEdits and twoPlayed. */

const described = (text: string, i = 0) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
const texts = (p: Project | undefined) => p?.signals.slice(0, 3).map((s) => s.description);
const START = settled([0, 1, 2].reduce((p, i) => described('was', i)(p), releasable()));
const id = (i: number) => START.signals[i].id;

let place: Played;
let posts: ToWebview[];
let asked: string[];
let answer: string | undefined;
let h: SessionHost;
let session: number;
const last = <T extends ToWebview['type']>(type: T) => posts.filter((m): m is Extract<ToWebview, { type: T }> => m.type === type).pop()!;
const draft = (version: number, project: Project, base = 'v0') => h.receive({ type: 'draft', session, version, base, project });
const save = (version: number, project: Project, base = 'v0', act?: 'commit') => h.receive({ type: 'save', session, version, base, project, ...(act ? { act } : {}) } as Parameters<SessionHost['receive']>[0]);

beforeEach(async () => {
  [place, posts, asked, answer] = [played(START), [], [], undefined];
  h = new SessionHost(() => place.open(), { post: (m) => posts.push(m), ask: async (m) => { asked.push(m); return answer; }, error: () => {}, show: () => {}, reopen: () => {} }, { known: 'Ann', need: async () => 'Ann' });
  await h.start({ kind: 'folder', path: '/a' });
  session = last('project').session;
});

describe('a save on top of what others stored', () => {
  it('is stored at once, and the page gets what differs from what it sent', async () => {
    place.put({ ...described('theirs', 1)(START), lastChanged: { [`signals/${id(1)}`]: { by: 'Ben', at: '2026-01-15T09:30:00.000Z' } } });
    const mine = described('mine')(START);
    await save(1, mine);
    const m = last('saved');
    expect([texts(place.stored()!.project), h.unsaved, m.revision, m.over, m.stored]).toEqual([['mine', 'theirs', 'was'], false, 'v2', ['v1'], undefined]);
    expect(m.onTop).toMatchObject({ notes: [], others: { by: ['Ben'], what: '1 signal', first: `signals/${id(1)}` } });
    expect(m.onTop!.set!.length).toBeLessThan(2000);
    expect(putTogether(mine, m.onTop!, m.lastChanged)).toEqual(received(place.stored()!.project));
  });

  it('marks what differs from what is stored, by who saves, and takes no mark of the page', async () => {
    place.put({ ...described('theirs', 1)(START), lastChanged: { [`signals/${id(1)}`]: { by: 'Ben', at: '2026-01-15T09:30:00.000Z' } } });
    await save(1, { ...described('mine')(START), lastChanged: { [`signals/${id(1)}`]: { by: 'Nobody', at: '2020-01-01T00:00:00.000Z' }, [`signals/${id(2)}`]: { by: 'Nobody', at: '2020-01-01T00:00:00.000Z' } } });
    const marks = place.stored()!.project.lastChanged!;
    expect([0, 1, 2].map((i) => marks[`signals/${id(i)}`]?.by)).toEqual(['Ann', 'Ben', undefined]);
    expect(last('saved').lastChanged).toEqual(marks);
  });

  it('names a record that both edited', async () => {
    place.put(described('theirs')(START));
    await save(1, { ...START, signals: START.signals.map((s, i) => (i ? s : { ...s, owner: 'Ann' })) });
    expect(last('saved').onTop!.notes).toEqual([expect.stringMatching(/^You and someone else both edited the signal .+: yours of .*owner.*description\.$/i)]);
  });

  it('is told once more with the whole project when the page cannot use it, and only for that save', async () => {
    place.put(described('theirs', 1)(START));
    await save(1, described('mine')(START));
    const n = posts.length;
    await h.receive({ type: 'wanted', session, version: 9 });
    expect(posts).toHaveLength(n);
    await h.receive({ type: 'wanted', session, version: 1 });
    const m = last('saved');
    expect([posts.length, m.onTop!.set, texts(m.onTop!.project as unknown as Project)]).toEqual([n + 1, undefined, ['mine', 'theirs', 'was']]);
  });

  it('asks of the same value, and of what does not fit, and stores nothing', async () => {
    place.put(described('theirs')(START));
    await save(1, described('mine')(START));
    expect([last('conflict').why, texts(place.stored()!.project), h.unsaved]).toEqual([undefined, ['theirs', 'was', 'was'], true]);

    place.put(settled(rename(START, 'devices', START.devices[0].name ?? START.devices[0].id, 'SAME')));
    const there = place.stored();
    await save(2, settled(rename(START, 'devices', START.devices[1].name ?? START.devices[1].id, 'SAME')));
    expect(last('conflict').why).toEqual([expect.stringMatching(/^Two LRUs are called SAME now/)]);
    expect(place.stored()).toEqual(there);
  });

  it('holds a commit, or a decision, against the very project that was seen', async () => {
    place.put(described('theirs', 1)(START));
    const mine = described('mine')(START);
    await save(1, commitChanges(mine, pendingChanges(mine).map(changeId), { message: 'why', author: 'Ann', date: '2026-01-02T03:04:05.000Z' }), 'v0', 'commit');
    expect([last('conflict').revision, posts.some((m) => m.type === 'saved')]).toEqual(['v1', false]);
    await save(2, { ...mine, dispositions: [...(mine.dispositions ?? []), { check: 'x', item: id(0), by: 'Ann', at: '2026-01-02T03:04:05.000Z', why: 'fine' }] } as unknown as Project);
    expect([posts.some((m) => m.type === 'saved'), texts(place.stored()!.project)]).toEqual([false, ['was', 'theirs', 'was']]);
  });

  it('asks a person before storage is asked for anything', async () => {
    place.put(described('theirs', 1)(START));
    await save(1, withDesign(START, { ...keptDesign(START), devices: keptDesign(START).devices.map((d, i) => (i ? d : { ...d, interfaceRevision: 'ICD-IFC-9999-R9' })) }));
    expect([asked.length, place.saves, texts(place.stored()!.project)]).toEqual([1, 0, ['was', 'theirs', 'was']]);
  });
});

describe('edits made while such a save was running', () => {
  /** The first save goes on top of theirs, with a later edit told meanwhile. */
  const crossed = async () => {
    place.put(described('theirs', 1)(START));
    const slow = held();
    place.before = slow.wait;
    const mine = described('mine')(START);
    await draft(1, mine);
    const saving = save(1, mine);
    await slow.reached;
    await draft(2, described('later', 2)(mine));
    place.before = undefined;
    slow.go();
    await saving;
    return mine;
  };

  it('rest on what was sent until the page has put them together, also when it is gone', async () => {
    await crossed();
    expect(h.unsaved).toBe(true);
    answer = 'Save';
    await h.closed();
    expect([asked, texts(place.stored()!.project)]).toEqual([[expect.stringMatching(/closed with unsaved changes/)], ['mine', 'theirs', 'later']]);
  });

  it('are taken when the page still says them of what it sent', async () => {
    const mine = await crossed();
    await save(3, described('later', 2)(mine), last('saved').onTop!.sent);
    expect([texts(place.stored()!.project), h.unsaved, last('saved').version]).toEqual([['mine', 'theirs', 'later'], false, 3]);
  });
});

describe('what the watch tells while a save goes on top of others', () => {
  const saveWhile = async (before: () => void) => { place.before = () => { place.before = undefined; before(); }; await save(1, described('mine')(START)); };

  it('is not told again when it is under the save', async () => {
    await saveWhile(() => { place.put(described('first', 1)(START)); place.tell(); place.put(described('second', 1)(START)); });
    expect(posts.map((m) => m.type).filter((t) => t !== 'access')).toEqual(['project', 'project', 'saved']);
    expect(last('saved').over).toEqual(expect.arrayContaining(['v1', 'v2']));
    expect(texts(place.stored()!.project)).toEqual(['mine', 'second', 'was']);
  });

  it('is told after the answer when it is newer', async () => {
    place.put(described('first', 1)(START));
    place.after = () => { place.after = undefined; place.put(described('newer', 2)(place.stored()!.project)); place.tell(); };
    await save(1, described('mine')(START));
    const order = posts.map((m) => m.type).filter((t) => t !== 'access');
    expect(order.slice(order.lastIndexOf('saved'))).toContain(order.at(-1));
    const seen = posts.filter((m) => m.type === 'project').map((m) => texts(m.project as unknown as Project));
    expect(seen.at(-1)).toEqual(['mine', 'first', 'newer']);
    expect(last('saved').over).not.toContain(place.stored()!.revision);
  });
});

describe('what is said of others', () => {
  const by = (who: string, i: number) => ({ [`signals/${id(i)}`]: { by: who, at: '2026-01-15T09:30:00.000Z' } });
  it('names them, and counts what people count', () => {
    const theirs = { ...described('b', 1)(described('a')(START)), devices: START.devices.map((d, i) => (i ? d : { ...d, title: 'new' })), lastChanged: { ...by('Ben', 0), ...by('Cleo', 1) } };
    const work = othersWork(START, theirs);
    expect(work).toMatchObject({ by: ['Ben', 'Cleo'], what: '2 signals, 1 LRU' });
    expect(othersWorkText(work)).toBe('Ben and Cleo stored changes meanwhile: 2 signals, 1 LRU.');
  });
  it('is somebody else when nobody is known, and counts nothing that it cannot name', () => {
    expect(othersWorkText(othersWork(START, described('a')(START)))).toBe('Someone else stored changes meanwhile: 1 signal.');
    expect(othersWork(START, START)).toEqual({ by: [], what: '' });
    expect(othersWorkText({ by: [], what: '' })).toBe('Someone else stored changes meanwhile.');
  });
  it('has the commits, with their authors', () => {
    const p = described('a')(START);
    const work = othersWork(p, commitChanges(p, pendingChanges(p).map(changeId), { message: 'why', author: 'Dana', date: '2026-01-02T03:04:05.000Z' }));
    expect([work.by, work.what]).toEqual([['Dana'], expect.stringContaining('1 commit')]);
  });
});

describe('others who go back to the version from before a commit, while its answer is on the way', () => {
  const rests = () => (h as unknown as { edits: UnsavedEdits }).edits.now.draft;
  const committed = async () => {
    const mine = described('mine')(START);
    await save(1, commitChanges(mine, pendingChanges(mine).map(changeId), { message: 'why', author: 'Ann', date: '2026-01-02T03:04:05.000Z' }), 'v0', 'commit');
    return last('saved').no!;
  };
  // Course 30754 of the played workbench. A folder gives the same content the same revision, so the page rests on v0 again.
  it('do not get the commit back under later edits, once the page has heard of it', async () => {
    const no = await committed();
    const later = described('later', 2)(START);
    await h.receive({ type: 'draft', session, version: 2, base: 'v0', heard: no, project: later });
    expect([rests()!.base, rests()!.project.history.length, texts(rests()!.project)]).toEqual(['v0', START.history.length, ['was', 'was', 'later']]);
  });
  it('are not thought of before that: the edits go under what was committed', async () => {
    await committed();
    await draft(2, described('later', 2)(described('mine')(START)));
    expect([rests()!.base, rests()!.project.history.length]).toEqual(['v1', START.history.length + 1]);
  });
});
