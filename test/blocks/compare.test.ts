// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import * as arranging from '../../src/core/blocks/arrange';
import * as edit from '../../src/core/blocks/edit';
import { addState } from '../../src/core/blocks/chart/edit';
import { chartPicture, logicPicture } from '../../src/webview/components/blocks/compare/inside';
import { conflictId } from '../../src/core/diff';
import { shownTogether } from '../../src/core/together';
import type { Project } from '../../src/core/model/types';
import { asking, differences, effects, questionsOf, resultOf, sentence, type Question } from '../../src/webview/components/blocks/compare/describe';
import { changedParents, marksIn, pictureOf } from '../../src/webview/components/blocks/compare/versions';
import { edgeNames } from '../../src/webview/components/blocks/drawing';
import { block } from './edits';
import { BLOCK, PORT } from './fixture';
import { by, inTurn, base, TASKS } from './mergeRows';

/** Issue 463: one arrangement for all versions, what is marked, and what is said of each question. */

const mine: Project = inTurn(block(BLOCK.monitor, (b) => { b.ports[0].from = PORT.execPitch; }), by((p) => edit.removeBlock(p, TASKS.b)))(base);
const stored: Project = inTurn(block(BLOCK.monitor, (b) => { b.ports[0].from = PORT.navState; }), by((p) => edit.setBlock(p, TASKS.b, { description: 'Kept by them.' })))(base);

const said = (b: Project, m: Project, s: Project, q: Question, side: 'local' | 'disk', choices = {}) => { const does = effects(b, m, s, q, choices); return [...does[side].wrong, ...does[side].so].join('\n'); };
const asked = (b: Project, m: Project, s: Project) => questionsOf(b, m, s, shownTogether(b, m, s).conflicts);
const places = (d: ReturnType<ReturnType<typeof pictureOf>['drawing']>) => new Map(d.boxes.map((x) => [x.id, [x.x, x.y, x.width, x.height]]));

describe('one arrangement for all versions', () => {
  // A block that only one version has, with a line, moves the others in an arrangement of its own.
  const more = inTurn(by((p) => edit.addBlock(p, { name: 'early', kind: 'code', parent: BLOCK.exec })), block(BLOCK.filter, (b) => { b.ports.push({ id: `${b.id}-P900000`, name: 'extra', place: 9, direction: 'in', type: { base: 'bool' } }); }))(base);
  const versions = [base, mine, stored, more];

  it('has every block and line at the same place in each, also where a version lacks a block or a port', () => {
    const picture = pictureOf(versions, BLOCK.exec, [stored]);
    const all = versions.map((_, i) => picture.drawing(i));
    const first = places(all[0]);
    expect(first.size).toBeGreaterThan(2);
    for (const d of all.slice(1)) for (const [id, at] of places(d)) if (first.has(id)) expect([id, at]).toEqual([id, first.get(id)]);
    const way = (i: number) => new Map(all[i].lines.map((l) => [`${l.id}<${l.from}`, l.points]));
    for (let i = 1; i < all.length; i += 1) for (const [key, points] of way(i)) if (way(0).has(key)) expect(points).toEqual(way(0).get(key));
  });

  it('keeps the places that are stored, and a moved block is no change', () => {
    const moved = { ...base, blockPlaces: [{ id: BLOCK.exec, at: { [BLOCK.filter]: { x: 900, y: 700 } } }] };
    const picture = pictureOf([base, moved], BLOCK.exec, [moved]);
    expect(places(picture.drawing(0)).get(BLOCK.filter)!.slice(0, 2)).toEqual([900, 700]);
    expect(marksIn(base, moved, BLOCK.exec).size).toBe(0);
    expect(changedParents([base, moved])).toEqual([]);
  });

  it('has room in a block for the longest name of any version', () => {
    const long = 'a_block_with_a_much_longer_name';
    const named = block(BLOCK.filter, (b) => { b.name = long; })(base);
    const width = (versions: Project[]) => pictureOf(versions, BLOCK.exec, []).drawing(0).boxes.find((b) => b.id === BLOCK.filter)!.width;
    expect(width([base, named])).toBe(width([named]));
    expect(width([base, named])).toBeGreaterThan(width([base]));
  });

  it('draws what only the version before has, where it was', () => {
    const picture = pictureOf([base, mine], TASKS.tasks, [base]);
    const d = picture.drawing(1, 0);
    expect(places(d).get(TASKS.b)).toEqual(places(picture.drawing(0)).get(TASKS.b));
    expect(marksIn(base, mine, TASKS.tasks).get(TASKS.b)).toEqual({ change: 'removed', word: 'removed' });
  });
});

describe('what is marked', () => {
  it('says new, removed, changed, moved and changed inside, and a changed line by itself', () => {
    const next = inTurn(
      by((p) => edit.addBlock(p, { name: 'log', kind: 'code', parent: TASKS.tasks })),
      by((p) => edit.setBlock(p, TASKS.a, { description: 'x' })),
      by((p) => edit.moveBlock(p, TASKS.inner, TASKS.crate)),
    )(base);
    const at = (parent: string) => [...marksIn(base, next, parent).values()].map((m) => m.word).sort();
    expect(at(TASKS.tasks)).toEqual(['changed', 'changed inside', 'changed inside', 'new']);
    expect(at(TASKS.box)).toEqual(['moved to crate']);
    expect(at(TASKS.crate)).toEqual(['moved from box']);
    const line = marksIn(base, block(BLOCK.monitor, (b) => { delete b.ports[0].delayed; })(base), BLOCK.exec);
    expect([...line]).toEqual([[`line ${PORT.value}`, { change: 'changed', word: 'changed' }]]);
  });

  it('marks a rate change at a port of a program, which no line feeds, and a block whose line inside leads from elsewhere', () => {
    const at = base.blocks!.find((b) => b.id === BLOCK.exec)!.ports.find((x) => x.direction === 'in')!.id;
    const own = block(BLOCK.exec, (b) => { const x = b.ports.find((y) => y.id === at)!; if (x.rateChange) delete x.rateChange; else x.rateChange = true; })(base);
    expect(marksIn(base, own, BLOCK.exec).get(at)?.word).toBe('changed');
    const logic = block(BLOCK.monitor, (b) => { b.ports.find((x) => x.direction === 'out')!.from = `${BLOCK.monitor}-E100001`; })(base);
    expect(marksIn(base, logic, BLOCK.exec).get(BLOCK.monitor)?.word).toBe('changed inside');
  });

  it('has room at the edge for the names that a port has in the ICD', () => {
    const own = pictureOf([base], BLOCK.exec, [base]);
    for (const e of own.drawing(0).edges) if (!e.out && e.icd) expect(e.x - own.bounds.x).toBeGreaterThan(edgeNames(e));
    expect(own.drawing(0).edges.some((e) => e.icd)).toBe(true);
  });

  it('lists a new port and its line as two things', () => {
    const id = `${BLOCK.exec}-P900001`;
    const next = block(BLOCK.exec, (b) => { b.ports.push({ id, name: 'extra', place: 9, direction: 'out', type: { base: 'double' }, from: PORT.altitude }); })(base);
    const at = differences(base, next).filter((x) => x.item === id);
    expect(at.map((x) => x.text)).toEqual(expect.arrayContaining(['Port exec.extra: new.', 'Line to exec.extra: new.']));
    expect(new Set(at.map((x) => x.key)).size).toBe(at.length);
  });

  it('is listed in names, without an ID', () => {
    const text = differences(base, mine).map((x) => x.text).join('\n');
    expect(text).toContain('Block b: removed.');
    expect(text).toContain('Line to monitor.value: changed.');
    expect(text).not.toMatch(/ICD-|undefined/);
  });
});

describe('each question', () => {
  const questions = asked(base, mine, stored);

  it('says what each person did, in names', () => {
    expect(questions.map((q) => q.title)).toEqual(['monitor.value: which line?', 'Keep b, or remove it?']);
    expect(questions[0].mine.join()).toBe('joined exec.pitch to monitor.value');
    expect(questions[0].theirs.join()).toBe('joined nav_filter.nav_state to monitor.value');
    expect(questions[1].mine.join()).toBe('removed the block b');
    expect(questions[1].theirs.join()).toContain('Kept by them.');
    expect(JSON.stringify(questions.map((q) => [q.title, q.mine, q.theirs]))).not.toMatch(/ICD-/);
  });

  it('says what each answer does to lines, order and rate, by the rules of the merge', () => {
    const [line, removal] = questions;
    const does = (q: typeof line, side: 'local' | 'disk') => said(base, mine, stored, q, side);
    expect(does(line, 'local')).toContain('monitor.value is fed by exec.pitch');
    expect(does(line, 'disk')).toContain('monitor.value is fed by nav_filter.nav_state');
    // Both run in one order and at one rate, and read the last step, so neither answer says it.
    expect(does(line, 'disk') + does(line, 'local')).not.toMatch(/Order in|runs at|last step|rate change/);
    const [late, now] = [mine, block(BLOCK.monitor, (b) => { delete b.ports[0].delayed; })(stored)];
    const other = asked(base, late, now).find((q) => q.item === PORT.value)!;
    expect(said(base, late, now, other, 'local')).toContain('monitor.value reads the value of the last step.');
    expect(said(base, late, now, other, 'disk')).toContain('monitor.value reads the value of this step.');
    expect(does(removal, 'local')).toContain('b is removed');
    expect(does(removal, 'disk')).not.toContain('b is removed');
  });

  it('says first what becomes an error by an answer, also one that a person had by themselves', () => {
    const does = effects(base, mine, stored, questions[0], {});
    expect(does.local.wrong.join('\n')).toMatch(/^The line from exec\.pitch to monitor\.value has ends that differ/);
    expect(does.disk.wrong.join('\n')).not.toMatch(/exec\.pitch/);
    expect(resultOf(base, mine, stored, { [questions[0].id]: 'local', [questions[1].id]: 'disk' }).wrong.join('\n')).toMatch(/exec\.pitch to monitor\.value has ends that differ/);
  });

  it('says the order where the two answers give another one', () => {
    const two = block(TASKS.d, (b) => { b.order = 2; })(base);
    const [m, s] = [4, 1].map((n) => block(TASKS.c, (b) => { b.order = n; })(two));
    const q = asked(two, m, s)[0];
    expect(said(two, m, s, q, 'local')).toMatch(/The order of c is 4\.[^]*Order in tasks: 1 d, 2 c/);
    expect(said(two, m, s, q, 'disk')).toMatch(/The order of c is 1\.[^]*Order in tasks: 1 c, 2 d/);
  });

  it('has what a person typed in quotes, with one full stop', () => {
    const text = `${questions[1].theirs.join()}`;
    expect(text).toBe('set the description of b to "Kept by them."');
    expect(sentence(questions[1].theirs)).toBe('set the description of b to "Kept by them."');
    expect(sentence(['a', 'b'])).toBe('a; b.');
  });

  it('asks about requirements, descriptions, LRUs and types, and each answer says its value', () => {
    const edits = (n: string): Project => inTurn(
      block(BLOCK.filter, (b) => { b.description = `Of ${n}`; b.lowLevel![0].title = `Title ${n}`; }),
      block(BLOCK.exec, (b) => { b.lrus = [base.devices[n === 'one' ? 1 : 2].uid!]; }),
      (p) => ({ ...p, blockTypes: p.blockTypes!.map((t, i) => (i ? t : { ...t, description: `Type ${n}` })) as Project['blockTypes'] }),
    )(base);
    const [m, s] = [edits('one'), edits('two')];
    const all = asked(base, m, s);
    expect(all).toHaveLength(4);
    const text = all.map((q) => [q.title, ...q.mine, said(base, m, s, q, 'local')].join('\n')).join('\n');
    for (const x of ['"Of one"', '"Title one"', '"Type one"', `exec runs on ${base.devices[1].id}.`, 'Which LRUs run exec?', 'requirement LLR-1 of nav_filter: which title?']) expect(text).toContain(x);
    expect(text).not.toMatch(/ICD-|undefined/);
  });

  it('shows a question about the line to an out port of a parent inside that parent, at the line', () => {
    const out = base.blocks!.find((b) => b.id === BLOCK.exec)!.ports.find((x) => x.direction === 'out' && x.from)!;
    const to = (id: string) => block(BLOCK.exec, (b) => { b.ports.find((x) => x.id === out.id)!.from = id; })(base);
    const q = asked(base, to(PORT.altitude), to(PORT.navState))[0];
    expect([q.parent, q.item]).toEqual([BLOCK.exec, out.id]);
    expect([...asking([base], [q], BLOCK.exec)]).toEqual([`line ${out.id}`]);
  });

  it('says of a removed block what goes with it, its requirements too', () => {
    const gone = by((p) => edit.removeBlock(p, BLOCK.filter))(base);
    const changed = by((p) => edit.setBlock(p, BLOCK.filter, { description: 'Theirs.' }))(base);
    const q = asked(base, gone, changed)[0];
    const text = said(base, gone, changed, q, 'local');
    expect(text).toContain('nav_filter is removed, and its requirements LLR-1, HLR-1 with it.');
    expect(text).toMatch(/monitor\.value has no line|is gone/);
    expect(said(base, gone, changed, q, 'disk')).toContain('Requirements of nav_filter: LLR-1, HLR-1.');
    expect(text).not.toMatch(/ICD-|undefined/);
  });

  it('asks again when the value that was answered about is another one', () => {
    const again = asked(base, mine, block(BLOCK.monitor, (b) => { b.ports[0].from = PORT.altitude; delete b.ports[0].delayed; })(stored));
    expect(again[0].id).toBe(questions[0].id);
    expect(again[0].key).not.toBe(questions[0].key);
    expect(again[1].key).toBe(questions[1].key);
  });

  it('has a result that says how the program runs against what is stored', () => {
    const choices = Object.fromEntries(shownTogether(base, mine, stored).conflicts.map((c) => [conflictId(c), 'local' as const]));
    const result = resultOf(base, mine, stored, choices);
    expect(result.runs.join('\n')).toMatch(/b does not run in tasks any more/);
    expect(result.merged.blocks!.some((b) => b.id === TASKS.b)).toBe(false);
  });
});

describe('a large diagram', () => {
  /** 300 blocks in a chain of lines, and another version with 30 of them changed. */
  const N = 300;
  const id = (n: number) => `ICD-BLK-${500000 + n}`;
  const large: Project = {
    ...base,
    blocks: [
      { id: id(0), name: 'all', kind: 'parent' as const, rateHz: 10, ports: [] },
      ...Array.from({ length: N }, (_, i) => ({
        id: id(i + 1), name: `b${i}`, kind: 'code' as const, parent: id(0),
        ports: [{ id: `${id(i + 1)}-P1`, name: 'x', place: 1, direction: 'in' as const, type: { base: 'double' }, ...(i % 10 ? { from: `${id(i)}-P2` } : {}) }, { id: `${id(i + 1)}-P2`, name: `y${i}`, place: 2, direction: 'out' as const, type: { base: 'double' } }],
      })),
    ] as unknown as Project['blocks'],
    blockPlaces: undefined,
  };
  const other = { ...large, blocks: large.blocks!.map((b, i) => (i && i % 10 === 5 ? { ...b, description: 'changed' } : b)) };

  it('looks for the ways of the lines once, and another version is drawn without looking again', () => {
    const calls = vi.spyOn(arranging, 'arrange');
    const picture = pictureOf([large, other], id(0), [large]);
    // One to size the boxes, without a line, and one for all lines.
    expect(calls.mock.calls.map(([d]) => d.lines.length)).toEqual([0, 270]);
    picture.drawing(1, 0);
    // Each version is handed the ways, so that none is looked for again.
    for (const [d, previous] of calls.mock.calls.slice(2)) expect(previous?.lines).toHaveLength(d.lines.length);
    const so = calls.mock.calls.length;
    picture.drawing(1, 0);
    picture.drawing(0);
    expect(calls.mock.calls).toHaveLength(so);
    calls.mockRestore();
    expect(marksIn(large, other, id(0)).size).toBe(30);
  });
});

describe('inside a chart and a logic block', () => {
  const [active, back] = [`${BLOCK.modes}-S100002`, `${BLOCK.modes}-T100002`];
  const [high, wait] = [`${BLOCK.monitor}-E100001`, `${BLOCK.monitor}-E100002`];
  const own = inTurn(
    block(BLOCK.modes, (b) => { b.chart!.states.find((s) => s.id === active)!.name = 'Working_with_a_much_longer_name'; b.chart!.transitions = b.chart!.transitions.filter((t) => t.id !== back); }),
    block(BLOCK.monitor, (b) => { (b.logic!.elements[0] as { value: string[] }).value = ['80']; }),
  )(base);
  const other = inTurn(
    by((p) => addState(p, BLOCK.modes, { name: 'Failed' })),
    block(BLOCK.modes, (b) => { b.chart!.states.find((s) => s.id === active)!.name = 'Running'; }),
    block(BLOCK.monitor, (b) => { (b.logic!.elements[0] as { value: string[] }).value = ['90']; delete b.logic!.elements[1].from; }),
  )(base);
  const versions = [base, own, other];

  it('has every state and element at the same place in each version', () => {
    const chart = chartPicture(versions, BLOCK.modes, [other]);
    const states = versions.map((_, i) => new Map(chart.drawing(i).states.map((s) => [s.id, [s.x, s.y, s.w, s.h]])));
    expect(states[0].size).toBe(2);
    expect(states[2].size).toBe(3);
    for (const [id, at] of states[0]) { expect(states[1].get(id)).toEqual(at); expect(states[2].get(id)).toEqual(at); }
    expect(chart.drawing(1, 0).transitions.map((t) => t.id)).toContain(back);
    expect(chart.drawing(1).transitions.map((t) => t.id)).not.toContain(back);

    const logic = logicPicture(versions, BLOCK.monitor, [other]);
    const at = versions.map((_, i) => logic.drawing(i));
    const places = at.map((d) => [...d.elements.map((e) => [e.id, e.x, e.y]), ...d.edges.map((e) => [e.id, e.x, e.y])]);
    expect(places[1]).toEqual(places[0]);
    expect(places[2]).toEqual(places[0]);
    expect(at[2].lines.length).toBe(at[0].lines.length - 1);
    expect(logic.drawing(2, 0).lines.length).toBe(at[0].lines.length);
    // Each line to an out port, and from an in port, ends at that port.
    for (const d of at) for (const e of d.edges) for (const l of d.lines) {
      if (l.id === e.id) expect(l.points.at(-1)!.y).toBe(e.y);
      if (l.from === e.id) expect(l.points[0].y).toBe(e.y);
    }
  });

  it('marks and lists what differs there, in names', () => {
    expect(changedParents([base, own])).toEqual(expect.arrayContaining([BLOCK.modes, BLOCK.monitor, BLOCK.exec]));
    expect([...marksIn(base, own, BLOCK.modes)].map(([id, m]) => [id, m.word]).sort()).toEqual([[active, 'changed'], [back, 'removed']]);
    expect(marksIn(base, other, BLOCK.monitor).get(`line ${wait}.1`)?.word).toBe('removed');
    expect(marksIn(base, other, BLOCK.monitor).get(high)?.word).toBe('changed');
    const text = differences(base, own).map((x) => x.text).join('\n');
    expect(text).toMatch(/State modes\.Working_with_a_much_longer_name: changed/);
    expect(text).toMatch(/Transition modes\..*: removed\./);
    expect(text).toMatch(/Element monitor\.too_high: changed/);
    expect(text).not.toMatch(/ICD-|undefined|not drawn/);
  });

  it('shows a question about the inside in that diagram, at the thing', () => {
    const questions = asked(base, own, other);
    const at = questions.map((q) => [q.parent, q.item]);
    expect(at).toEqual(expect.arrayContaining([[BLOCK.modes, active], [BLOCK.monitor, high]]));
    const state = questions.find((q) => q.item === active)!;
    expect([...asking(versions, [state], BLOCK.modes)]).toEqual([active]);
    expect(said(base, own, other, state, 'disk')).toContain('The name of modes.Working_with_a_much_longer_name is Running.');
    expect(questions.map((q) => q.title)).toContain('monitor.too_high: which value?');
    expect(said(base, own, other, questions.find((q) => q.item === high)!, 'disk')).toContain('monitor.too_high does: > 90 ft.');
    expect(JSON.stringify(questions.map((q) => [q.title, q.mine, q.theirs, effects(base, own, other, q, {})]))).not.toMatch(/ICD-|undefined/);
  });
});
