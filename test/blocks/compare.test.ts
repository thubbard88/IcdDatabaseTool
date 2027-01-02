// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import * as arranging from '../../src/core/blocks/arrange';
import * as edit from '../../src/core/blocks/edit';
import { conflictId } from '../../src/core/diff';
import { shownTogether } from '../../src/core/together';
import type { Project } from '../../src/core/model/types';
import { differences, effects, questionsOf, resultOf } from '../../src/webview/components/blocks/compare/describe';
import { changedParents, marksIn, pictureOf } from '../../src/webview/components/blocks/compare/versions';
import { block } from './edits';
import { BLOCK, PORT } from './fixture';
import { by, inTurn, base, TASKS } from './mergeRows';

/** Issue 463: one arrangement for all versions, what is marked, and what is said of each question. */

const mine: Project = inTurn(block(BLOCK.monitor, (b) => { b.ports[0].from = PORT.execPitch; }), by((p) => edit.removeBlock(p, TASKS.b)))(base);
const stored: Project = inTurn(block(BLOCK.monitor, (b) => { b.ports[0].from = PORT.navState; }), by((p) => edit.setBlock(p, TASKS.b, { description: 'Kept by them.' })))(base);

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
    const does = (q: typeof line, side: 'local' | 'disk') => effects(base, mine, stored, q, { [q.id]: side }).join('\n');
    expect(does(line, 'local')).toContain('monitor.value is fed by exec.pitch');
    expect(does(line, 'disk')).toContain('monitor.value is fed by nav_filter.nav_state');
    expect(does(line, 'disk')).toContain('Order in exec: 1 nav_filter, 2 monitor, 3 modes.');
    expect(does(line, 'disk')).toContain('monitor runs at 25 Hz, from step 2.');
    expect(does(removal, 'local')).toContain('b is removed');
    expect(does(removal, 'disk')).not.toContain('b is removed');
  });

  it('says of a removed block what goes with it, its requirements too', () => {
    const gone = by((p) => edit.removeBlock(p, BLOCK.filter))(base);
    const changed = by((p) => edit.setBlock(p, BLOCK.filter, { description: 'Theirs.' }))(base);
    const q = asked(base, gone, changed)[0];
    const text = effects(base, gone, changed, q, { [q.id]: 'local' }).join('\n');
    expect(text).toContain('nav_filter is removed, and its requirements LLR-1, HLR-1 with it.');
    expect(text).toMatch(/monitor\.value has no line|is gone/);
    expect(effects(base, gone, changed, q, { [q.id]: 'disk' }).join('\n')).toContain('Requirements of nav_filter: LLR-1, HLR-1.');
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
