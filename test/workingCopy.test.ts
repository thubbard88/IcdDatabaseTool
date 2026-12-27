// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { Project } from '../src/core/model/types';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId, conflictId } from '../src/core/diff';
import * as copy from '../src/webview/model/workingCopy';
import type { State, Step } from '../src/webview/model/workingCopy';
import { cameFrom, offlineWhy, placedIn, withRights } from '../src/webview/model/source';
import { say, sayChanged, sayNotDone, sayStored, unsay } from '../src/webview/model/said';
import { Questions } from '../src/webview/model/questions';
import { releasable } from './releaseFixture';

/* Issue #389: what can become of the working copy, without a page and without a host. */

const described = (text: string, i = 0) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
const texts = (p: Project | undefined) => p?.signals.slice(0, 2).map((s) => s.description);
const START = described('was', 1)(described('was')(releasable()));
const at = (): State => copy.open(START, { session: 3, base: 'v0' }).state;
const edited = (s: State, ...changes: ((p: Project) => Project)[]) => changes.reduce((x, change) => { const how = copy.edit(x, change, {}); if ('refused' in how) throw new Error(how.refused); return how.state; }, s);
const saving = (s: State) => copy.startSave(s, {})!;
const what = (s: Step) => s.effects.map((e) => e.do);
const commit = (done = vi.fn()) => ({ act: 'commit' as const, done, change: (p: Project) => commitChanges(p, pendingChanges(p).map(changeId), { message: 'why', author: 'me', date: '2026-01-02T03:04:05.000Z' }) });
const committing = (s: State, done = vi.fn()) => { const how = copy.startSettling(s, { ...commit(done), seen: s.working }, undefined, {}); if ('refused' in how) throw new Error(how.refused); return how; };

describe('an edit', () => {
  it('is one step of Undo, and one with the edit before when typing goes on', () => {
    const one = edited(at(), described('a'));
    expect([one.version, one.past.length, copy.isDirty(one)]).toEqual([1, 1, true]);
    const typed = copy.edit(one, described('ab'), {}, true) as { state: State };
    expect([typed.state.version, typed.state.past.length]).toEqual([2, 1]);
    const back = copy.undo(typed.state, {}) as { state: State };
    expect([texts(back.state.working), copy.isDirty(back.state), back.state.version]).toEqual([['was', 'was'], false, 3]);
    expect(copy.undo(back.state, {})).toBeUndefined();
  });

  it('that changes nothing gives the same state, also to who may only read', () => {
    const s = at();
    expect(copy.edit(s, (p) => p, { readOnly: 'no' })).toEqual({ state: s });
    expect(copy.edit(s, described('a'), { readOnly: 'no' })).toEqual({ refused: 'no' });
    expect(copy.undo(edited(s, described('a')), { readOnly: 'no' })).toBeUndefined();
  });

  it('is given up as a whole, but not while a save is under way', () => {
    const s = edited(at(), described('a'), described('b', 1));
    expect(copy.discard(saving(s))).toBeUndefined();
    const { state } = copy.discard(s)!;
    expect([state.working, state.past, state.base, state.version]).toEqual([state.saved, [], 'v0', 3]);
  });
});

describe('Undo while a conflict is open', () => {
  const asked = (...mine: ((p: Project) => Project)[]) => copy.arrived(edited(at(), ...mine), { disk: described('theirs')(START), revision: 'v1' }, {}).state;
  const undone = (s: State) => copy.undo(s, {}) as Step;

  it('takes in the stored version when nothing of the edits is left, and does not show the one before as saved', () => {
    const s = asked(described('mine'));
    expect(s.conflict).toBeDefined();
    const { state } = undone(s);
    expect([texts(state.working), texts(state.saved), state.base, state.conflict, copy.isDirty(state), state.past]).toEqual([['theirs', 'was'], ['theirs', 'was'], 'v1', undefined, false, []]);
    expect(state.version).toBeGreaterThan(s.version);
  });

  it('puts the edits that are left on the stored version when none of them is in conflict', () => {
    const { state } = undone(asked(described('other', 1), described('mine')));
    expect([texts(state.working), state.base, state.conflict, copy.isDirty(state)]).toEqual([['theirs', 'other'], 'v1', undefined, true]);
  });

  it('goes on asking while something is in conflict', () => {
    const { state } = undone(asked(described('mine'), described('other', 1)));
    expect([texts(state.working), state.base, copy.clashes(state).length]).toEqual([['mine', 'was'], 'v0', 1]);
  });
});

describe('a save', () => {
  it('starts only when there is something to store, and nothing in its way', () => {
    const s = edited(at(), described('a'));
    expect(copy.startSave(at(), {})).toBeUndefined();
    expect(copy.startSave(saving(s), {})).toBeUndefined();
    expect(copy.startSave({ ...s, unchecked: true }, {})).toBeUndefined();
    expect(copy.startSave({ ...s, conflict: { disk: START, revision: 'x' } }, {})).toBeUndefined();
    expect(copy.startSave(s, { readOnly: 'no' })).toBeUndefined();
    const bad = copy.startSave(edited(s, (p) => ({ ...p, signals: p.signals.map((x, i) => (i ? x : { ...x, latencyMs: NaN })) })), {})!;
    expect([bad.saving, bad.failed]).toEqual([undefined, expect.stringMatching(/latencyMs is NaN/)]);
  });

  it('counts only the answer for its own version', () => {
    const s = saving(edited(at(), described('a')));
    expect([copy.isAwaited(s, 1), copy.isAwaited(s, 0), copy.isAwaited(copy.failed(s, 'x', false, {}).state, 1)]).toEqual([true, false, false]);
  });

  it('that is confirmed leaves later edits, and Undo back to what was stored', () => {
    const s = edited(saving(edited(at(), described('mine'))), described('later', 1), described('last', 1));
    const { state, effects, then } = copy.confirmed(s, { revision: 'v1', lastChanged: { 'signals/x': { by: 'me', at: 'now' } } });
    expect([state.base, state.saving, texts(state.saved), texts(state.working), state.past.map(texts)]).toEqual(['v1', undefined, ['mine', 'was'], ['mine', 'last'], [['mine', 'was'], ['mine', 'later']]]);
    expect([state.saved, state.working, ...state.past].map((p) => p.lastChanged)).toEqual(Array(4).fill({ 'signals/x': { by: 'me', at: 'now' } }));
    expect([effects.map((e) => e.do), then]).toEqual([['savedAs'], undefined]);
  });

  it('that is confirmed after everything was taken back leaves that as an edit', () => {
    const s = (copy.undo(saving(edited(at(), described('mine'))), {}) as { state: State }).state;
    const { state } = copy.confirmed(s, { revision: 'v1' });
    expect([copy.isDirty(state), texts(state.saved), texts(state.working), state.past.map(texts)]).toEqual([true, ['mine', 'was'], ['was', 'was'], [['mine', 'was']]]);
  });

  it('that failed changes no edit, and is not called done when that is not known', () => {
    const s = edited(at(), described('mine'));
    const { state, effects } = copy.failed(saving(s), 'disk full', undefined, {});
    expect(state).toEqual({ ...s, saving: undefined, waiting: undefined, failed: 'disk full' });
    expect(effects).toEqual([]);
    for (const [unsure, text] of [[undefined, /^Nothing was committed\. lost$/], [true, /^It is not known whether the commit was stored\. lost Look for it in the history/]] as const) {
      const done = vi.fn();
      const how = copy.failed(committing(s, done).state, 'lost', unsure, {});
      expect([how.state.failed, how.state.working]).toEqual([undefined, s.working]);
      expect(what(how)).toEqual(['sayNotDone', 'answer']);
      expect(how.effects[1]).toMatchObject({ how: { ok: false, why: expect.stringMatching(text) } });
    }
  });

  it('is not made of a project that nobody looked at, nor while something is in its way', () => {
    const s = edited(at(), described('mine'));
    const ask = (x: State, about = {}, offline?: string, act: 'commit' | 'release' = 'commit') => copy.startSettling(x, { ...commit(), act, seen: s.working }, offline, about);
    expect(ask(edited(s, described('more')))).toMatchObject({ refused: expect.stringMatching(/changed just now/) });
    expect(ask(saving(s))).toMatchObject({ refused: expect.stringMatching(/A save is under way/) });
    expect(ask(s, { readOnly: 'no' })).toEqual({ refused: 'no' });
    expect(ask(s, {}, 'away', 'release')).toEqual({ refused: 'away' });
    expect(ask(s, {}, 'away')).toHaveProperty('made');
  });

  it('of a commit puts the commit under the edits made since, and holds none before it is confirmed', () => {
    const s = edited(at(), described('mine'));
    const { state: sent, made } = committing(s);
    expect([made.history.length, sent.working.history.length]).toEqual([START.history.length + 1, START.history.length]);
    const { state, effects } = copy.confirmed(edited(sent, described('later', 1)), { revision: 'v1' });
    expect([state.working.history.length, texts(state.working), copy.isDirty(state)]).toEqual([made.history.length, ['mine', 'later'], true]);
    expect(effects).toMatchObject([{ do: 'answer', how: { ok: true, project: state.working } }]);
  });
});

describe('what others store', () => {
  const theirs = { disk: described('theirs', 1)(START), revision: 'v1' };

  it('waits while a save is under way, and is looked at after its answer, whatever that is', () => {
    const { state } = copy.arrived(saving(edited(at(), described('mine'))), theirs, {});
    expect([state.waiting, texts(state.working)]).toEqual([theirs, ['mine', 'was']]);
    expect(copy.confirmed(state, { revision: 'v2' }).then).toEqual(theirs);
    // The save itself, seen by the watch, and what it went over.
    expect(copy.confirmed(state, { revision: 'v1' }).then).toBeUndefined();
    expect(copy.confirmed(state, { revision: 'v2', over: ['v1'] }).then).toBeUndefined();
    const { state: after } = copy.failed(state, 'disk full', undefined, {});
    expect([after.waiting, after.base, after.failed, texts(after.working)]).toEqual([undefined, 'v1', 'disk full', ['mine', 'theirs']]);
  });

  it('goes under the edits, and is not mistaken for them', () => {
    const { state, effects } = copy.takeIn(edited(at(), described('mine')), theirs, {});
    expect([state.base, texts(state.saved), texts(state.working), state.past.map(texts)]).toEqual(['v1', ['was', 'theirs'], ['mine', 'theirs'], [['was', 'theirs']]]);
    expect(effects).toMatchObject([{ do: 'sayChanged', text: expect.stringMatching(/Those changes were added to yours/) }]);
  });

  it('is the same as the edits when a save was stored that nobody knew of', () => {
    const { state, effects } = copy.takeIn(edited(at(), described('mine')), { disk: described('mine')(START), revision: 'v1' }, {});
    expect([copy.isDirty(state), state.past, state.base]).toEqual([false, [], 'v1']);
    expect(effects).toMatchObject([{ text: expect.stringMatching(/hold every edit that you had here/) }]);
  });

  it('of the same value is a conflict: the edits rest on what they did until somebody has chosen', () => {
    const disk = described('theirs')(START);
    const { state, effects } = copy.overtaken(saving(edited(at(), described('mine'))), { disk, revision: 'v1' }, {});
    expect([state.base, state.saving, texts(state.working), copy.clashes(state).length]).toEqual(['v0', undefined, ['mine', 'was'], 1]);
    expect(effects).toEqual([{ do: 'sayNotDone', text: 'Nothing was saved. Settle the conflicts below, and then save again.' }]);
    expect(copy.resolved(state, {})).toBeUndefined();
    const id = conflictId(copy.clashes(state)[0]);
    const [mine, others] = (['local', 'disk'] as const).map((x) => copy.resolved(state, { [id]: x })!.state);
    expect([mine.base, texts(mine.working), copy.isDirty(mine), mine.conflict]).toEqual(['v1', ['mine', 'was'], true, undefined]);
    expect([others.base, texts(others.working), copy.isDirty(others)]).toEqual(['v1', ['theirs', 'was'], false]);
    // Giving up the edits is taking what is stored.
    const { state: given } = copy.discard(state)!;
    expect([given.base, texts(given.working)]).toEqual(['v1', ['theirs', 'was']]);
  });

  it('is nothing any more: the edits stay, and there is something to save', () => {
    const { state } = copy.gone(saving(edited(at(), described('mine'))), 'empty');
    expect([state.base, copy.isDirty(state), texts(state.working), state.failed]).toEqual(['empty', true, ['mine', 'was'], expect.stringMatching(/Save again/)]);
    expect(copy.isDirty(copy.gone(at(), 'empty').state)).toBe(true);
  });

  it('is only an approval: every step of Undo stays, and nothing is said', () => {
    const s = edited(at(), described('mine'), described('more', 1));
    const disk = { ...START, approvalRecords: [{ role: 'Systems', name: 'Ann', date: '2026-01-02T03:04:05.000Z' }] } as unknown as Project;
    const { state, effects } = copy.takeIn(s, { disk, revision: 'v1' }, { governed: {} });
    expect([state.base, state.past.length, effects, state.past[0]]).toEqual(['v1', 2, [], state.saved]);
    expect([state.saved, state.working, ...state.past].every((p) => p.approvalRecords?.length === 1)).toBe(true);
  });
});

describe('a save that went on top of others', () => {
  const answer = (project: Project, more: Partial<NonNullable<copy.Answer['onTop']>> = {}): copy.Answer => ({ revision: 'v2', over: ['v1'], onTop: { sent: 'sent-1', project, notes: ['One note.', 'Another.'], others: { by: ['Ben'], what: '1 signal', first: 'signals/x' }, ...more } });
  const mine = edited(at(), described('mine'));

  it('shows what is stored, with nothing to save or to undo, and one line for each thing', () => {
    const both = described('theirs', 1)(mine.working);
    const { state, effects } = copy.confirmed(saving(mine), answer(both));
    expect([state.base, texts(state.saved), copy.isDirty(state), state.saving, state.past, copy.undo(state, {})]).toEqual(['v2', ['mine', 'theirs'], false, undefined, [], undefined]);
    expect(effects).toEqual([{ do: 'sayStored', see: 'signals/x', lines: ['Saved. Ben stored changes meanwhile: 1 signal. They are in your project now.', 'One note.', 'Another.'] }]);
  });

  it('keeps what was typed meanwhile, and Undo goes back to what is stored', () => {
    const later = edited(saving(mine), described('typed'), described('typed more'));
    const both = described('theirs', 1)(mine.working);
    const { state } = copy.confirmed(later, answer(both));
    expect([state.base, texts(state.working), copy.isDirty(state), state.past.length]).toEqual(['v2', ['typed more', 'theirs'], true, 1]);
    const back = copy.undo(state, {}) as { state: State };
    expect([texts(back.state.working), copy.isDirty(back.state)]).toEqual([['mine', 'theirs'], false]);
  });

  it('leaves what was taken back during it as an edit, although it is stored now', () => {
    const back = copy.undo(saving(mine), {}) as { state: State };
    const { state } = copy.confirmed(back.state, answer(described('theirs', 1)(mine.working)));
    expect([texts(state.saved), texts(state.working), copy.isDirty(state)]).toEqual([['mine', 'theirs'], ['was', 'theirs'], true]);
  });

  it('asks where that clashes with theirs: the edits rest on what was sent until somebody has chosen', () => {
    const later = edited(saving(mine), described('typed', 1));
    const both = described('theirs', 1)(mine.working);
    const { state, effects } = copy.confirmed(later, answer(both));
    expect([state.base, texts(state.saved), texts(state.conflict?.disk), state.conflict?.revision, texts(state.working)]).toEqual(['sent-1', ['mine', 'was'], ['mine', 'theirs'], 'v2', ['mine', 'typed']]);
    expect(effects).toEqual([expect.objectContaining({ do: 'sayStored', lines: expect.arrayContaining([expect.stringMatching(/not saved yet, and clashes/)]) })]);
  });

  it('looks after that at what came in meanwhile, but not at what is under it', () => {
    const both = described('theirs', 1)(mine.working);
    const wait = (revision: string) => copy.arrived(saving(mine), { disk: START, revision }, {}).state;
    expect([copy.confirmed(wait('v1'), answer(both)).then, copy.confirmed(wait('v2'), answer(both)).then, copy.confirmed(wait('v3'), answer(both)).then?.revision]).toEqual([undefined, undefined, 'v3']);
  });
});

describe('an act of the server', () => {
  const asked = (s: State, done = vi.fn()): State => ({ ...s, governing: { id: 7, done } });
  it('counts only the answer that is waited for, once', () => {
    const s = asked(at());
    expect(copy.acted(s, 6, undefined, undefined, {})).toBeUndefined();
    const { state } = copy.acted(s, 7, undefined, undefined, {})!;
    expect(copy.acted(state, 7, undefined, undefined, {})).toBeUndefined();
  });
  it('puts what it made under the edits, and keeps their steps', () => {
    const s = asked(edited(at(), described('mine')));
    const { state, effects } = copy.acted(s, 7, { disk: { ...START, nextRelease: '9.9' }, revision: 'v1' }, undefined, {})!;
    expect([state.base, state.working.nextRelease, texts(state.working), state.past]).toEqual(['v1', '9.9', ['mine', 'was'], [state.saved]]);
    expect(effects).toMatchObject([{ do: 'answerAct', why: undefined }]);
  });
  it('that was refused takes in what came with it, and says so in the bar', () => {
    const s = asked(at());
    expect(copy.acted(s, 7, { disk: described('theirs')(START), revision: 'v1' }, 'no', {})).toMatchObject({ state: { base: 'v1' }, effects: [{ do: 'answerAct', why: 'no', inBar: 'always' }] });
    expect(copy.acted(s, 7, undefined, 'no', {})).toMatchObject({ state: { base: 'v0' }, effects: [{ do: 'answerAct', why: 'no', inBar: 'if not shown' }] });
    expect(copy.actBlocked(s)).toMatch(/A save is under way/);
  });
});

describe('the end of an opening', () => {
  it('answers whoever still waits, and leaves nothing that would wait for ever', () => {
    const s = edited(at(), described('mine'));
    const act: State = { ...s, governing: { id: 1, done: vi.fn() } };
    expect(copy.abandoned(undefined)).toEqual([]);
    expect(copy.abandoned(saving(s))).toEqual([]);
    expect(copy.abandoned(committing(s).state)).toMatchObject([{ do: 'answer', how: { ok: false } }]);
    expect(copy.abandoned(act)).toMatchObject([{ do: 'answerAct', why: expect.any(String) }]);
    const cut = copy.cutOff(committing(s).state);
    expect([copy.isBusy(cut.state), cut.state.working, what(cut)]).toEqual([false, s.working, ['say', 'answer']]);
    expect([copy.isBusy(copy.cutOff(act).state), what(copy.cutOff(act)), copy.cutOff(s).state]).toEqual([false, ['answerAct'], s]);
  });

  it('in a first place keeps what was edited since, but not what was given up', () => {
    const s = edited(at(), described('mine'));
    const stored = { ...s.working };
    expect(copy.isDirty(copy.placed(s, 1, stored, 'v1'))).toBe(false);
    const later = copy.placed(edited(s, described('later', 1)), 1, stored, 'v1');
    expect([texts(later.working), later.past, later.base]).toEqual([['mine', 'later'], [stored], 'v1']);
    expect(copy.isDirty(copy.placed(copy.discard(s)!.state, 1, stored, 'v1'))).toBe(false);
  });

  it('puts back edits as one unsaved step', () => {
    const s = copy.restored(at(), described('mine')(START));
    expect([copy.isDirty(s), s.past, s.version]).toEqual([true, [s.saved], 1]);
  });
});

describe('where the project came from', () => {
  it('is what the host said last, and a new opening knows of no trouble', () => {
    const src = cameFrom({ folder: '/a', kind: 'folder', user: 'me', readOnly: 'no' }, true);
    const away = { ...src, trouble: { offline: true, message: 'away' } };
    expect([offlineWhy(src), offlineWhy(away), offlineWhy({ ...src, trouble: { offline: false, message: 'damaged' } })]).toEqual([undefined, expect.stringContaining('away'), undefined]);
    expect(withRights({ ...away, governed: {} as never }, {})).toEqual({ ...away, readOnly: undefined });
    expect(placedIn({ stored: false, user: 'me' }, { folder: '/b' })).toMatchObject({ folder: '/b', stored: true, user: 'me' });
    expect(cameFrom({ folder: '/a' }, true).trouble).toBeUndefined();
  });
});

describe('what the bar says', () => {
  it('of a save on top of others has its link only for as long as it is there', () => {
    const s = sayStored({}, ['One.', 'Two.'], 'signals/x');
    expect(s).toEqual({ notice: 'One.\nTwo.', see: { record: 'signals/x' } });
    for (const next of [say(s, 'other'), sayChanged(s, 'other'), sayNotDone(s, 'other'), unsay(s, s.notice)]) expect(next.see).toBeUndefined();
  });

  it('keeps in front that something was not made, until the next try', () => {
    let s = sayNotDone(say({}, 'before'), 'Nothing was committed.');
    expect(s.notice).toBe('Nothing was committed. before');
    s = sayChanged(s, 'The stored files changed.');
    expect(s.notice).toBe('Nothing was committed. The stored files changed.');
    s = sayChanged(say(s, undefined), 'Again.');
    expect(s.notice).toBe('Again.');
    expect([unsay(s, 'Again.').notice, unsay(s, 'other').notice]).toEqual([undefined, 'Again.']);
  });
});

describe('questions', () => {
  it('are answered once, by their number, or given up together', async () => {
    const q = new Questions();
    const ids: number[] = [];
    const [a, b, c] = [1, 2, 3].map(() => q.ask<string>((id) => ids.push(id)));
    q.answered(ids[1], { answer: 'b' }, undefined);
    q.answered(ids[1], undefined, 'late');
    q.answered(ids[0], undefined, 'no');
    q.giveUp('gone');
    q.answered(ids[2], { answer: 'late' }, undefined);
    expect(await Promise.allSettled([a, b, c])).toMatchObject([{ reason: { message: 'no' } }, { value: 'b' }, { reason: { message: 'gone' } }]);
    expect(new Set([...ids, q.number()]).size).toBe(4);
  });
});

describe('what others stored, coming in under edits before Save is pressed', () => {
  // The watch brings it within moments, so this is the usual way, and the save after it asks nothing any more.
  const signal = (id: string, name: string) => (p: Project): Project => ({ ...p, signals: [...p.signals, { id, name, type: 'float' }] });
  const field = (x: object) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, ...x })) });
  const said = (mine: (p: Project) => Project, theirs: (p: Project) => Project) => { const { state, effects } = copy.arrived(edited(at(), mine), { disk: theirs(START), revision: 'v1' }, {}); return { state, text: effects.map((e) => ('text' in e ? e.text : '')).join(' ') }; };

  it('says that two things have one name now, as a save would', () => {
    const { state, text } = said(signal('ICD-SIG-777771', '[Same]'), signal('ICD-SIG-777772', '[Same]'));
    expect(copy.isDirty(state)).toBe(true);
    expect(text).toMatch(/Those changes were added to yours\. .*Two signals are called \[Same\] now: one is yours/);
    expect(text).not.toMatch(/nothing overlapped/);
  });
  it('names a record that both edited, as two fields can belong together', () => {
    const { text } = said(field({ unit: 'km/h' }), field({ max: 99 }));
    expect(text).toMatch(/You and someone else both edited the signal .+\. Both edits are kept: yours of unit, and the one by someone else of maximum\./);
    expect(text).not.toMatch(/nothing overlapped/);
  });
  it('says so after a question was answered, too', () => {
    const { state } = said((p) => signal('ICD-SIG-777771', '[Same]')(described('mine')(p)), (p) => signal('ICD-SIG-777772', '[Same]')(described('theirs')(p)));
    const done = copy.resolved(state, Object.fromEntries(copy.clashes(state).map((c) => [conflictId(c), 'local' as const])))!;
    expect(done.effects).toMatchObject([{ do: 'say', text: expect.stringMatching(/Two signals are called \[Same\] now/) }]);
  });
  it('does not say that the stored version holds an edit that had no place any more', () => {
    const rig = { ...START, targets: [{ id: 'ICD-TGT-777777', name: 'Rig', key: 'rig', kind: 'software' as const }] };
    const mine = edited(copy.open(rig, { session: 3, base: 'v0' }).state, (p) => ({ ...p, symbolLists: [{ id: 'ICD-TGT-777777', source: 'a.map', symbols: [{ name: 'a' }] }] } as unknown as Project));
    const { targets: _gone, ...without } = rig;
    const step = copy.overtaken(saving(mine), { disk: without, revision: 'v1' }, {}, ['The list of names of Rig is not kept, because the endpoint was deleted at the same time.']);
    const text = step.effects.map((e) => ('text' in e ? e.text : '')).join(' ');
    expect(text).toMatch(/Nothing is left of your edits to save\. .*not kept, because the endpoint was deleted/);
    expect(text).not.toMatch(/holds? every edit/);
  });
});
