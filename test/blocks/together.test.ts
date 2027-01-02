// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Project } from '../../src/core/model/types';
import { linesOf as shownLines } from '../../src/core/changeLines';
import { changeId, same } from '../../src/core/diff';
import { commitChanges, compareDesigns, coupled, designAt, discardChanges, pendingChanges, pendingItems, withWords } from '../../src/core/changes';
import { mergeProjects } from '../../src/core/commits';
import { addMessage, deleteMessage, messageForm, messageReferences } from '../../src/core/editMessage';
import { deleteSignal, formOf, replaceSignals, replacementOf, signalReferences } from '../../src/core/editSignal';
import { linksLost } from '../../src/core/blocks/bindings';
import { removal, removeDiscrete } from '../../src/core/discreteEdit';
import { reviewDelete } from '../../src/core/deleteLru';
import { designOfStored, kept } from '../../src/core/stored/records';
import { named, stored } from '../../src/core/stored/names';
import { designOf } from '../../src/core/stored/migrate';
import { blocksInOrder } from '../../src/core/stored/blocksInOrder';
import { lostReferences } from '../../src/extension/prepareSave';
import { blockIds, keepRemoved, usedIds } from '../../src/core/usedIds';
import { numbers } from '../../src/core/newNumbers';
import { sampleProject } from '../../src/webview/model/sample';
import { block, ONE, type, type Edit } from './edits';
import { BLOCK, PORT, TYPE, withBlocks } from './fixture';

const clean = (p: Project): Project => ({ ...p, committed: designOf(stored(p)), commitDraft: '' });
const base = clean(withBlocks());
const without = (...ids: string[]): Edit => (p) => keepRemoved(p, { ...p, blocks: p.blocks!.filter((b) => !ids.includes(b.id)) as Project['blocks'] });
const all = (p: Project) => pendingItems(p).flatMap((i) => i.rows.flatMap((r) => shownLines(r).map((l) => ({ item: i.name, ...l }))));
const text = (p: Project) => JSON.stringify(all(p).map(({ key: _k, ids: _i, ...x }) => x));
const info = { message: 'M', author: 'Ann', date: '2026-05-06T07:08:09.000Z' };
const merge = (a: Edit, b: Edit, choose: Record<string, 'local' | 'disk'> = {}) => mergeProjects(stored(base), stored(a(base)), stored(b(base)), choose);

describe('Changes', () => {
  it('shows a block that came, changed and went, its ports and lines in words, and never a bare ID', () => {
    const cases: [Edit, string[]][] = [
      [block(BLOCK.filter, (b) => { b.ports[0].from = PORT.alarm; }), ['nav_filter', 'Port pitch › Line from', 'exec.pitch', 'monitor.alarm']],
      [block(BLOCK.monitor, (b) => { delete b.ports[0].from; }), ['monitor', 'Port value › Line from', 'nav_filter.baro_alt']],
      [block(BLOCK.filter, (b) => { b.ports.splice(1, 1); }), ['Port baro_alt', 'Removed', 'Double'.toLowerCase()]],
      [block(BLOCK.monitor, (b) => { b.logic!.elements[0].value = ['60']; b.rateHz = 50; }), ['Element too_high › Value', '60', 'Rate', '50 Hz']],
      [block(BLOCK.modes, (b) => { b.chart!.transitions[0].units = { [PORT.modesAlarm]: 's' }; b.chart!.states[1].during![0].port = PORT.modesAlarm; }), ['Transition Standby to Active', 'modes.alarm', 'Action alarm']],
      [type(TYPE.mode, (t) => { t.values![1].number = '2'; }), ['Mode', 'Value Active › Number']],
      [without(BLOCK.modes), ['modes', 'Chart block', 'Standby', 'Mode::Standby']],
      [(p) => ({ ...p, blocks: undefined, blockTypes: undefined }), ['nav_filter', 'Queue']],
    ];
    for (const [edit, words] of cases) {
      const said = text(edit(base));
      for (const w of words) expect(said).toContain(w);
      expect(said).not.toMatch(/ICD-(BLK|BTY|DEV|SIG|MSG|BUS|DSC)-/);
      // The same the other way round, as added.
      const back = compareDesigns(edit(base), base).flatMap((i) => i.rows.flatMap((r) => shownLines(r).flatMap((l) => [l.label, l.before, l.after]))).join('\n');
      expect(back).not.toMatch(/ICD-(BLK|BTY|DEV|SIG|MSG|BUS|DSC)-/);
    }
  });

  it('takes along what a change cannot do without, and says why in names', () => {
    const p = block(BLOCK.monitor, (b) => { b.ports[0].from = `${BLOCK.filter}-P200000`; })(block(BLOCK.filter, (b) => { b.ports.push({ id: `${BLOCK.filter}-P200000`, name: 'speed', place: 9, direction: 'out' }); })(base));
    const line = pendingChanges(p).filter((c) => c.path.at(-1) === 'from').map(changeId);
    const c = coupled(p, line, 'commit');
    expect(c.extra).toHaveLength(1);
    expect(c.reasons.join()).toMatch(/monitor\.value: Refers to start of a line nav_filter\.speed/);
    expect(commitChanges(p, line, info)).toBe(p);
    expect(lostReferences(base, without(BLOCK.filter)(base)).join()).not.toMatch(/ICD-BLK/);
  });
});

describe('commits of a part', () => {
  it('give back every version, and keep each list in order, whatever was committed and discarded', () => {
    let seed = 7;
    const below = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
    for (let run = 0; run < 12; run++) {
      let p = base;
      const states: [string, unknown][] = [];
      for (let step = 0; step < 6; step++) {
        p = block(Object.values(BLOCK)[below(4)], (b) => {
          for (let i = 0; i < 3; i++) b.ports.push({ id: `${b.id}-P${200000 + below(700000)}`, name: `x${below(999)}`, place: 1, direction: 'in' });
          if (below(2)) b.ports.splice(below(b.ports.length), 1);
          if (b.logic) b.logic.elements.push({ id: `${b.id}-E${200000 + below(700000)}`, kind: 'AND' });
        })(p);
        p = blocksInOrder(p);
        const ids = pendingChanges(p).map(changeId).filter(() => below(2));
        const chosen = [...ids, ...coupled(p, ids, 'commit').extra];
        const next = commitChanges(p, chosen, { ...info, message: `M${step}` });
        if (next !== p) states.push([next.history[0].rev, next.committed.blocks]);
        p = next;
        expect(blocksInOrder(p)).toBe(p);
        const some = pendingChanges(p).map(changeId).filter(() => below(3) === 0);
        p = discardChanges(p, [...some, ...coupled(p, some, 'discard').extra]);
        expect(blocksInOrder(p)).toBe(p);
      }
      expect(states.length).toBeGreaterThan(2);
      for (const [rev, blocks] of states) expect(same(designAt(p, rev)?.blocks, blocks)).toBe(true);
    }
  });
});

describe('IDs', () => {
  it('are new for a block, a type and each part, and never one that was there', () => {
    const fixed = () => numbers(() => 1);
    const give = blockIds(base, fixed());
    // 100001 is taken by the first block, and so is 100002.
    expect(give('ICD-BLK-')).toBe('ICD-BLK-100005');
    expect(give('ICD-BLK-')).toBe('ICD-BLK-100006');
    expect(give('ICD-BTY-')).toBe('ICD-BTY-100004');
    expect(give(`${BLOCK.filter}-P`)).toBe(`${BLOCK.filter}-P100007`);
    expect(give(`${PORT.clock}-A`)).toBe(`${PORT.clock}-A100002`);
    expect(give(`${TYPE.mode}-V`)).toBe(`${TYPE.mode}-V100003`);
    const gone = without(BLOCK.modes)(block(BLOCK.filter, () => {})(base));
    expect(gone.removedIds).toMatchObject({ [BLOCK.modes]: 'modes' });
    expect(Object.keys(gone.removedIds!).filter((x) => x.startsWith(`${BLOCK.modes}-`))).toEqual([]);
    const port = keepRemoved(base, block(BLOCK.filter, (b) => { b.ports.splice(1, 1); })(base));
    expect(port.removedIds).toMatchObject({ [PORT.altitude]: 'nav_filter.baro_alt' });
    for (const p of [gone, port]) expect(usedIds({ ...p, committed: p.committed, blocks: undefined }).has(p === gone ? BLOCK.modes : PORT.altitude)).toBe(true);
    // Of what was never committed the note is all there is.
    const fresh = { ...port, committed: sampleProject().committed };
    expect(blockIds(fresh, numbers(() => 2))(`${BLOCK.filter}-P`)).not.toBe(PORT.altitude);
  });
});

describe('what the ICD and the software have to do with each other', () => {
  const [root] = base.blocks!;
  const [link] = root.ports[0].icd!;
  const linked = (to: object): Project => block(BLOCK.exec, (b) => { b.ports[0].icd = [{ id: link.id, ...to }]; })(base);

  it('goes with a signal that is deleted, and the sentence before says so', () => {
    const p0 = { ...base, signals: [...base.signals, { ...base.signals[0], id: 'ICD-SIG-999999', name: 'spare' }] };
    const p = { ...p0, blocks: linked({ signal: 'ICD-SIG-999999' }).blocks };
    expect(signalReferences(p, 'ICD-SIG-999999')).toEqual([]);
    expect(linksLost(p, ['ICD-SIG-999999'])).toBe('The software port exec.pitch loses its link to it.');
    const q = deleteSignal(p, 'ICD-SIG-999999');
    expect(q.blocks![0].ports[0].icd).toBeUndefined();
    expect(lostReferences(p, q)).toEqual([]);
  });

  it('goes to the signal that takes its place', () => {
    const id = link.signal!;
    const form = { ...formOf(base.signals.find((s) => s.id === id)!), max: '999' };
    const q = replaceSignals(base, new Map([[id, form]]), () => 'ICD-SIG-888888');
    expect(q.blocks![0].ports[0].icd).toEqual([{ ...link, signal: 'ICD-SIG-888888' }]);
    expect(lostReferences(base, q)).toEqual([]);
    expect(replacementOf(base, id, form)!.follows).toContain('The link of the software port exec.pitch');
  });

  it('goes with a message, a discrete and an LRU', () => {
    const made = addMessage(linked({ signal: link.signal }), { ...messageForm(base), name: 'Spare_Message', subsystem: base.subsystems[0].id });
    const spare = made.messages.at(-1)!;
    expect(messageReferences(made, spare.id)).toEqual([]);
    const withMessage = { ...made, blocks: linked({ signal: link.signal, message: spare.id }).blocks };
    const less = deleteMessage(withMessage, spare.id);
    expect(less.messages).toHaveLength(base.messages.length);
    expect(less.blocks![0].ports[0].icd).toBeUndefined();
    const wire = base.discreteLinks.find((l) => l.discretes.length && !removal(base, l.bus, l.discretes[0].id)?.inUse.length)!;
    const d = wire.discretes[0].id;
    const p = linked({ discrete: d });
    expect(removal(p, wire.bus, d)?.software).toBe('The software port exec.pitch loses its link to it.');
    expect(removeDiscrete(p, wire.bus, d).blocks![0].ports[0].icd).toBeUndefined();

    const lru = root.lrus![0];
    const reviews = base.devices.map((x) => { const q = block(BLOCK.exec, (b) => { b.lrus = [x.uid!]; b.ports[0].icd = [{ ...link, lru: x.uid! }]; })(base); return { q, uid: x.uid!, r: reviewDelete(q, designOfStored(kept(stored(q))), x.uid!) }; }).filter((x) => x.r.project);
    expect(lru).toBeDefined();
    expect(reviews.length).toBeGreaterThan(0);
    for (const { q, r } of reviews) {
      expect(r.goes.join('\n')).toMatch(/Its place among the LRUs that run the software exec\n.*The links of software ports to it and its messages: exec\.pitch/);
      expect(named(r.project!).blocks![0]).not.toHaveProperty('lrus');
      expect(named(r.project!).blocks![0].ports[0].icd).toBeUndefined();
      expect(lostReferences(q, named(r.project!)).filter((x) => /exec/.test(x))).toEqual([]);
    }
  });
});

describe('two people at the same time', () => {
  it.each(ONE)('are asked once about %s, and get one of the two whole', (_what, a, b) => {
    const { conflicts } = merge(a, b);
    expect(conflicts).toHaveLength(1);
    const [c] = conflicts;
    const shown = withWords(stored(base), c, [stored(a(base)), stored(b(base))]);
    expect(shown.said.length).toBeGreaterThan(0);
    for (const s of shown.said) expect(s.path.join(' ')).not.toMatch(/ICD-(BLK|BTY)/);
    for (const [side, mine] of [['local', a], ['disk', b]] as const) {
      const got = merge(a, b, { [c.path.join('/')]: side });
      expect(named(got.merged).blocks).toEqual(mine(base).blocks);
      expect(named(got.merged).blockTypes).toEqual(mine(base).blockTypes);
    }
  });

  it.each<[string, Edit, Edit]>([
    ['a port and its type', block(BLOCK.filter, (b) => { b.ports[1].description = 'Why.'; }), block(BLOCK.filter, (b) => { b.ports[1].type = { base: 'float' }; })],
    ['an element and its number', block(BLOCK.monitor, (b) => { b.logic!.elements[0].description = 'Why.'; }), block(BLOCK.monitor, (b) => { b.logic!.elements[0].value = ['60']; })],
    ['a transition and its condition', block(BLOCK.modes, (b) => { b.chart!.transitions[0].description = 'Why.'; }), block(BLOCK.modes, (b) => { b.chart!.transitions[0].condition = 'alarm'; })],
    ['a state and its name', block(BLOCK.modes, (b) => { b.chart!.states[1].description = 'Why.'; }), block(BLOCK.modes, (b) => { b.chart!.states[1].name = 'Running'; })],
  ])('are not asked about the description of %s', (_what, a, b) => {
    const { conflicts, merged: got } = merge(a, b);
    expect(conflicts).toEqual([]);
    expect(named(got).blocks).toEqual(b(a(base)).blocks);
    expect(pendingItems(a(base)).flatMap((x) => x.rows).map((x) => [x.nature, x.after])).toEqual([['Documentation', 'Why.']]);
    expect(text(a(base))).toMatch(/Description/);
    expect(text(a(base))).not.toMatch(/ICD-/);
  });
  it('are asked about the kind of a block with what is in it', () => {
    const { conflicts } = merge(block(BLOCK.filter, (b) => { b.kind = 'parent'; delete b.source; }), block(BLOCK.filter, (b) => { b.source!.symbol = 'nav::Other'; }));
    expect(conflicts).toHaveLength(1);
    expect(merge(block(BLOCK.filter, (b) => { b.source!.symbol = 'nav::Other'; }), block(BLOCK.filter, (b) => { b.source!.path = 'a.cpp'; })).conflicts).toEqual([]);
  });

  it('both keep what has nothing to do with each other, in the order of the IDs', () => {
    const add = (n: string, name: string) => block(BLOCK.filter, (b) => { b.ports = [...b.ports, { id: `${b.id}-P${n}`, name, place: 7, direction: 'in' as const }]; });
    const { merged, conflicts } = merge((p) => add('900000', 'mine')(block(BLOCK.monitor, (b) => { b.name = 'watch'; })(p)), add('200000', 'theirs'));
    expect(conflicts).toEqual([]);
    expect(merged.blocks!.find((b) => b.id === BLOCK.filter)!.ports.slice(-2).map((x) => x.name)).toEqual(['theirs', 'mine']);
    expect(merged.blocks!.find((b) => b.id === BLOCK.monitor)!.name).toBe('watch');
    expect(blocksInOrder(merged)).toBe(merged);
  });

  it('both make the first block of a project', () => {
    const none = clean(sampleProject());
    const one = (id: string, name: string): Project => stored({ ...none, blocks: [{ id, name, kind: 'parent', ports: [] }] as unknown as Project['blocks'] });
    const { merged, conflicts } = mergeProjects(stored(none), one('ICD-BLK-900000', 'mine'), one('ICD-BLK-200000', 'theirs'));
    expect(conflicts).toEqual([]);
    expect(merged.blocks!.map((b) => b.name)).toEqual(['theirs', 'mine']);
  });

  it('are asked where one removed the block that the other changed, in names', () => {
    const removes = without(BLOCK.filter);
    const edits = block(BLOCK.filter, (b) => { b.description = 'other'; });
    const { conflicts } = merge(removes, edits);
    expect(conflicts).toHaveLength(1);
    const shown = withWords(stored(base), conflicts[0], [stored(removes(base)), stored(edits(base))]);
    expect(JSON.stringify(shown.answers)).toMatch(/nav_filter/);
    expect(JSON.stringify([shown.answers, shown.said])).not.toMatch(/ICD-(BLK|BTY)/);
    expect(merge(removes, edits, { [conflicts[0].path.join('/')]: 'disk' }).merged.blocks).toEqual(stored(edits(base)).blocks);
  });

  it('are not asked about a place: the stored one wins, and that of a block that went goes too', () => {
    const at = (x: number, y: number, box: string = BLOCK.filter): Edit => (p) => ({ ...p, blockPlaces: p.blockPlaces!.map((b) => (b.id === BLOCK.exec ? { ...b, at: { ...b.at, [box]: { x, y } } } : b)) });
    const places = (r: { merged: Project; conflicts: unknown[] }) => { expect(r.conflicts).toEqual([]); return r.merged.blockPlaces!.find((b) => b.id === BLOCK.exec)!.at; };
    expect(places(merge(at(1, 40), at(40, 2)))[BLOCK.filter]).toEqual({ x: 40, y: 2 });
    expect(places(merge(at(1, 40), at(5, 5, BLOCK.monitor)))).toMatchObject({ [BLOCK.filter]: { x: 1, y: 40 }, [BLOCK.monitor]: { x: 5, y: 5 } });
    const gone: Edit = (p) => { const q = without(BLOCK.modes, BLOCK.monitor)(p); return { ...q, blockPlaces: q.blockPlaces!.filter((b) => b.id !== BLOCK.monitor).map(({ id, at: { [BLOCK.monitor]: _gone, ...rest } }) => ({ id, at: rest })) }; };
    for (const r of [merge(gone, at(9, 9, BLOCK.monitor)), merge(at(9, 9, BLOCK.monitor), gone)]) expect(places(r)).not.toHaveProperty(BLOCK.monitor);
    // Kept after all, with its place.
    const edits = block(BLOCK.monitor, (b) => { b.name = 'watch'; });
    const asked = merge(gone, edits).conflicts;
    const kept2 = merge(gone, edits, Object.fromEntries(asked.map((c) => [c.path.join('/'), 'disk' as const])));
    expect(kept2.merged.blockPlaces!.find((b) => b.id === BLOCK.exec)!.at[BLOCK.monitor]).toEqual({ x: 360, y: 40 });
  });

  it('with commits on both sides get a history that explains what is committed', () => {
    const made = (edit: Edit, author: string): Edit => (p) => { const q = edit(p); return commitChanges(q, pendingChanges(q).map(changeId), { ...info, author }); };
    const a = made(block(BLOCK.filter, (b) => { b.ports.push({ id: `${b.id}-P900000`, name: 'mine', place: 8, direction: 'in' }); }), 'Ann');
    const b = made(block(BLOCK.filter, (x) => { x.ports.splice(5, 0, { id: `${x.id}-P100005`, name: 'never', place: 8, direction: 'in' }); x.ports.splice(5, 1); x.ports.push({ id: `${x.id}-P200000`, name: 'theirs', place: 8, direction: 'in' }); }), 'Ben');
    const { merged, conflicts } = merge(a, b);
    expect(conflicts).toEqual([]);
    expect(pendingChanges(named(merged))).toEqual([]);
    for (const h of merged.history.slice(0, 2)) expect(designAt(named(merged), h.rev)).toBeDefined();
  });
});
