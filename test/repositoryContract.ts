import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOf } from '../src/core/stored/migrate';
import { named, stored } from '../src/core/stored/names';
import { changeIn } from '../src/storage/byWhole';
import { ConflictError, EMPTY, type Work } from '../src/storage/repository';
import { identityOf } from '../src/core/commits';
import { fixRequirementIds, formerIds } from '../src/core/requirementIds';
import { projectRequirements } from '../src/core/requirements';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import type { AsyncStorage } from './storages';
import { checked } from './present';

/**
 * The rules of ProjectRepository, as tests. A new backend describes itself as
 * a `Storage` (storages.ts) and passes all of them, opened through `checked`
 * as the extension opens it.
 */
export function repositoryContract(name: string, make: () => AsyncStorage | Promise<AsyncStorage>): void {
  describe(`${name} keeps the rules of a repository`, () => {
    let at: AsyncStorage;
    beforeEach(async () => { at = await make(); });
    afterEach(() => at.dispose());

    const open = () => checked(at.open());
    const old = stored(sampleProject());
    /** Differs in several collections, so that a save has several things to write. */
    const next: Project = {
      ...old, baselineLabel: 'next', signals: old.signals.slice(1).concat({ ...old.signals[0], description: 'new' }),
      buses: old.buses.map((b, i) => (i ? b : { ...b, loadLimitPct: 44 })),
    };
    /** Everything committed, as the change of requirement IDs asks for. */
    const settledDesign: Project = { ...old, committed: designOf(old) };
    const failure = (work: Promise<unknown>): Promise<any> => work.then(() => expect.fail('It was not refused.'), (e) => e);

    it('gives nothing only when nothing is stored', async () => {
      expect(await open().load()).toBeUndefined();
      await at.put(old);
      expect((await open().load())!.project).toEqual(old);
    });

    it('stores a first project, then the next, and gives both back whole, to every opening', async () => {
      const r = open();
      const first = await r.save(old, EMPTY);
      expect(await open().load()).toMatchObject({ project: old, revision: first });
      const second = await r.save(next, first);
      const back = (await open().load())!;
      expect(back.project).toEqual(next);
      expect(back.revision).toBe(second);
    });

    it('keeps who changed what, and the rule on missing approvals', async () => {
      const r = open();
      const marked: Project = { ...next, missingApprovals: 'block', lastChanged: { 'buses/ICD-BUS-0001': { by: 'A. Engineer', at: '2026-01-15T09:30:00.000Z', content: '0123456789ab' }, 'signals/gone "x"': { by: 'B', at: '2026-01-16T09:30:00.000Z' } } };
      const first = await r.save(old, EMPTY);
      const second = await r.save(marked, first);
      expect((await open().load())!.project).toEqual(marked);
      const later: Project = { ...marked, lastChanged: { ...marked.lastChanged, missingApprovals: { by: 'C', at: '2026-01-17T09:30:00.000Z' } } };
      expect(await r.save(later, second)).not.toBe(second);
      expect((await open().load())!.project).toEqual(later);
    });

    it('keeps how requirement IDs are made, through the change, a save and taking it back', async () => {
      const r = open();
      const before = await r.save(settledDesign, EMPTY);
      const changed = stored(fixRequirementIds(named(settledDesign)));
      expect(changed.requirementIds).toEqual({ scheme: 2, from: identityOf(settledDesign.history[0]) });
      const after = await r.save(changed, before);
      const back = (await open().load())!.project;
      expect(back).toEqual(changed);
      expect(projectRequirements(named(back)).map((x) => x.id)).toContain('HLR-0611-M0142-010');
      expect(formerIds(named(back), 'ICD-SIG-0611').find((f) => f.was === 'HLR-0611-010')!.now.map((x) => x.id)).toEqual(['HLR-0611-M0142-010']);
      expect(await r.save(settledDesign, after)).toBe(before);
      expect((await open().load())!.project).toEqual(settledDesign);
    });

    it('gives equal content an equal revision, and other content another', async () => {
      const r = open();
      const first = await r.save(old, EMPTY);
      const second = await r.save(next, first);
      expect(new Set([EMPTY, first, second]).size).toBe(3);
      expect(await r.save(structuredClone(next), second)).toBe(second);
      expect(await r.save(old, second)).toBe(first);
    });

    it.each([['an old revision', (rev: string) => rev], ['no revision at all', () => EMPTY]])('refuses a save based on %s, tells what is stored, and changes nothing', async (_what, base) => {
      const r = open();
      const first = await r.save(old, EMPTY);
      const second = await open().save(next, first);
      const before = await at.held();
      const e = await failure(r.save({ ...old, baselineLabel: 'mine' }, base(first)));
      expect(e).toBeInstanceOf(ConflictError);
      expect(e.stored).toMatchObject({ project: next, revision: second });
      expect(await at.held()).toEqual(before);
      // What it told is a good base to go on from.
      await r.save({ ...e.stored.project, baselineLabel: 'mine' }, e.stored.revision);
      expect(await at.label()).toBe('mine');
    });

    it('refuses a save based on a project that is no longer there', async () => {
      const e = await failure(open().save(old, 'some revision'));
      expect(e).toBeInstanceOf(ConflictError);
      expect(e.stored).toBeUndefined();
      expect(await open().load()).toBeUndefined();
    });

    it('takes what is already stored for saved, whatever it was based on', async () => {
      const first = await open().save(old, EMPTY);
      expect(await open().save(old, 'some revision')).toBe(first);
    });

    it('lets one of two saves at the same time through and refuses the other', async () => {
      const first = await open().save(old, EMPTY);
      const other = { ...old, baselineLabel: 'other' };
      const results = await Promise.allSettled([open().save(next, first), open().save(other, first)]);
      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);
      expect((await open().load())!.project).toEqual(results[0].status === 'fulfilled' ? next : other);
    });

    it('stores all of a project or none of it', async () => {
      const first = await open().save(old, EMPTY);
      const before = await at.held();
      const e = await failure(checked(at.openBroken()).save(next, first));
      expect(e).not.toBeInstanceOf(ConflictError);
      expect(e.message).toMatch(/disk full/);
      expect(await at.held()).toEqual(before);
      expect(await open().load()).toMatchObject({ project: old, revision: first });
    });

    it('is not changed by a change to what it gave out', async () => {
      await open().save(old, EMPTY);
      const r = open();
      (await r.load())!.project.signals.length = 0;
      expect((await r.load())!.project).toEqual(old);
    });

    it('refuses a project that could not be read back, before anything is written', async () => {
      const r = open();
      const { buses: _gone, ...rest } = next;
      const bad = [rest, { ...next, signals: 'x' }, { ...next, signals: next.signals.map((s, i) => (i ? s : { ...s, latencyMs: NaN })) }] as unknown as Project[];
      const empty = await at.held();
      for (const p of bad) await expect(r.save(p, EMPTY)).rejects.toThrow(/^Nothing was written/);
      expect(await at.held()).toEqual(empty);
      const first = await r.save(old, EMPTY);
      const before = await at.held();
      for (const p of bad) await expect(r.save(p, first)).rejects.toThrow(/^Nothing was written/);
      expect(await at.held()).toEqual(before);
    });

    it('does not give out, or write over, what has the wrong shape', async () => {
      const r = open();
      const first = await r.save(old, EMPTY);
      await at.spoil('signals', 'x');
      const before = await at.held();
      await expect(open().load()).rejects.toThrow(/signals.*: expected a list, found string "x"/);
      const e = await failure(r.save(next, first));
      expect(e).not.toBeInstanceOf(ConflictError);
      expect(e.message).toMatch(/^Nothing was written.*signals.*expected a list/);
      expect(await at.held()).toEqual(before);
    });

    it('keeps what this version does not know', async () => {
      await open().save(old, EMPTY);
      await at.addUnknown('from the future');
      const r = open();
      const stored = (await r.load())!;
      expect(stored.project).toEqual(old);
      await r.save(next, stored.revision);
      expect(JSON.stringify(await at.held())).toContain('from the future');
      expect((await open().load())!.project).toEqual(next);
    });

    describe('changes what is stored', () => {
      const words = (text: string, i = 0): Work => ({ project }) => ({ ...project, signals: project.signals.map((x, k) => (k === i ? { ...x, description: text } : x)) });

      it('and leaves just what a save of the same project leaves', async () => {
        const r = open();
        const first = await r.save(old, EMPTY);
        const { stored: made, over } = await changeIn(r, () => next, { base: first, known: old });
        expect(over).toBe(false);
        expect(made.project).toEqual(next);
        const changed = await at.held();
        await at.put(old);
        const again = open();
        const revision = await again.save(next, (await again.load())!.revision);
        expect(made.revision).toBe(revision);
        expect(await open().load()).toMatchObject({ project: next, revision });
        if (at.path.startsWith('/')) expect(await at.held()).toEqual(changed);
      });

      it('on top of what others stored since, which it is given', async () => {
        const r = open();
        const first = await r.save(old, EMPTY);
        const theirs = await open().save(next, first);
        const given: [string, boolean][] = [];
        const { stored: made, over } = await changeIn(r, (now, seen) => { given.push([now.revision, seen]); return seen ? words('mine')(now, seen) : words('mine', 1)(now, seen); }, { base: first, known: old });
        expect([given.at(-1), over]).toEqual([[theirs, false], true]);
        expect(made.project).toEqual(words('mine', 1)({ project: next, revision: theirs }, false));
        expect(await open().load()).toMatchObject({ project: made.project, revision: made.revision });
        // It goes on from there as after a save.
        expect((await changeIn(r, words('more', 2), { base: made.revision, known: made.project })).over).toBe(false);
      });

      it('and writes nothing when the work is refused, whose error comes out as it is', async () => {
        const r = open();
        const first = await r.save(old, EMPTY);
        await open().save(next, first);
        const before = await at.held();
        const no = new Error('Not like this.');
        expect(await failure(changeIn(r, (_now, seen) => { if (!seen) throw no; return old; }, { base: first, known: old }))).toBe(no);
        expect(await at.held()).toEqual(before);
      });

      it('and not a project that is not whole', async () => {
        const r = open();
        const first = await r.save(old, EMPTY);
        const before = await at.held();
        expect((await failure(changeIn(r, () => ({ ...old, signals: undefined }) as unknown as Project, { base: first, known: old }))).message).toMatch(/signals/);
        expect(await at.held()).toEqual(before);
      });

      it('and keeps what it does not know', async () => {
        const r = open();
        await at.put(old);
        await at.addUnknown('kept');
        const { revision, project } = (await r.load())!;
        await changeIn(r, words('mine'), { base: revision, known: project });
        expect(JSON.stringify(await at.held())).toContain('kept');
      });

      it('for four at once, and every one is in it', async () => {
        const first = await open().save(old, EMPTY);
        await Promise.all([0, 1, 2, 3].map((i) => changeIn(open(), words(`by ${i}`, i), { base: first, known: old })));
        expect((await open().load())!.project.signals.slice(0, 4).map((x) => x.description)).toEqual(['by 0', 'by 1', 'by 2', 'by 3']);
      });
    });

    it('leaves a newer form alone', async () => {
      const r = open();
      const first = await r.save(old, EMPTY);
      await at.makeNewer();
      const before = await at.held();
      await expect(open().load()).rejects.toThrow(/format 99/);
      for (const base of [first, EMPTY]) await expect(r.save(next, base)).rejects.toThrow(/format 99/);
      expect(await at.held()).toEqual(before);
    });

    it('if it watches, tells of changes by others, not of its own, nor of any once stopped', async () => {
      const r = open();
      if (!r.watch) return;
      const first = await r.save(old, EMPTY);
      const [onChange, onError] = [vi.fn(), vi.fn()];
      const watching = r.watch(onChange, onError);
      const quiet = async () => { at.notify(); await new Promise((d) => setTimeout(d, 80)); };
      const second = await r.save(next, first);
      await quiet();
      expect(onChange).not.toHaveBeenCalled();
      const third = await open().save({ ...next, baselineLabel: 'theirs' }, second);
      at.notify();
      await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
      expect(onChange.mock.calls[0][0]).toMatchObject({ project: { baselineLabel: 'theirs' }, revision: third });
      await at.spoil('signals', 'x');
      at.notify();
      await vi.waitFor(() => expect(onError).toHaveBeenCalled());
      expect(onError.mock.calls[0][0].message).toMatch(/signals.*expected a list/);
      expect(onChange).toHaveBeenCalledTimes(1);
      watching.dispose();
      onError.mockClear();
      await at.put(old);
      await quiet();
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onError).not.toHaveBeenCalled();
    });
  });
}
