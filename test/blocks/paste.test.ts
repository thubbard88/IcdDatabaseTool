// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as edit from '../../src/core/blocks/edit';
import { blockById, blocksOf, childrenOf, linesOf } from '../../src/core/blocks/find';
import type { Project } from '../../src/core/model/types';
import { fromFiles, toFiles } from '../present';
import { designOf } from '../../src/core/stored/migrate';
import { stored } from '../../src/core/stored/names';
import { sampleProject } from '../../src/webview/model/sample';
import { BLOCK, PORT, TYPE, withBlocks } from './fixture';

/* Issue #441: copies of blocks, with what is inside. */

const project = withBlocks();
type Pasted = { project: Project; id: string; ids: string[]; gone?: edit.Gone[] };
const paste = (p: Project, ids: string[], parent?: string, from: Project = p) => edit.pasteBlocks(p, { from, ids, parent }) as Pasted;
const idsIn = (x: unknown) => [...new Set(JSON.stringify(x).match(/ICD-BLK-\d{6}/g))];

describe('copies of blocks', () => {
  it('have new IDs, a name of their own and the lines among them, and name what they do not have', () => {
    const r = paste(project, [BLOCK.filter, BLOCK.monitor, BLOCK.modes], BLOCK.exec);
    expect(r.ids).toHaveLength(3);
    const copies = r.ids.map((id) => blockById(r.project, id)!);
    expect(copies.map((b) => b.name).sort()).toEqual(['modes_2', 'monitor_2', 'nav_filter_2']);
    // Nothing in a copy leads to a block that was copied.
    const copied = [BLOCK.filter, BLOCK.monitor, BLOCK.modes] as string[];
    for (const id of idsIn(copies)) expect(copied).not.toContain(id);
    const [filter, monitor] = ['nav_filter_2', 'monitor_2'].map((name) => copies.find((b) => b.name === name)!);
    expect(monitor.ports.find((x) => x.name === 'value')!.from).toBe(filter.ports.find((x) => x.name === 'baro_alt')!.id);
    // The line from the parent is left out, and said.
    expect(filter.ports.find((x) => x.name === 'pitch')!.from).toBeUndefined();
    const words = r.gone!.map((g) => g.text);
    expect(words).toContain('The line from exec.pitch to nav_filter.pitch.');
    expect(words).toContain('The line from monitor.alarm to exec.alarm.');
    // The set order of nav_filter is taken by nav_filter itself.
    expect(words).toContain('The copy of exec.nav_filter has no set order.');
    expect(monitor.logic!.elements[1].from!['1']).toBe(monitor.logic!.elements[0].id);
    const chart = copies.find((b) => b.name === 'modes_2')!;
    expect(chart.chart!.start).toBe(chart.chart!.states[0].id);
    expect(chart.chart!.states[0].entry![0].port).toBe(chart.ports.find((x) => x.name === 'mode')!.id);
    expect(linesOf(r.project, BLOCK.exec).length).toBeGreaterThan(linesOf(project, BLOCK.exec).length);
  });

  it('own no requirement and have no source, so that nothing is owned twice', () => {
    const r = paste(project, [BLOCK.filter], BLOCK.exec);
    const copy = blockById(r.project, r.id)!;
    expect(copy.lowLevel).toBeUndefined();
    expect(copy.highLevel).toEqual(blockById(project, BLOCK.filter)!.highLevel);
    expect(copy.source).toEqual({ form: 'class' });
    expect(r.gone!.map((g) => g.text)).toContain('The copy of exec.nav_filter does not own LLR-1. Each low-level requirement has one owner.');
  });

  it('of a root block hold all that is inside, run on no LRU and can be written and read again', () => {
    const r = paste(project, [BLOCK.exec, BLOCK.filter]);
    // nav_filter is inside exec, so it is copied once.
    expect(r.ids).toHaveLength(1);
    const copy = blockById(r.project, r.id)!;
    expect([copy.name, copy.parent, copy.lrus, copy.ports.some((x) => x.icd)]).toEqual(['exec_2', undefined, undefined, false]);
    expect(childrenOf(r.project, copy.id).map((b) => b.name).sort()).toEqual(['modes', 'monitor', 'nav_filter']);
    expect(linesOf(r.project, copy.id)).toHaveLength(linesOf(project, BLOCK.exec).length);
    expect(r.project.blockPlaces!.find((d) => d.id === copy.id)!.at).not.toEqual({});
    const p = sampleProject();
    const clean = fromFiles(toFiles(stored({ ...p, committed: designOf(stored(p)), commitDraft: '' })));
    const whole = { ...r.project, ...{ committed: clean.committed } };
    expect(fromFiles(toFiles(whole)).blocks).toEqual(r.project.blocks);
  });

  it('stand below all that has a place there, and can be made of a block that is gone by now', () => {
    const removed = (edit.removeBlock(project, BLOCK.filter) as { project: Project }).project;
    const r = paste(removed, [BLOCK.filter], BLOCK.exec, project);
    expect(blockById(r.project, r.id)!.name).toBe('nav_filter');
    const { [r.id]: at, ...others } = r.project.blockPlaces!.find((d) => d.id === BLOCK.exec)!.at;
    expect(at.x).toBe(project.blockPlaces!.find((d) => d.id === BLOCK.exec)!.at[BLOCK.filter].x);
    expect(at.y).toBeGreaterThanOrEqual(Math.max(...Object.values(others).map((o) => o.y)) + 160);
  });

  it('beside the root blocks have no line between them, as roots have no neighbours', () => {
    const r = paste(project, [BLOCK.filter, BLOCK.monitor]);
    const monitor = r.ids.map((id) => blockById(r.project, id)!).find((b) => b.name === 'monitor')!;
    expect(monitor.ports.find((x) => x.name === 'value')!.from).toBeUndefined();
    expect(r.gone!.map((g) => g.text)).toContain('The line from nav_filter.baro_alt to monitor.value.');
  });

  it('are made also of a block whose name is wrong, as after a merge, without going on for ever', () => {
    const wrong = { ...project, blocks: project.blocks!.map((b) => (b.id === BLOCK.filter ? { ...b, name: 'a b' } : b)) };
    const r = paste(wrong, [BLOCK.filter], BLOCK.exec);
    expect(blockById(r.project, r.id)!.name).toBe('a b_2');
  });

  it('take the names that types and values have by now, and are refused when one of them is gone', () => {
    const mode = project.blockTypes!.find((t) => t.id === TYPE.mode)!;
    const only = (p: Project) => (edit.removeBlock(p, BLOCK.modes) as { project: Project }).project;
    const renamed = edit.setBlockType(only(project), { ...mode, name: 'Phase', values: mode.values!.map((v) => (v.name === 'Active' ? { ...v, name: 'Busy' } : v)) }) as { project: Project };
    const r = paste(renamed.project, [BLOCK.modes], BLOCK.exec, project);
    const states = blockById(r.project, r.id)!.chart!.states;
    expect(states.flatMap((s) => [...(s.entry ?? []), ...(s.during ?? [])].map((a) => a.value)).sort()).toEqual(['Phase::Busy', 'Phase::Standby']);
    const refused = { refused: 'A type, or a value of an enumeration, that the copied blocks use is not there any more. Copy them again.' };
    // Active is only in the text of the chart.
    const less = edit.setBlockType(only(project), { ...mode, values: mode.values!.slice(0, 1) }) as { project: Project };
    expect(edit.pasteBlocks(less.project, { from: project, ids: [BLOCK.modes], parent: BLOCK.exec })).toEqual(refused);
    // And this type only in an element.
    const typed = { ...project, blocks: project.blocks!.map((b) => (b.id === BLOCK.monitor ? { ...b, logic: { elements: b.logic!.elements.map((e) => (e.type ? { ...e, type: { base: TYPE.queue } } : e)) } } : b)) };
    expect(edit.pasteBlocks({ ...project, blockTypes: project.blockTypes!.filter((t) => t.id !== TYPE.queue) }, { from: typed, ids: [BLOCK.monitor], parent: BLOCK.exec })).toEqual(refused);
  });

  it('are refused in a block that holds none, and with nothing to paste', () => {
    expect(edit.pasteBlocks(project, { from: project, ids: [BLOCK.filter], parent: BLOCK.monitor })).toEqual({ refused: 'Block monitor is a logic block. Only a parent block holds other blocks.' });
    expect(edit.pasteBlocks(project, { from: project, ids: [PORT.pitch] })).toEqual({ refused: 'There is nothing to paste. Copy one or more blocks first.' });
    const without = { ...project, blockTypes: undefined };
    expect(edit.pasteBlocks(without, { from: project, ids: [BLOCK.filter], parent: BLOCK.exec })).toEqual({ refused: 'A type, or a value of an enumeration, that the copied blocks use is not there any more. Copy them again.' });
    expect(blocksOf(project)).toHaveLength(4);
  });
});
