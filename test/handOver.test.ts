// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changeSetOf, setToText } from '../src/core/changeSet';
import type { Project } from '../src/core/model/types';
import { toSend } from '../src/core/stored/records';
import { SessionHost } from '../src/extension/session';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { ConflictError, type ProjectRepository } from '../src/storage/repository';
import { HandOver } from '../src/webview/model/handOver';
import { releasable } from './releaseFixture';

/* Issue #388: a change set that does not fit is not used at all. The whole project is asked for, and nothing is lost or called saved until it is there. */

const START = releasable();
const words = (text: string, i = 0) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
const textOf = (p: Project | undefined) => p?.signals.slice(0, 2).map((s) => s.description);
const setOf = (from: Project, to: Project, base = 'v0') => setToText(changeSetOf(toSend(from), toSend(to), base)!);

let stored: { project: Project; number: number };
let told: ToWebview[];
let said: string[];
let kept: Project | undefined;
/** Edits of a project that was left. */
let aside: Project[];
const last = <T extends ToWebview['type']>(type: T) => told.filter((m): m is Extract<ToWebview, { type: T }> => m.type === type).at(-1);

async function opened() {
  stored = { project: words('was')(START), number: 0 };
  [told, said, kept, aside] = [[], [], undefined, []];
  const repository = () => ({
    load: async () => ({ project: stored.project, revision: `v${stored.number}` }),
    save: async (project: Project, base: string) => {
      if (base !== `v${stored.number}`) throw new ConflictError({ project: stored.project, revision: `v${stored.number}` });
      stored = { project, number: stored.number + 1 };
      return `v${stored.number}`;
    },
  }) as ProjectRepository;
  const host = new SessionHost(repository, { post: (m) => told.push(m), ask: async () => undefined, error: (m) => said.push(m), show: () => {}, reopen: () => {} }, { known: 'me', need: async () => 'me' }, undefined,
    { hold: (now) => { kept = now()?.project; }, any: async () => false, find: async () => [], adopt: async () => false, drop: async () => {}, leave: async (u) => { aside.push(u.project); return 'file'; } });
  await host.start({ kind: 'folder', path: '/a' });
  const { session } = last('project')!;
  const say = (m: object) => host.receive({ session, base: 'v0', ...m } as ToHost);
  return { host, session, say, base: stored.project };
}
beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe('the host', () => {
  it('makes the project of a set, with the objects of the stored one', async () => {
    const { host, say, base } = await opened();
    await say({ type: 'draft', version: 1, set: setOf(base, words('mine')(base)) });
    expect([textOf(host.shown!.project), textOf(kept)]).toEqual([['mine', START.signals[1].description], ['mine', START.signals[1].description]]);
    expect(host.shown!.project.signals[1]).toBe(base.signals[1]);
    await say({ type: 'save', version: 1, set: setOf(base, words('mine')(base)) });
    expect([last('saved')?.version, textOf(stored.project)?.[0], host.unsaved]).toEqual([1, 'mine', false]);
  });

  it('asks for the whole of a draft, and holds the one before until then', async () => {
    const { host, say, base, session } = await opened();
    await say({ type: 'draft', version: 1, set: setOf(base, words('one')(base)) });
    // Made on something else than what is stored as v0.
    await say({ type: 'draft', version: 2, set: setOf(words('other')(base), words('two')(base)) });
    expect(last('wanted')).toEqual({ type: 'wanted', session, version: 2, of: 'draft' });
    expect([textOf(kept)?.[0], host.unsaved]).toEqual(['one', true]);
    await say({ type: 'draft', version: 2, project: toSend(words('two')(base)) });
    expect(textOf(kept)?.[0]).toBe('two');
    await host.closed();
    expect(said).toEqual([]);
  });

  it('counts as unsaved while only the edits that it could not use are there', async () => {
    const { host, say, base } = await opened();
    await say({ type: 'draft', version: 1, set: 'nonsense' });
    expect([host.unsaved, kept]).toEqual([true, undefined]);
    await say({ type: 'draft', version: 2 });
    expect(host.unsaved).toBe(false);
    expect(base).toBe(stored.project);
  });

  it('stores nothing of a save or a commit that does not fit, and says nothing of how it went', async () => {
    const { host, say, base } = await opened();
    for (const act of [undefined, 'commit'] as const) {
      told = [];
      await say({ type: 'save', version: 1, act, set: setOf(words('other')(base), words('mine')(base)) });
      expect(told).toMatchObject([{ type: 'wanted', version: 1, of: 'save' }]);
      expect([stored.number, textOf(stored.project)?.[0]]).toEqual([0, 'was']);
    }
    await say({ type: 'save', version: 1, project: toSend(words('mine')(base)) });
    expect([last('saved')?.version, stored.number, textOf(stored.project)?.[0], host.unsaved]).toEqual([1, 1, 'mine', false]);
  });

  it('does not put a set on a revision it does not know', async () => {
    const { say, base } = await opened();
    await say({ type: 'draft', base: 'v7', version: 1, set: setOf(base, words('mine')(base), 'v7') });
    expect([last('wanted')?.version, kept]).toEqual([1, undefined]);
  });

  it('says so when the page closes before the whole has come, and asks about the edits it has', async () => {
    const { host, say, base } = await opened();
    await say({ type: 'draft', version: 1, set: setOf(base, words('one')(base)) });
    await say({ type: 'draft', version: 2, set: 'nonsense' });
    void host.closed();
    expect(said).toEqual([expect.stringMatching(/last edits of .*did not arrive whole/)]);
    expect(textOf(kept)?.[0]).toBe('one');
  });

  it('says that nothing was committed when the page closes before the whole of a commit has come', async () => {
    const { host, say, base } = await opened();
    await say({ type: 'save', version: 0, act: 'commit', set: 'nonsense' });
    await host.closed();
    expect([said, stored.number]).toEqual([[expect.stringMatching(/^Nothing was committed\. It was for/)], 0]);
    expect(base).toBe(stored.project);
  });

  it('says nothing of a commit whose whole has come', async () => {
    const { host, say, base } = await opened();
    await say({ type: 'save', version: 0, act: 'commit', set: 'nonsense' });
    await say({ type: 'save', version: 0, act: 'commit', project: toSend(words('mine')(base)) });
    await host.closed();
    expect([said, stored.number]).toEqual([[], 1]);
  });

  it('still misses the edits of a draft when a commit made on them arrives and is not stored', async () => {
    const { host, say, base } = await opened();
    await say({ type: 'draft', version: 1, set: 'nonsense' });
    stored.number = 5;
    await say({ type: 'save', version: 1, act: 'commit', set: setOf(base, words('mine')(base)) });
    expect([last('conflict')?.version, host.unsaved, kept]).toEqual([1, true, undefined]);
    await host.closed();
    expect(said).toEqual([expect.stringMatching(/did not arrive whole/)]);
  });

  it('keeps the edits of such a draft when their whole comes after another project was opened', async () => {
    const { host, say, base } = await opened();
    await say({ type: 'draft', version: 1, set: 'nonsense' });
    stored.number = 5;
    await say({ type: 'save', version: 1, act: 'commit', set: setOf(base, words('mine')(base)) });
    await host.switchTo({ kind: 'folder', path: '/b' });
    await say({ type: 'draft', version: 1, project: toSend(words('mine')(base)) });
    expect(aside.map((p) => textOf(p)?.[0])).toEqual(['mine']);
    // Once more, as the answer and what the page sends when it leaves can both come.
    await say({ type: 'draft', version: 1, project: toSend(words('mine')(base)) });
    expect(aside).toHaveLength(1);
    await host.closed();
    expect(said.filter((x) => /did not arrive whole/.test(x))).toEqual([]);
  });

  it('drops a draft that comes late, behind a later one', async () => {
    const { say, base } = await opened();
    await say({ type: 'draft', version: 2, set: setOf(base, words('two')(base)) });
    await say({ type: 'draft', version: 1, set: setOf(base, words('one')(base)) });
    expect(textOf(kept)?.[0]).toBe('two');
  });
});

describe('the page', () => {
  const [saved, one, two] = [START, words('one')(START), words('two')(START)];
  const page = () => { const sent: ToHost[] = []; return { sent, over: new HandOver((m) => sent.push(m)) }; };
  const how = (m: ToHost) => (m.type === 'draft' || m.type === 'save' ? [m.type, m.version, m.project ? textOf(m.project as Project)?.[0] : m.set ? 'set' : 'clean'] : [m.type]);
  const now = (version: number, working?: Project, base = 'v0') => ({ session: 1, version, base, working });
  const draft = (version: number, base = 'v0') => ({ type: 'draft' as const, session: 1, version, base });

  it('sends a set, and the whole where nothing is stored', () => {
    const { sent, over } = page();
    over.send(draft(1), one, saved);
    over.send(draft(2), two);
    expect(sent.map(how)).toEqual([['draft', 1, 'set'], ['draft', 2, 'two']]);
  });

  it('answers with what is unsaved now, once, and sends the whole until it rests on another version', () => {
    const { sent, over } = page();
    over.send(draft(1), one, saved);
    over.send(draft(2), two, saved);
    over.wanted('draft', 1, 1, now(2, two), false);
    over.wanted('draft', 1, 2, now(2, two), false);
    over.send(draft(3), one, saved);
    over.send(draft(3, 'v1'), one, saved);
    expect(sent.map(how)).toEqual([['draft', 1, 'set'], ['draft', 2, 'set'], ['draft', 2, 'two'], ['draft', 3, 'one'], ['draft', 3, 'set']]);
  });

  it('sends the same save again, not what was edited since, and only while it waits for the answer', () => {
    const { sent, over } = page();
    over.send({ type: 'save', session: 1, version: 1, base: 'v0', act: 'commit' }, one, saved);
    over.wanted('save', 1, 1, now(2, two), true);
    over.wanted('save', 1, 1, now(2, two), false);
    over.wanted('save', 2, 1, now(2, two), true);
    expect(sent.map(how)).toEqual([['save', 1, 'set'], ['save', 1, 'one']]);
    expect(sent[1]).toMatchObject({ act: 'commit', base: 'v0' });
  });

  it('says that nothing is unsaved when that is so by now', () => {
    const { sent, over } = page();
    over.wanted('draft', 1, 1, now(2), false);
    expect(sent.map(how)).toEqual([['draft', 2, 'clean']]);
  });
});
