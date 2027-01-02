// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { blockById, blockOfPort, blockPath, blocksOf, childrenOf, linesOf, portById, portsInOrder, rootOf } from '../../src/core/blocks/find';
import { emptyProject, isEmptyDesign, isEmptyProject } from '../../src/core/model/empty';
import type { SoftwareBlock } from '../../src/core/model/types';
import { BLOCK, blocks, PORT } from './fixture';

const p = { blocks: blocks() };

describe('blocks by ID and place', () => {
  it('finds nothing in a project without blocks', () => {
    const none = emptyProject();
    expect([blocksOf(none), childrenOf(none), childrenOf(none, BLOCK.exec), blockById(none, BLOCK.exec), portById(none, PORT.pitch), rootOf(none, BLOCK.exec), blockPath(none, BLOCK.exec), linesOf(none, BLOCK.exec)])
      .toEqual([[], [], [], undefined, undefined, undefined, [], []]);
    expect([isEmptyProject(none), isEmptyDesign(none)]).toEqual([true, true]);
    expect([isEmptyProject({ ...none, blocks: blocks() }), isEmptyDesign({ ...none, blocks: blocks() })]).toEqual([false, false]);
  });
  it('finds a block, a port, and the block of a port', () => {
    expect(blockById(p, BLOCK.filter)?.name).toBe('nav_filter');
    expect(portById(p, PORT.navState)?.name).toBe('nav_state');
    expect(blockOfPort(PORT.navState)).toBe(BLOCK.filter);
    for (const other of [BLOCK.filter, 'ICD-PHY-100001', `${BLOCK.filter}-E100001`, `${PORT.navState}-B100001`, '']) expect(blockOfPort(other)).toBeUndefined();
  });
  it('gives the blocks inside a block by ID, and the roots without one', () => {
    expect(childrenOf(p).map((b) => b.name)).toEqual(['exec']);
    expect(childrenOf({ blocks: [...p.blocks].reverse() }, BLOCK.exec).map((b) => b.id)).toEqual([BLOCK.filter, BLOCK.monitor, BLOCK.modes]);
  });
  it('sorts ports by place, then by ID', () => {
    const port = (id: string, place: number) => ({ id, name: id, place, direction: 'in' as const });
    const of = { ports: [port('c', 2), port('b', 1), port('a', 2), port('d', 10)] };
    expect(portsInOrder(of).map((x) => x.id)).toEqual(['b', 'a', 'c', 'd']);
    expect(of.ports.map((x) => x.id)).toEqual(['c', 'b', 'a', 'd']);
  });
  it('gives the way from the root', () => {
    expect(rootOf(p, BLOCK.monitor)?.id).toBe(BLOCK.exec);
    expect(rootOf(p, BLOCK.exec)?.id).toBe(BLOCK.exec);
    expect(blockPath(p, BLOCK.monitor)).toEqual(['exec', 'monitor']);
  });
  it('ends on a block inside itself, and on one whose parent is gone', () => {
    const block = (id: string, parent?: string): SoftwareBlock => ({ id, name: id, kind: 'parent', ports: [], ...(parent ? { parent } : {}) });
    const wrong = { blocks: [block('a', 'b'), block('b', 'a'), block('c', 'c'), block('d', 'gone')] };
    for (const id of ['a', 'b', 'c', 'd', 'gone']) { expect(rootOf(wrong, id)).toBeUndefined(); expect(blockPath(wrong, id)).toEqual([]); expect(linesOf(wrong, id)).toEqual([]); }
  });
});

describe('lines', () => {
  it('are those between the blocks inside, and to and from the ports of the parent', () => {
    expect(linesOf(p, BLOCK.exec)).toEqual([
      { id: PORT.execAlarm, from: PORT.alarm, to: PORT.execAlarm, call: false },
      { id: PORT.pitch, from: PORT.execPitch, to: PORT.pitch, call: false },
      { id: PORT.value, from: PORT.altitude, to: PORT.value, call: false },
      { id: PORT.modesAlarm, from: PORT.alarm, to: PORT.modesAlarm, call: false },
    ].sort((a, b) => (a.id < b.id ? -1 : 1)));
  });
  it('are those between the elements of a logic block', () => {
    const lines = linesOf(p, BLOCK.monitor);
    expect(lines.map((l) => l.id)).toEqual([`${BLOCK.monitor}-E100001.1`, `${BLOCK.monitor}-E100002.1`, PORT.alarm]);
    expect(lines[0]).toEqual({ id: `${BLOCK.monitor}-E100001.1`, from: PORT.value, to: `${BLOCK.monitor}-E100001`, call: false });
  });
  it('of a call go from the port that calls, and many can call one provider', () => {
    const id = (b: number, x: number) => `ICD-BLK-${b}-P${x}`;
    const call = { parameters: [] };
    const port = (x: string, direction: 'in' | 'out', calls?: string) => ({ id: x, name: 'read_clock', place: 1, direction, call, ...(calls ? { calls } : {}) });
    const calling = { blocks: [
      { id: 'ICD-BLK-200001', name: 'root', kind: 'parent' as const, ports: [port(id(200001, 300001), 'in', id(200002, 300002))] },
      { id: 'ICD-BLK-200002', name: 'clock', kind: 'code' as const, parent: 'ICD-BLK-200001', ports: [port(id(200002, 300002), 'in')] },
      { id: 'ICD-BLK-200003', name: 'a', kind: 'code' as const, parent: 'ICD-BLK-200001', ports: [port(id(200003, 300003), 'out', id(200002, 300002))] },
      { id: 'ICD-BLK-200004', name: 'b', kind: 'code' as const, parent: 'ICD-BLK-200001', ports: [port(id(200004, 300004), 'out', id(200002, 300002))] },
    ] };
    expect(linesOf(calling, 'ICD-BLK-200001')).toEqual([[200001, 300001], [200003, 300003], [200004, 300004]].map(([b, x]) => ({ id: id(b, x), from: id(b, x), to: id(200002, 300002), call: true })));
    expect(linesOf(calling, 'ICD-BLK-200003')).toEqual([]);
  });
});
