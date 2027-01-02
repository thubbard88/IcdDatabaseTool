// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as chartEdit from '../../../src/core/blocks/chart/edit';
import { chartFaults } from '../../../src/core/blocks/chart/faults';
import { chartOf } from '../../../src/core/blocks/chart/record';
import { renamePort, setPort, type Result } from '../../../src/core/blocks/edit';
import { blockById } from '../../../src/core/blocks/find';
import type { Project } from '../../../src/core/model/types';
import { pendingChanges } from '../../../src/core/changes';
import { designOf } from '../../../src/core/stored/migrate';
import { stored } from '../../../src/core/stored/names';
import { movedChart } from '../../../src/webview/components/chart/ChartView';
import { drawChart } from '../../../src/webview/components/chart/layout';
import { sampleProject } from '../../../src/webview/model/sample';
import { BLOCK, PORT, withBlocks } from '../fixture';

/* Issue #447: the edits of a chart. */

const ID = BLOCK.modes;
const [STANDBY, ACTIVE] = [`${ID}-S100001`, `${ID}-S100002`];
const [GO, BACK] = [`${ID}-T100001`, `${ID}-T100002`];
const done = (r: Result) => { if ('refused' in r) throw new Error(r.refused); return r; };
const why = (r: Result) => ('refused' in r ? r.refused : undefined);
const chart = (p: Project) => blockById(p, ID)!.chart!;
const state = (p: Project, id: string) => chart(p).states.find((s) => s.id === id)!;
const move = (p: Project, id: string) => chart(p).transitions.find((t) => t.id === id)!;

/** The fixture with a number that has a unit: an in port in m. */
function withAltitude(): Project {
  const p = withBlocks();
  return { ...p, blocks: p.blocks!.map((b) => (b.id !== ID ? b : { ...b, ports: [...b.ports, { id: `${ID}-P100003`, name: 'alt', place: 3, direction: 'in' as const, type: { base: 'double', unit: 'm' } }] })) as Project['blocks'] };
}
const ALT = `${ID}-P100003`;
const inFeet = (p: Project) => done(setPort(p, ALT, { type: { base: 'double', unit: 'ft' } })).project;
const faultsOf = (p: Project) => chartFaults(chartOf(p, ID), 0.01);

describe('states', () => {
  it('gets the default transition when it is the first of its level, and only then', () => {
    let p = done(chartEdit.addState(withBlocks(), ID, { name: 'Off', outer: ACTIVE })).project;
    const off = chart(p).states.find((s) => s.name === 'Off')!.id;
    expect(state(p, ACTIVE).start).toBe(off);
    p = done(chartEdit.addState(p, ID, { name: 'On', outer: ACTIVE })).project;
    expect(state(p, ACTIVE).start).toBe(off);
    expect(chart(p).start).toBe(STANDBY);
  });

  it('is refused with a sentence', () => {
    const p = withBlocks();
    expect(why(chartEdit.addState(p, ID, { name: 'Active' }))).toBe('There is a state Active at this level already. Give it another name.');
    expect(why(chartEdit.addState(p, ID, { name: ' ' }))).toBe('A state needs a name.');
    expect(why(chartEdit.addState(p, BLOCK.filter, { name: 'x' }))).toMatch(/chart block/);
    expect(why(chartEdit.moveState(p, ID, ACTIVE, ACTIVE))).toMatch(/inside itself/);
    expect(chartEdit.renameState(p, ID, ACTIVE, 'Active')).toEqual({ project: p });
  });

  it('goes with its substates, its transitions, the default transitions to it and its places', () => {
    let p = done(chartEdit.addState(withBlocks(), ID, { name: 'Off', outer: ACTIVE })).project;
    const off = chart(p).states.find((s) => s.name === 'Off')!.id;
    p = { ...p, blockPlaces: [...p.blockPlaces!, { id: ID, at: { [ACTIVE]: { x: 1, y: 1 }, [off]: { x: 2, y: 2 }, [STANDBY]: { x: 3, y: 3 } } }] };
    const r = done(chartEdit.removeState(p, ID, ACTIVE));
    expect(r.gone!.map((g) => g.text)).toEqual(['State Active.', 'State Off.', 'The transition from Standby to Active.', 'The transition from Active to Standby.']);
    expect(chart(r.project)).toMatchObject({ transitions: [], states: [{ id: STANDBY }], start: STANDBY });
    expect(r.project.blockPlaces!.find((x) => x.id === ID)!.at).toEqual({ [STANDBY]: { x: 3, y: 3 } });
    expect(Object.keys(r.project.removedIds!)).toEqual(expect.arrayContaining([ACTIVE, off, GO, BACK]));
    const last = done(chartEdit.removeState(r.project, ID, STANDBY));
    expect(last.gone!.map((g) => g.text)).toContain('The default transition of the top level.');
    expect('chart' in blockById(last.project, ID)!).toBe(false);
  });

  it('moves into another one without making two transitions of one order', () => {
    // Active to Standby becomes a transition to an outer state, and stays one that does not go inside.
    let p = done(chartEdit.addTransition(withBlocks(), ID, { from: STANDBY, to: STANDBY })).project;
    expect(chart(p).transitions.map((t) => t.order).sort()).toEqual([1, 1, 2]);
    // Standby to Active is then an inner transition, beside nothing, and the one to itself stays number 2.
    p = done(chartEdit.moveState(p, ID, ACTIVE, STANDBY)).project;
    expect(state(p, ACTIVE).outer).toBe(STANDBY);
    expect(state(p, STANDBY).start).toBe(ACTIVE);
    const inner = done(chartEdit.addTransition(p, ID, { from: STANDBY, to: ACTIVE }));
    expect(move(inner.project, inner.id!).order).toBe(2);
    // Out again: the two inner ones become ones that leave, beside the one to itself, which has their number.
    const out = done(chartEdit.moveState(inner.project, ID, ACTIVE, undefined));
    expect(faultsOf(out.project).filter((f) => f.kind === 'same-order')).toEqual([]);
    expect(out.gone!.map((g) => g.text).join(' ')).toMatch(/now has the order 3/);
    expect(out.gone!.map((g) => g.text).join(' ')).toMatch(/default transition of state Standby is gone/);
  });
});

describe('transitions', () => {
  it('takes the next order of its sort, and another one when it is asked', () => {
    let p = done(chartEdit.addTransition(withBlocks(), ID, { from: STANDBY, to: STANDBY, condition: ' alarm ' })).project;
    const self = chart(p).transitions.find((t) => t.from === t.to)!;
    expect(self).toMatchObject({ order: 2, condition: 'alarm' });
    p = done(chartEdit.setTransitionOrder(p, ID, self.id, 1)).project;
    expect([move(p, self.id).order, move(p, GO).order, move(p, BACK).order]).toEqual([1, 2, 1]);
    expect(why(chartEdit.setTransitionOrder(p, ID, self.id, 0))).toBe('An order is a whole number from 1.');
    const ends = done(chartEdit.setEnds(p, ID, BACK, { from: STANDBY }));
    expect(move(ends.project, BACK).order).toBe(3);
  });

  it('comes before the one that has the number now, also where a number is missing after a removal', () => {
    let p = withBlocks();
    for (const condition of ['alarm', '!alarm']) p = done(chartEdit.addTransition(p, ID, { from: STANDBY, to: STANDBY, condition })).project;
    p = done(chartEdit.removeTransition(p, ID, GO)).project;
    const [second, third] = chart(p).transitions.filter((t) => t.from === STANDBY).sort((a, b) => a.order - b.order);
    // The numbers stay as they are, and the evaluator uses the same ones.
    expect([second.order, third.order]).toEqual([2, 3]);
    const up = done(chartEdit.setTransitionOrder(p, ID, third.id, 2)).project;
    expect([move(up, third.id).order, move(up, second.id).order]).toEqual([1, 2]);
    const down = done(chartEdit.setTransitionOrder(p, ID, second.id, 3)).project;
    expect([move(down, third.id).order, move(down, second.id).order]).toEqual([1, 2]);
  });

  it('are named when a state that moves makes them inner ones, or no inner ones any more', () => {
    const into = done(chartEdit.moveState(withBlocks(), ID, ACTIVE, STANDBY));
    expect(into.gone!.map((g) => g.text)).toEqual(['The transition from Standby to Active is an inner transition now and does not leave Standby.']);
    const out = done(chartEdit.moveState(into.project, ID, ACTIVE, undefined));
    expect(out.gone!.map((g) => g.text)).toContain('The transition from Standby to Active is no inner transition any more and leaves its source.');
  });

  it('keeps a condition as typed also when it is wrong', () => {
    const p = done(chartEdit.setCondition(withBlocks(), ID, GO, 'alarm &&')).project;
    expect(move(p, GO).condition).toBe('alarm &&');
    const empty = done(chartEdit.setCondition(p, ID, GO, '  ')).project;
    expect('condition' in move(empty, GO)).toBe(false);
  });

  it('stores the unit of a number that is typed', () => {
    const p = done(chartEdit.setCondition(withAltitude(), ID, GO, 'alt > 50')).project;
    expect(move(p, GO).units).toEqual({ [ALT]: 'm' });
    const none = done(chartEdit.setCondition(p, ID, GO, 'alarm')).project;
    expect('units' in move(none, GO)).toBe(false);
  });

  it('never takes over a number that was written for another unit', () => {
    const was = inFeet(done(chartEdit.setCondition(withAltitude(), ID, GO, 'alt > 50')).project);
    for (const text of ['alt >= 50', 'alarm && alt > 50', 'alt > 50 && alt < 90']) {
      expect(move(done(chartEdit.setCondition(was, ID, GO, text)).project, GO).units, text).toEqual({ [ALT]: 'm' });
    }
    // Also after a text that could not be read.
    const broken = done(chartEdit.setCondition(was, ID, GO, 'alt > 50 &&')).project;
    expect(move(done(chartEdit.setCondition(broken, ID, GO, 'alt > 50')).project, GO).units).toEqual({ [ALT]: 'm' });
    // Also one that had no unit, when its port got one while the text could not be read.
    const bare = done(setPort(withAltitude(), ALT, { type: { base: 'double' } })).project;
    const wrong = done(chartEdit.setCondition(bare, ID, GO, 'alt > 50 &&')).project;
    const mended = (p: Project) => done(chartEdit.setCondition(p, ID, GO, 'alt > 50')).project;
    expect(faultsOf(mended(inFeet(wrong))).map((f) => f.kind)).toContain('old-unit');
    expect(faultsOf(mended(wrong)).map((f) => f.kind)).not.toContain('old-unit');
    // And one that was typed in a text that could not be read from the start: in the unit of then.
    const metres = done(chartEdit.setCondition(withAltitude(), ID, GO, 'alt > 50 &&')).project;
    expect(move(metres, GO).units).toEqual({ [ALT]: 'm' });
    expect(faultsOf(mended(metres)).map((f) => f.kind)).not.toContain('old-unit');
    expect(faultsOf(mended(inFeet(metres))).map((f) => f.kind)).toContain('old-unit');
    // Also when the number goes to another port, which has the new unit.
    const renamed = done(renamePort(was, ALT, 'height')).project;
    expect(move(renamed, GO)).toMatchObject({ condition: 'height > 50', units: { [ALT]: 'm' } });
    expect(faultsOf(was).map((f) => f.kind)).toContain('old-unit');
    // A new number is in the unit that the port has now, and so is a confirmed one.
    expect(move(done(chartEdit.setCondition(was, ID, GO, 'alt > 164')).project, GO).units).toEqual({ [ALT]: 'ft' });
    const confirmed = done(chartEdit.confirmCondition(was, ID, GO)).project;
    expect(move(confirmed, GO).units).toEqual({ [ALT]: 'ft' });
    expect(faultsOf(confirmed).map((f) => f.kind)).not.toContain('old-unit');
  });
});

describe('actions', () => {
  const out = (p: Project) => done(setPort(p, PORT.mode, { type: { base: 'double', unit: 'm' }, initial: undefined })).project;

  it('sets a port once in each list, and only an out port', () => {
    const p = withBlocks();
    expect(why(chartEdit.setAction(p, ID, STANDBY, 'entry', { port: PORT.mode, value: 'Mode::Active' }))).toBe('The entry actions of state Standby set mode already. One list sets a port once.');
    expect(why(chartEdit.setAction(p, ID, STANDBY, 'exit', { port: PORT.modesAlarm, value: 'true' }))).toMatch(/out port/);
    expect(why(chartEdit.setAction(p, ID, STANDBY, 'exit', { port: PORT.mode, value: ' ' }))).toMatch(/needs a value/);
    const added = done(chartEdit.setAction(p, ID, STANDBY, 'exit', { port: PORT.mode, value: ' Mode::Active ' }));
    expect(state(added.project, STANDBY).exit).toEqual([{ id: added.id, port: PORT.mode, value: 'Mode::Active' }]);
    const removed = done(chartEdit.removeAction(added.project, ID, STANDBY, added.id!));
    expect('exit' in state(removed.project, STANDBY)).toBe(false);
    expect(removed.project.removedIds![added.id!]).toBeDefined();
  });

  it('keeps the unit of a number until it is confirmed', () => {
    const added = done(chartEdit.setAction(out(withBlocks()), ID, ACTIVE, 'exit', { port: PORT.mode, value: '5' }));
    const id = added.id!;
    const action = (p: Project) => state(p, ACTIVE).exit![0];
    expect(action(added.project).unit).toBe('m');
    const feet = done(setPort(added.project, PORT.mode, { type: { base: 'double', unit: 'ft' } })).project;
    expect(chartEdit.setAction(feet, ID, ACTIVE, 'exit', { id, port: PORT.mode, value: '5' })).toMatchObject({ project: feet });
    expect(action(done(chartEdit.setAction(feet, ID, ACTIVE, 'exit', { id, port: PORT.mode, value: '16' })).project).unit).toBe('ft');
    expect(action(done(chartEdit.confirmAction(feet, ID, ACTIVE, id)).project).unit).toBe('ft');
  });
});

describe('places', () => {
  const sample = withBlocks();
  const committed: Project = { ...sample, committed: designOf(stored(sample)) };

  it('never puts one state on another, and gives the same drawing for the same chart', () => {
    let p = sample;
    for (let i = 0; i < 12; i++) p = done(chartEdit.addState(p, ID, { name: `s${i}`, ...(i % 3 === 0 && { outer: ACTIVE }) })).project;
    const drawn = drawChart(p, blockById(p, ID)!);
    expect(drawChart(p, blockById(p, ID)!)).toEqual(drawn);
    for (const a of drawn.states) {
      for (const b of drawn.states) {
        if (a.id >= b.id || a.inside !== b.inside) continue;
        expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `${a.name} on ${b.name}`).toBe(false);
      }
    }
    for (const s of drawn.states) {
      if (s.inside === undefined) continue;
      const o = drawn.states.find((x) => x.id === s.inside)!;
      expect(s.x > o.x && s.y > o.y && s.x + s.w < o.x + o.w && s.y + s.h < o.y + o.h, `${s.name} inside ${o.name}`).toBe(true);
    }
  });

  it('a move is no change of the design', () => {
    const moved = movedChart(committed, ID, [ACTIVE], 300, 200);
    expect(moved.blockPlaces).not.toBe(committed.blockPlaces);
    expect(moved.blocks).toBe(committed.blocks);
    expect(pendingChanges(moved)).toEqual(pendingChanges(committed));
  });

  it('a state that is set on another one moves on', () => {
    const at = drawChart(sample, blockById(sample, ID)!).places;
    const moved = movedChart(sample, ID, [ACTIVE], at[STANDBY].x - at[ACTIVE].x, at[STANDBY].y - at[ACTIVE].y);
    const now = moved.blockPlaces!.find((x) => x.id === ID)!.at;
    expect(now[STANDBY]).toEqual(at[STANDBY]);
    expect(now[ACTIVE].y).toBeGreaterThan(at[STANDBY].y);
  });

  it('draws what a merge can leave, and ends', () => {
    const p = withBlocks();
    const broken: Project = { ...p, blocks: p.blocks!.map((b) => (b.id !== ID ? b : { ...b, chart: { start: 'x', states: [{ id: STANDBY, name: 'A', outer: ACTIVE, start: STANDBY }, { id: ACTIVE, name: 'B', outer: STANDBY }, { id: ACTIVE, name: 'C' }], transitions: [{ id: GO, from: STANDBY, to: 'gone', order: 1 }] } })) as Project['blocks'] };
    const drawn = drawChart(broken, blockById(broken, ID)!);
    expect(drawn.states).toHaveLength(2);
    expect(drawn.transitions).toEqual([]);
    expect(drawn.leftOut.length).toBeGreaterThan(2);
    expect(sampleProject().blocks).toBeUndefined();
  });
});
