// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { commitChanges, pendingChanges } from '../../src/core/changes';
import { runChecks } from '../../src/core/checks';
import { changeId, conflictId } from '../../src/core/diff';
import * as edit from '../../src/core/blocks/edit';
import type { Project } from '../../src/core/model/types';
import { blocksInOrder } from '../../src/core/stored/blocksInOrder';
import { shownTogether, stillAsked, together } from '../../src/core/together';
import { sampleProject } from '../../src/webview/model/sample';
import { block, type, type Edit } from './edits';
import { BLOCK, PORT, TYPE, withBlocks } from './fixture';
import { adds, base, by, clean, ROWS, TASKS, inTurn } from './mergeRows';

/** Issue #462. Each row of the table of cases as a save, whoever of the two saves second. */

const [low, high] = [`${TASKS.guard}-S100001`, `${TASKS.guard}-S100002`];
const errors = (p: Project) => runChecks(p).findings.filter((f) => f.level === 'Error' && f.where === 'blocks').map((f) => f.id);
const both = ROWS.flatMap((r) => [{ ...r, what: r.what, a: r.one, b: r.other }, { ...r, what: `${r.what}, the other way round`, a: r.other, b: r.one }]);

describe('two people change one model', () => {
  it.each(both)('$what', ({ a, b, save, holds }) => {
    const r = together(base, a(base), b(base));
    if (save === 'both') {
      if ('asks' in r) throw new Error(JSON.stringify(r));
      expect(holds!(r.project)).toBe(true);
      expect(blocksInOrder(r.project)).toBe(r.project);
      expect(errors(r.project).filter((x) => !errors(base).includes(x))).toEqual([]);
      return;
    }
    if (!('asks' in r)) throw new Error(`Went through: ${r.notes.join(' ')}`);
    if ('choice' in save) {
      expect(r.asks).toHaveLength(1);
      expect([r.asks[0], ...(r.asks[0].also ?? [])].map(conflictId).join('\n')).toMatch(new RegExp(save.choice, 'm'));
      return;
    }
    // One cause is one question, in names, and it says what each of the two did.
    expect(r.asks).toEqual([]);
    expect(r.why).toHaveLength(1);
    for (const word of save.says) expect(r.why[0]).toContain(word);
    expect(r.why[0]).toMatch(/ You .* The other person /);
    expect(r.why[0]).not.toMatch(/ICD-|undefined|\[object/);
  });

  it('a question goes once it is mended, and stays while it is not', () => {
    for (const row of ROWS.filter((r) => typeof r.save === 'object' && 'says' in r.save)) {
      const stored = row.other(base);
      const { merged, asks } = shownTogether(base, row.one(base), stored);
      expect(asks.map((q) => typeof q.block), row.what).toEqual(['string']);
      expect(stillAsked(asks, merged, stored), row.what).toEqual(asks);
      // As the other person had it, nothing is left to ask.
      expect(stillAsked(asks, stored, stored), row.what).toEqual([]);
    }
  });

  it('what was wrong before in the same way is not asked again, also under another name', () => {
    const loop: Edit = inTurn(block(BLOCK.filter, (b) => { b.ports[0].from = PORT.alarm; b.ports[0].type = { base: 'bool' }; }), block(BLOCK.monitor, (b) => { delete b.ports[0].delayed; }));
    const wrong = loop(base);
    expect(errors(wrong).some((x) => x.startsWith('block-loop'))).toBe(true);
    // In the version that both began with, and in only one of the two.
    for (const [from, mine] of [[wrong, (p: Project) => p], [base, loop]] as const) {
      const other = (p: Project) => by((q) => edit.renameBlock(q, BLOCK.filter, 'kalman'))(p);
      const more = (p: Project) => by((q) => edit.setBlock(q, TASKS.d, { description: 'x' }))(mine(p));
      for (const [x, y] of [[more, other], [other, more]]) expect(together(from, x(from), y(from))).toHaveProperty('project');
    }
  });

  it('a second fault beside one of before is asked, though both are of one type', () => {
    const value = (n: number, name: string, number: string): Edit => type(TYPE.mode, (t) => { t.values!.push({ id: `${TYPE.mode}-V${n}`, name, place: 3, number }); });
    const wrong = clean(inTurn(value(200000, 'A', '9'), value(200001, 'B', '9'))(base));
    const [one, two] = [inTurn(type(TYPE.mode, (t) => { t.values!.find((v) => v.name === 'B')!.number = '8'; }), value(300000, 'C', '5')), value(400000, 'D', '5')];
    for (const [x, y] of [[one, two], [two, one]]) expect(together(wrong, x(wrong), y(wrong))).toMatchObject({ why: [expect.stringContaining('the number 5')] });
  });

  it('a fault that the other person had already is not asked again, as we changed another thing of the same transition or element', () => {
    const noPort = (id: string) => by((p: Project) => edit.removePort(p, id));
    const cases: [Edit, Edit][] = [
      [block(BLOCK.modes, (b) => { b.chart!.transitions[1].to = b.chart!.transitions[1].from; }), noPort(PORT.modesAlarm)],
      [block(BLOCK.monitor, (b) => { b.logic!.elements[0].op = '>='; }), noPort(PORT.value)],
      [block(BLOCK.monitor, (b) => { b.logic!.elements[1].time = { value: 3, unit: 's' }; }), block(BLOCK.monitor, (b) => { b.logic!.elements[1].from = { 1: PORT.value }; })],
    ];
    for (const [a, b] of cases) for (const [x, y] of [[a, b], [b, a]]) {
      expect(errors(b(base)).length).toBeGreaterThan(errors(base).length);
      const r = together(base, x(base), y(base));
      expect('asks' in r ? [r.why, r.asks.map(conflictId)] : []).toEqual([]);
    }
  });

  it('a question about an order names every edit that led to it, and none that has nothing to do with it', () => {
    const asked = (a: Edit, b: Edit) => { const r = together(base, a(base), b(base)); if (!('asks' in r)) throw new Error('Went through'); expect(r.why).toHaveLength(1); return r.why[0]; };
    // Each of the two orders is right by itself. Together the block that reads runs first.
    const [reader, writer] = [by((p) => edit.setOrder(p, TASKS.guard, 1)), by((p) => edit.setOrder(p, TASKS.a, 5))];
    expect(asked(reader, writer)).toMatch(/guard before a .* You set the order of guard to 1\. The other person set the order of a to 5\.$/);
    expect(asked(writer, reader)).toMatch(/You set the order of a to 5\. The other person set the order of guard to 1\.$/);
    // The block that feeds it waits for another one, which is not next to it.
    const far = `${TASKS.d}-P100001`;
    const from = clean(inTurn(block(TASKS.d, (b) => { b.ports.push({ id: far, name: 'y', place: 1, direction: 'out', type: { base: 'bool' } }); }), block(TASKS.a, (b) => { b.ports.push({ id: `${b.id}-P200000`, name: 'y', place: 2, direction: 'in', type: { base: 'bool' }, from: far }); }))(base));
    const r = together(from, reader(from), by((p) => edit.setOrder(p, TASKS.d, 5))(from));
    expect('asks' in r && r.why).toEqual([expect.stringMatching(/You set the order of guard to 1\. The other person set the order of d to 5\.$/)]);
    const row = ROWS.at(-1)!;
    const inside = inTurn(row.one, block(TASKS.guard, (b) => { b.chart!.transitions.push({ id: `${b.id}-T200000`, from: high, to: low, condition: 'height < 9', units: { [b.ports[0].id]: 'm' }, order: 1 }); }));
    expect(asked(inside, row.other)).toBe(asked(row.one, row.other));
  });

  it('a parent that one removed and the other put a block into is one question, which names both', () => {
    const inBox = inTurn(
      block(TASKS.box, (b) => { b.ports.push({ id: `${b.id}-P100001`, name: 'height', place: 1, direction: 'in', type: { base: 'double', unit: 'm' } }); }),
    )(base);
    const from = clean(inBox);
    const gone = by((p) => edit.removeBlock(p, TASKS.box));
    const put = adds({ id: 'ICD-BLK-500000', name: 'log', parent: TASKS.box, ports: [{ id: 'ICD-BLK-500000-P100001', name: 'x', place: 1, direction: 'in', type: { base: 'double', unit: 'm' }, from: `${TASKS.box}-P100001` }] });
    for (const [x, y, who] of [[gone, put, /You removed the block box.* The other person added the block log\.$/], [put, gone, /You added the block log\. The other person removed the block box/]] as const) {
      const r = together(from, x(from), y(from));
      expect('asks' in r && r.why).toEqual([expect.stringMatching(who)]);
    }
  });

  it('where each two blocks run as one of the two had them, it is said and not asked, and a question goes once no such two are left', () => {
    const [quiet, asks] = ROWS.slice(-2);
    for (const [a, b, said] of [[quiet.one, quiet.other, 'd now runs before c'], [quiet.other, quiet.one, 'b now runs before a and a now runs before d']] as const) {
      const r = together(base, a(base), b(base));
      expect('notes' in r && r.notes.filter((n) => n.includes('the order in'))).toEqual([`The other person changed the order in tasks: ${said}.`]);
    }
    const stored = asks.other(base);
    const shown = shownTogether(base, asks.one(base), stored);
    expect(stillAsked(shown.asks, shown.merged, stored)).toHaveLength(1);
    expect(stillAsked(shown.asks, by((p) => edit.setOrder(p, TASKS.b, undefined))(by((p) => edit.setOrder(p, TASKS.c, undefined))(shown.merged)), stored)).toEqual([]);
  });

  it('an order that came from the other person is said, and ours is not', () => {
    const order: Edit = inTurn(by((p) => edit.setOrder(p, TASKS.d, 1)), by((p) => edit.setOrder(p, TASKS.a, 2)));
    const words = by((p) => edit.setBlock(p, TASKS.b, { description: 'x' }));
    const notes = (a: Edit, b: Edit) => { const r = together(base, a(base), b(base)); if ('asks' in r) throw new Error(r.why.join()); return r.notes.filter((n) => n.includes('the order in')); };
    expect(notes(words, order)).toEqual(['The other person changed the order in tasks: d now runs before a.']);
    expect(notes(order, words)).toEqual([]);
    // By a line, and not by a set order.
    const line = inTurn(block(TASKS.d, (b) => { b.ports.push({ id: `${b.id}-P100001`, name: 'y', place: 1, direction: 'out', type: { base: 'bool' } }); }), block(TASKS.b, (b) => { b.ports.push({ id: `${b.id}-P100001`, name: 'y', place: 1, direction: 'in', type: { base: 'bool' }, from: `${TASKS.d}-P100001` }); }));
    expect(notes(by((p) => edit.setBlock(p, TASKS.c, { description: 'x' })), line)).toEqual(["The other person's lines changed the order in tasks: d now runs before b."]);
    // Who touched no block hears nothing new.
    expect(notes((p) => ({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, description: 'x' })) }) as Project, order)).toEqual([]);
  });

  it('a committed design that does not fit is asked about, though the pending changes put it right', () => {
    const commit = (e: Edit): Edit => (p) => { const q = e(p); return commitChanges(q, pendingChanges(q).map(changeId), { author: 'Ann', message: 'M', date: '2026-05-06T07:08:09.000Z' }); };
    const [one, two] = [by((p) => edit.setOrder(p, TASKS.b, 2)), by((p) => edit.setOrder(p, TASKS.c, 2))];
    const mine = inTurn(commit(one), by((p) => edit.setOrder(p, TASKS.b, undefined)))(base);
    const r = together(base, mine, commit(two)(base));
    expect('why' in r && r.why).toEqual([expect.stringMatching(/^In the committed design: In tasks, b and c have the same set order, 2\..*Commit the pending changes to end that\.$/)]);
    const shown = shownTogether(base, mine, commit(two)(base));
    expect(stillAsked(shown.asks, shown.merged, commit(two)(base))).toHaveLength(1);
    expect(stillAsked(shown.asks, commitChanges(shown.merged, pendingChanges(shown.merged).map(changeId), { author: 'Ann', message: 'N', date: '2026-05-06T07:08:09.000Z' }), commit(two)(base))).toEqual([]);
  });

  it('a move on the diagram never asks, and never shows in Changes', () => {
    const at = (drawing: string, box: string, x: number): Edit => by((p) => edit.setPlaces(p, drawing, { [box]: { x, y: x } }));
    const arrange: Edit = by((p) => edit.setPlaces(p, BLOCK.exec, Object.fromEntries([BLOCK.filter, BLOCK.monitor, BLOCK.modes].map((id, i) => [id, { x: 900 * i, y: 7 }]))));
    const cases: [Edit, Edit][] = [
      [at(BLOCK.exec, BLOCK.filter, 1), at(BLOCK.exec, BLOCK.filter, 2)], [at(BLOCK.exec, BLOCK.monitor, 1), by((p) => edit.removeBlock(p, BLOCK.monitor))],
      [at(BLOCK.exec, BLOCK.monitor, 1), by((p) => edit.setOrder(p, BLOCK.monitor, 7))], [arrange, at(BLOCK.exec, BLOCK.monitor, 3)],
    ];
    for (const [a, b] of cases) for (const [x, y] of [[a, b], [b, a]]) {
      const r = together(base, x(base), y(base));
      if ('asks' in r) throw new Error(JSON.stringify(r));
      expect(r.notes).toEqual([]);
      const gone = !r.project.blocks!.some((z) => z.id === BLOCK.monitor);
      const places = r.project.blockPlaces!.find((z) => z.id === BLOCK.exec)!.at;
      expect(BLOCK.monitor in places).toBe(!gone);
      const theirs = y(base).blockPlaces!.find((z) => z.id === BLOCK.exec)!.at;
      for (const id of Object.keys(theirs)) if (!(gone && id === BLOCK.monitor) && JSON.stringify(theirs[id]) !== JSON.stringify(base.blockPlaces![0].at[id])) expect(places[id]).toEqual(theirs[id]);
      expect(pendingChanges(at(BLOCK.exec, BLOCK.filter, 5)(base))).toEqual([]);
    }
  });

  it('three sessions, one after the other, keep what each did, and the third is asked about the two before', () => {
    const save = (from: Project, mine: Project, stored: Project) => { const r = together(from, mine, stored); if ('asks' in r) throw new Error(r.why.join()); return r.project; };
    const [ann, ben, cem] = [by((p) => edit.renamePort(p, `${TASKS.a}-P100001`, 'level')), adds({ id: 'ICD-BLK-500000', name: 'log' }), by((p) => edit.setOrder(p, TASKS.d, 1))].map((e) => e(base));
    const all = save(base, cem, save(base, ben, ann));
    expect([all.blocks!.find((b) => b.id === TASKS.a)!.ports[0].name, all.blocks!.some((b) => b.name === 'log'), all.blocks!.find((b) => b.id === TASKS.d)!.order]).toEqual(['level', true, 1]);
    // Each pair fits, and the three do not: a circle of three lines.
    const wire = (id: string, from: string): Edit => block(id, (b) => { b.ports.push({ id: `${id}-P200000`, name: 'in', place: 2, direction: 'in', type: { base: 'bool' }, from: `${from}-P300000` }); });
    const outs = clean(inTurn(...[TASKS.b, TASKS.c, TASKS.d].map((id) => block(id, (b) => { b.ports.push({ id: `${id}-P300000`, name: `out_${b.name}`, place: 3, direction: 'out', type: { base: 'bool' } }); })))(base));
    // Two lines already give an order that neither had. That is asked, and the second person stores it as it is.
    const { merged: two, asks } = shownTogether(outs, wire(TASKS.c, TASKS.b)(outs), wire(TASKS.b, TASKS.d)(outs));
    expect(asks.map((q) => q.text).join()).toMatch(/an order now that neither of you had/);
    const r = together(outs, wire(TASKS.d, TASKS.c)(outs), two);
    expect('why' in r && r.why.join()).toMatch(/b, c and d lead round in a circle/);
  });

  it('both remove one block that had another name for one of them, and nobody is asked about a name of what is gone', () => {
    const gone = by((p) => edit.removeBlock(p, TASKS.b));
    const renamed = inTurn(by((p) => edit.renameBlock(p, TASKS.b, 'other')), gone);
    for (const [x, y] of [[gone, renamed], [renamed, gone]]) expect(together(base, x(base), y(base))).toMatchObject({ project: { removedIds: y(base).removedIds } });
  });

  it('a project without blocks gets no question and no note of them', () => {
    const none = clean(sampleProject());
    const named = (i: number, description: string): Project => ({ ...none, signals: none.signals.map((s, at) => (at === i ? { ...s, name: `${s.name}_x`, description } : s)) });
    const r = together(none, named(0, 'a'), named(1, 'b'));
    expect('notes' in r && r.notes.filter((n) => /block|order/.test(n))).toEqual([]);
    expect('project' in r && ('blocks' in r.project || 'blockPlaces' in r.project)).toBe(false);
    expect(together(none, named(0, 'a'), { ...none, ...{ blocks: withBlocks().blocks, blockTypes: withBlocks().blockTypes } })).toHaveProperty('project');
  });
});
