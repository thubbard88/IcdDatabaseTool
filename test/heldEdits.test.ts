// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Project } from '../src/core/model/types';
import { cleaned, dealtWith, doneWith, drafted, firstPlace, goingBack, heardLater, isDone, leftOf, movedOn, offered, overAct, overDone, pageClosed, pageStarted, pendingOf, putBack, saved, savedAlone, settledOn, takenUp, toKeep, unheard, waiting, type Draft, type Held } from '../src/extension/heldEdits';
import { alsoKnown, isShown, madeOn, NOTHING_KNOWN, nowStored, refusedFor, rightsAfter, standingNow, troubleOf, wentTo, type Session } from '../src/extension/openProject';
import { failureOf, refusedMessage, savedMessage } from '../src/extension/outcome';
import { onTopOfApproval } from '../src/extension/storing';
import { UnsavedEdits } from '../src/extension/unsavedEdits';
import { ConflictError, UnreachableError, unsure } from '../src/storage/repository';
import { releasable } from './releaseFixture';

/* Issue #389: what can become of the unsaved edits, and of what is known of a project, without a page, storage or an editor. */

const START = releasable();
const described = (text: string, i = 0) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description: text } : s)) });
const session = (id = 1): Session => ({ id, known: NOTHING_KNOWN, rights: {} });
const [A, B] = [session(1), session(2)];
const draft = (version: number, project = described(`edit ${version}`)(START), s = A, base = 'v0'): Draft => ({ session: s, version, base, project });
const stored = (given: Project, marks?: Project['lastChanged']) => ({ given, revision: 'v1', project: { ...given, ...(marks ? { lastChanged: marks } : {}) }, made: false });

describe('what the page says of its edits', () => {
  it('counts, but a version that is behind takes nothing away', () => {
    const h = drafted({}, draft(2));
    expect(cleaned(h, A, 1)).toBe(h);
    expect(cleaned(h, B, 5)).toBe(h);
    expect(cleaned(h, A, 2).draft).toBeUndefined();
    expect(offered(h, draft(1)).draft?.version).toBe(2);
    expect(offered(h, draft(3)).draft?.version).toBe(3);
  });
});

describe('a save that is confirmed', () => {
  it('takes away the edits up to its version, and puts later ones on what it stored', () => {
    const mine = described('mine')(START);
    const marks = { x: { by: 'me', at: 'now' } };
    expect(saved(drafted({}, draft(1, mine)), A, 1, stored(mine))).toEqual({});
    const { draft: later } = saved(drafted({}, draft(2, described('later', 1)(mine))), A, 1, stored(mine, marks));
    expect([later?.base, later?.version, later?.project.lastChanged, later?.project.signals[1].description]).toEqual(['v1', 2, marks, 'later']);
  });
  it('with others under it leaves later edits on what was sent, wherever they are: the page puts them together', () => {
    const mine = described('mine')(START);
    const now = { ...stored(mine), project: described('theirs', 1)(mine), revision: 'v2', sent: 'sent-1' };
    const later = draft(2, described('later', 2)(mine));
    expect(saved(drafted({}, draft(1, mine)), A, 1, now)).toEqual({});
    expect(saved(drafted({}, later), A, 1, now).draft).toEqual({ ...later, base: 'sent-1' });
    expect(saved(pageClosed(drafted({}, later)), A, 1, now)).toMatchObject({ leaving: { base: 'sent-1' } });
  });
  it('is nothing to the edits of another opening', () => {
    const h: Held = { draft: draft(1, undefined, B), restoring: draft(1, undefined, B) };
    expect(saved(h, A, 9, stored(START))).toMatchObject(h);
  });
  it('counts for those that wait for a page as well: it reads the project after the save', () => {
    expect(saved({ restoring: draft(1) }, A, 1, stored(START)).restoring).toBeUndefined();
    expect(saved({ restoring: draft(2) }, A, 1, stored(START)).restoring?.base).toBe('v1');
  });
  it('counts after closing too', () => {
    const h = pageClosed(drafted({}, draft(1)));
    expect(toKeep(saved(h, A, 1, stored(START)))).toBeUndefined();
  });
  it('without the page takes the same edits away wherever they are', () => {
    const d = draft(1);
    expect(savedAlone({ draft: { ...d, session: B } }, d, stored(d.project)).draft).toBeUndefined();
    expect(savedAlone({ draft: draft(3, undefined, B) }, d, stored(d.project)).draft?.version).toBe(3);
  });
  it('of a commit counts wherever the edits are, and puts the commit under later ones', () => {
    const made = { ...START, history: [{ ...START.history[0], id: 'new' }, ...START.history] };
    for (const which of ['draft', 'restoring', 'leaving'] as const) {
      expect(settledOn({ [which]: draft(1) }, A, 1, stored(made))[which]).toBeUndefined();
      const later = settledOn({ [which]: draft(2) }, A, 1, stored(made))[which];
      expect([later?.base, later?.project.history[0].id, later?.project.signals[0].description]).toEqual(['v1', 'new', 'edit 2']);
      const other = { [which]: draft(1, undefined, B) };
      expect(settledOn(other, A, 1, stored(made))[which]).toBe(other[which]);
    }
  });
  it('in a first place leaves later edits there', () => {
    expect(firstPlace(drafted({}, draft(1)), B, 1, stored(START)).draft).toBeUndefined();
    expect(firstPlace(drafted({}, draft(2)), B, 1, stored(START)).draft).toMatchObject({ session: B, base: 'v1', version: 2 });
  });
});

describe('what the page says before it has heard', () => {
  it('that its project was left joins the edits that are still held, when it is later than they are', () => {
    for (const which of ['draft', 'restoring', 'leaving'] as const) {
      expect(heardLater({ [which]: draft(1) }, draft(2))[which]?.version).toBe(2);
      expect(heardLater({ [which]: draft(3) }, draft(2))[which]?.version).toBe(3);
      expect(heardLater({ [which]: draft(1, undefined, B) }, draft(2))[which]?.session).toBe(B);
    }
  });
  it('that its edits were stored without it goes on from what was stored, as it holds them', () => {
    const first = doneWith(draft(2), stored(START), true);
    const next = doneWith(draft(3, undefined, A, 'v1'), { ...stored(START), revision: 'v2' }, false);
    expect(overDone(draft(3), [first]).base).toBe('v1');
    // Asked for once more: by a page whose edits were stored without it, but not of one that asked already.
    expect(overDone(draft(2), [first]).base).toBe('v1');
    expect(overDone(draft(3, undefined, A, 'v1'), [next]).base).toBe('v1');
    // Behind by two saves.
    expect(overDone(draft(4), [first, next]).base).toBe('v2');
    expect([draft(2), draft(3), draft(4)].map((d) => isDone(d, [first, next]))).toEqual([true, true, false]);
    expect(overDone(draft(3, undefined, A, 'v7'), [first, next]).base).toBe('v7');
    expect(isDone(draft(1, undefined, A, 'v7'), [first, next])).toBe(false);
    expect(overDone(draft(3), []).base).toBe('v0');
  });
  it('is over once it rests on what was stored, also when that is a revision of before', () => {
    const [there, back] = [doneWith(draft(2), stored(START), false), doneWith(draft(3, undefined, A, 'v1'), { ...stored(START), revision: 'v0' }, false)];
    expect(unheard([there], 'v0')).toEqual([there]);
    expect(unheard([there], 'v1')).toEqual([]);
    expect(unheard([there], 'v9')).toEqual([]);
    expect(unheard([there, back], 'v1')).toEqual([there, back]);
    expect(unheard([there, back], 'v0')).toEqual([]);
    // Others went back to the revision from before the save, and the page that says so has heard of the save.
    const numbered = [{ ...there, no: 3 }];
    expect([unheard(numbered, 'v0', 2), unheard(numbered, 'v0', 3)]).toEqual([numbered, []]);
  });
});

describe('an act of the server', () => {
  it('leaves every edit, on top of what it made of the version they rest on', () => {
    const now = { revision: 'v1', project: { ...START, nextRelease: '9.9' } };
    expect(overAct(drafted({}, draft(1)), A, 'v0', START, now).draft).toMatchObject({ base: 'v1', version: 1, project: { nextRelease: '9.9' } });
    const other = draft(1, undefined, A, 'older');
    expect(overAct({ draft: other }, A, 'v0', START, now).draft).toBe(other);
    expect(overAct({ draft: draft(1) }, A, 'v0', undefined, now).draft?.base).toBe('v0');
  });
});

describe('closing and starting', () => {
  it('loses nothing on the way round', () => {
    const d = draft(4);
    const closed = pageClosed(drafted({}, d));
    expect([pendingOf(closed), toKeep(closed), leftOf(closed, A)]).toEqual([undefined, d, d]);
    // Another page came and went with nothing unsaved, while it was still being asked.
    expect(pageClosed(pageStarted(closed)).leaving).toBe(d);
    const back = goingBack(closed);
    expect([pendingOf(back), back.leaving]).toEqual([d, undefined]);
    expect(pageStarted(back).restoring).toBe(d);
    expect(pageStarted(drafted({}, d))).toEqual({ draft: undefined, restoring: d });
    const shown = putBack(takenUp(back), d, B);
    expect([shown.restoring, shown.draft]).toEqual([undefined, { ...d, session: B, version: 1 }]);
    // The page says first that its version 0 has nothing unsaved.
    expect(cleaned(shown, B, 0)).toBe(shown);
  });
  it('gives up only what was asked about', () => {
    expect(toKeep(dealtWith(pageClosed(drafted({}, draft(1)))))).toBeUndefined();
    expect(movedOn({ draft: draft(1), leaving: draft(2) })).toMatchObject({ draft: undefined, leaving: { version: 2 } });
    expect(waiting({}, draft(1)).restoring?.version).toBe(1);
  });
  it('is told to disk when something changed, and only then', () => {
    let held = 0;
    let of: (() => unknown) | undefined;
    const edits = new UnsavedEdits({ hold: (current) => { held += 1; of = current; }, any: async () => false, find: async () => [], adopt: async () => true, drop: async () => {} });
    edits.become((h) => cleaned(h, A, 1));
    edits.become((h) => ({ ...h }));
    expect(held).toBe(0);
    const d = draft(1);
    edits.become((h) => drafted(h, d));
    expect([held, of!()]).toEqual([1, { at: undefined, base: 'v0', stored: undefined, project: d.project }]);
  });
});

describe('what is known of a project', () => {
  it('does not grow with the names for what was sent', () => {
    let known = nowStored(NOTHING_KNOWN, 'v0', START);
    for (let i = 1; i < 40; i++) known = nowStored(alsoKnown(known, `sent-${i}`, START), `v${i}`, START);
    expect(known.versions.size).toBeLessThanOrEqual(8);
    expect(known.versions.has('v39')).toBe(true);
  });
  it('keeps the version that edits were made on, however many come after it', () => {
    let k = nowStored(NOTHING_KNOWN, 'v0', START);
    for (let i = 1; i < 30; i++) k = nowStored(k, `v${i}`, START, 'v0');
    expect([k.revision, k.versions.size, k.versions.has('v0'), k.versions.has('v29'), k.versions.has('v5')]).toEqual(['v29', 8, true, true, false]);
  });
  it('takes a version given with a refusal for no news, until there is another', () => {
    const k = refusedFor(NOTHING_KNOWN, { revision: 'v1', project: START });
    expect([k.told, nowStored(k, 'v2', START).told]).toEqual(['v1', undefined]);
    expect([isShown({ ...A, known: k }), isShown(A)]).toEqual([true, false]);
  });
  it('holds edits against the last version there was, when their own is not known', () => {
    expect(madeOn(NOTHING_KNOWN, 'v0')).toBeUndefined();
    expect(madeOn(nowStored(alsoKnown(NOTHING_KNOWN, 'v1', START), 'empty', undefined), 'empty')).toBe(START);
  });
  it('tells of rights only when they change', () => {
    expect(rightsAfter({}, { edit: true })).toBeUndefined();
    const read = rightsAfter({}, { edit: false, why: 'no' })!;
    expect([read.readOnly, rightsAfter(read, { edit: false, why: 'no' }), rightsAfter(read, { edit: true })]).toEqual(['no', undefined, { readOnly: undefined, governed: undefined }]);
    expect(standingNow(read, { account: 'a' } as never)).toEqual({ edit: false, why: 'no', governed: { account: 'a' } });
    expect([troubleOf(undefined), troubleOf(new Error('x')), troubleOf(new UnreachableError('y'))]).toEqual([undefined, { offline: false, message: 'x' }, { offline: true, message: 'y' }]);
  });
  it('keeps the page that was left until somebody goes to another', () => {
    const page = { screen: 'signals' };
    expect(wentTo(undefined, page)).toEqual({ keep: page });
    const { left } = wentTo({ kept: 'x' }, page);
    expect(left).toEqual({ kept: 'x', page });
    expect(wentTo(left, { ...page }).left).toBeDefined();
    expect(wentTo(left, { screen: 'buses' })).toEqual({ keep: { screen: 'buses' } });
  });
});

describe('the outcome of a save', () => {
  const to = { session: 1, version: 2 };
  it('is stored, overtaken, failed or not known, and the page is told which', () => {
    expect(savedMessage(to, { revision: 'v1', project: START, made: false, over: [] })).toEqual({ type: 'saved', ...to, revision: 'v1', lastChanged: START.lastChanged });
    expect(savedMessage(to, { revision: 'v1', project: START, made: true, over: ['v0'] })).toMatchObject({ stored: START, over: ['v0'] });
    expect(refusedMessage(to, failureOf(new ConflictError({ revision: 'v9', project: START })), false)).toEqual({ type: 'conflict', ...to, revision: 'v9', project: START });
    expect(refusedMessage(to, failureOf(new ConflictError(undefined)), true)).toEqual({ type: 'conflict', ...to, revision: 'empty', project: undefined });
    expect(refusedMessage(to, failureOf(new Error('full')), true)).toEqual({ type: 'saveFailed', ...to, message: 'full' });
    const lost = failureOf(unsure(new UnreachableError('Long.'), 'Lost.'));
    expect(refusedMessage(to, lost, true)).toEqual({ type: 'saveFailed', ...to, message: 'Lost.', unsure: true });
    // Of edits it is not said: they are still there.
    expect(refusedMessage(to, lost, false)).toEqual({ type: 'saveFailed', ...to, message: 'Long.' });
  });
  it('goes on only over an approval by somebody else in a governed project', () => {
    const mine = described('mine')(START);
    const approved = { ...START, approvalRecords: [{ role: 'Systems', name: 'Ann', date: 'now' }] } as unknown as Project;
    const governed = {} as never;
    expect(onTopOfApproval({ revision: 'v1', project: approved, governed }, START, mine)).toMatchObject({ base: 'v1', was: approved, given: { approvalRecords: approved.approvalRecords } });
    expect(onTopOfApproval({ revision: 'v1', project: approved }, START, mine)).toBeUndefined();
    expect(onTopOfApproval({ revision: 'v1', project: described('theirs')(START), governed }, START, mine)).toBeUndefined();
    expect(onTopOfApproval(undefined, START, mine)).toBeUndefined();
  });
});
