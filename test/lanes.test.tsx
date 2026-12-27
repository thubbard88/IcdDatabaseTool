import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { flowsOf } from '../src/webview/lib/flows';
import { kindColours } from '../src/webview/lib/busKinds';
import { isLarge, laneDrawing, LEAST_APART, litBy, onTopology, pairsOf, partOf, partOfMessage, type LaneGeometry, type Scope } from '../src/webview/lib/lanes';
import { navigate } from '../src/webview/lib/router';
import { isAttached } from '../src/webview/lib/routing';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { ProjectProvider } from '../src/webview/model/store';
import type { Bus, Device, Project } from '../src/webview/model/types';

/** `n` LRUs in five subsystems and one of none, on `m` buses, spread in a fixed pattern that is not regular. */
function madeUp(n: number, m: number): Project {
  const p = sampleProject();
  const subsystems = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id: `s/${id}?`, name: `Subsystem "${id}" & more` }));
  const bus = (i: number): Bus => ({ ...p.buses[i % 2], id: `ICD-BUS-${2000 + i}`, name: `B&${i}`, code: `B&${i}`, diagram: { kind: 'bar', x: 0, y: 60 * i, w: 400 } });
  const device = (i: number): Device => ({
    ...p.devices[0], id: `LRU ${i}`, uid: `ICD-DEV-${3000 + i}`, code: `LRU ${i}`, title: 'A box with quite a long title', subsystemId: subsystems[(i * 7) % 6]?.id, diagram: { x: 240 * (i % 5), y: 100 * i },
    ports: [...new Set([(i * i) % m, (i * 5 + 1) % m, (i * 11 + 3) % m].slice(0, 1 + (i % 3)))].map((b, k) => ({ name: `P${k}`, bus: `B&${b}` })),
  });
  return { ...p, subsystems, devices: Array.from({ length: n }, (_, i) => device(i)), buses: Array.from({ length: m }, (_, i) => bus(i)), roles: {}, realizations: [], discreteLinks: [], messages: [], connectors: [] };
}

const draw = (p: Project, scope: Scope = {}, hidden: string[] = [], room = 0) => {
  const flows = flowsOf(p);
  const part = partOf(p, flows, scope, new Set(hidden));
  return { part, g: laneDrawing(p, part, pairsOf(flows, part.devices), room) };
};

/** Every line of the drawing, as thin boxes, with the LRU whose own box it may touch. */
function checkLines(p: Project, g: LaneGeometry) {
  const lines = [
    ...g.lanes.map((l) => ({ of: undefined as string | undefined, x0: l.x, x1: l.x, y0: l.top, y1: l.bottom })),
    ...g.wires.map((w) => ({ of: w.device, x0: Math.min(w.from, w.to), x1: Math.max(w.from, w.to), y0: w.y, y1: w.y })),
    ...g.pairs.flatMap((l) => [{ of: undefined, x0: l.x, x1: l.x, y0: l.top, y1: l.bottom }]),
  ];
  for (const l of lines) for (const r of g.rows) {
    if (l.of === r.id) continue;
    expect(l.x1 < r.x || l.x0 > r.x + r.w || l.y1 < r.y || l.y0 > r.y + r.h, `${JSON.stringify(l)} behind ${r.id}`).toBe(true);
  }
  // Level lines that meet the same upright ones are apart, and so are the upright ones.
  const ys = g.wires.map((w) => w.y).sort((a, b) => a - b);
  ys.slice(1).forEach((y, i) => expect(y - ys[i]).toBeGreaterThanOrEqual(LEAST_APART));
  const xs = [...g.lanes, ...g.pairs].map((l) => l.x).sort((a, b) => a - b);
  xs.slice(1).forEach((x, i) => expect(x - xs[i]).toBeGreaterThanOrEqual(17));
  // A dot stands exactly where an LRU is on a bus that is drawn, and nowhere else.
  const met = new Set(g.joints.map((j) => JSON.stringify([j.device, j.bus])));
  for (const r of g.rows) for (const l of g.lanes) expect(met.has(JSON.stringify([r.id, l.bus]))).toBe(isAttached(p.devices.find((d) => d.id === r.id)!, l.bus));
  g.rows.forEach((a, i) => g.rows.slice(i + 1).forEach((b) => expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true)));
}

describe('the compact drawing', () => {
  const made: [string, Project][] = [['the sample', sampleProject()], ['redundant LRUs', redundantExample()], ['30 LRUs', madeUp(30, 12)], ['60 LRUs on 57 buses', madeUp(60, 57)], ['200 LRUs', madeUp(200, 40)]];

  it.each(made)('runs no line behind the box of an LRU, and joins only what is wired: %s', (_, p) => {
    for (const room of [0, 700, 1230]) {
      const { g } = draw(p, {}, [], room);
      expect(g.rows).toHaveLength(p.devices.length);
      checkLines(p, g);
    }
    for (const s of p.subsystems) checkLines(p, draw(p, { subsystem: s.id }).g);
    checkLines(p, draw(p, { near: p.devices[1].id }).g);
    checkLines(p, draw(p, {}, p.buses.slice(2).map((b) => b.name)).g);
  });

  it('takes only what is shown, and is one screen for three buses and fifteen LRUs', () => {
    const p = madeUp(60, 57);
    const three = { ...p, devices: p.devices.map((d, i) => ({ ...d, ports: [{ name: 'P', bus: `B&${i < 15 ? i % 3 : 5}` }] })) };
    const { part, g } = draw(three, {}, three.buses.slice(3).map((b) => b.name), 1230);
    expect([...part.devices]).toEqual(three.devices.slice(0, 15).map((d) => d.id));
    expect(g.h).toBeLessThan(700);
    expect(g.w).toBeLessThanOrEqual(1230);
  });

  it('says what each LRU does on a bus', () => {
    const { g } = draw(sampleProject());
    const at = (device: string, bus: string) => { const j = g.joints.find((x) => x.device === device && x.bus === bus)!; return [j.sends, j.receives]; };
    expect(at('ADC-1', 'A429-TX3')).toEqual([true, false]);
    expect(at('EICAS', 'A429-TX3')).toEqual([false, true]);
    expect(at('FCC-A', 'DISC-J4')).toEqual([true, false]);
    expect(at('DCU', 'RS422-M1')).toEqual([false, false]);
  });

  it('has the neighbours that exchange a message, and names the others on the same buses', () => {
    const p = sampleProject();
    const { part, g } = draw(p, { near: 'ADC-1' });
    expect(part.main).toEqual(new Set(['ADC-1']));
    expect([...part.buses].sort()).toEqual(['A429-TX3', 'CAN-A']);
    const talks = new Set(flowsOf(p).flatMap((f) => (f.publisher === 'ADC-1' ? [f.receiver] : f.receiver === 'ADC-1' ? [f.publisher] : [])));
    expect(new Set([...part.devices].filter((d) => d !== 'ADC-1'))).toEqual(talks);
    expect(new Set([...part.devices, ...part.silent])).toEqual(new Set(p.devices.filter((d) => d.ports.some((x) => part.buses.has(x.bus))).map((d) => d.id)));
    expect(g.rows.find((r) => r.main)!.id).toBe('ADC-1');
  });

  it('frames redundant LRUs below each other, also where they are apart in the project', () => {
    const p = redundantExample();
    const groups = [...new Set(p.devices.flatMap((d) => (d.redundancy ? [d.redundancy.group] : [])))];
    const { g } = draw({ ...p, devices: [...p.devices.filter((_, i) => i % 2), ...p.devices.filter((_, i) => i % 2 === 0)] });
    expect(g.frames.map((f) => f.group).sort()).toEqual(groups.sort());
    for (const f of g.frames) {
      const inside = g.rows.filter((r) => r.x > f.x && r.x + r.w < f.x + f.w && r.y > f.y && r.y + r.h < f.y + f.h + 1).map((r) => r.id);
      expect(inside.sort()).toEqual(p.devices.filter((d) => d.redundancy?.group === f.group).map((d) => d.id).sort());
    }
  });

  it('names the LRUs that are on the bus of a message and have no part in it', () => {
    const p = sampleProject();
    const flows = flowsOf(p);
    const own = flows.filter((f) => f.message.id === flows.find((x) => x.buses.includes('CAN-A'))!.message.id);
    const part = partOfMessage(p, own, new Set());
    const on = p.devices.filter((d) => [...part.buses].some((b) => isAttached(d, b))).map((d) => d.id);
    expect(new Set([...part.devices, ...part.silent])).toEqual(new Set([...part.devices, ...on]));
    expect(part.silent.some((d) => part.devices.has(d))).toBe(false);
  });

  it('says that an LRU receives a discrete only where the other end is wired as well', () => {
    const p = sampleProject();
    const loose = { ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: d.ports.filter((x) => x.bus !== 'DISC-J4') } : d)) };
    expect(draw(p).g.joints.find((j) => j.bus === 'DISC-J4' && j.device === 'FCC-B')!.receives).toBe(true);
    expect(draw(loose).g.joints.find((j) => j.bus === 'DISC-J4' && j.device === 'FCC-B')!.receives).toBe(false);
  });

  it('gives each kind of bus a colour of its own, whatever the buses have', () => {
    const [b] = sampleProject().buses;
    const kinds = [['FlexRay', '#d7a6f5'], ['Discrete', '#c9b79c'], ['Discrete', '#d7a6f5'], ['Analog', '#c9b79c'], ['CAN', '#6cb0ff'], ['CAN FD', '#6cb0ff'], ['CAN FD', '#8fd6e8']];
    const colours = kindColours(kinds.map(([protocol, color]) => ({ ...b, protocol, color })));
    expect(new Set(colours.values()).size).toBe(5);
    expect([colours.get('FlexRay'), colours.get('Analog'), colours.get('CAN')]).toEqual(['#d7a6f5', '#c9b79c', '#6cb0ff']);
  });

  it('is worked out fast for 200 LRUs on 200 buses', () => {
    const p = madeUp(200, 200);
    const part = partOf(p, flowsOf(p), {}, new Set());
    laneDrawing(p, part);
    const start = performance.now();
    laneDrawing(p, part);
    const took = performance.now() - start;
    // The computers of CI are several times slower.
    expect(took).toBeLessThan(process.env.CI ? 500 : 100);
  });

  it('lights up a bus with its LRUs, or an LRU with those it exchanges messages with', () => {
    const p = sampleProject();
    const bus = litBy(p, flowsOf(p), { bus: 'A429-TX3' })!;
    expect([...bus.devices].sort()).toEqual(['ADC-1', 'EICAS']);
    expect([bus.joined('ADC-1', 'A429-TX3'), bus.joined('ADC-1', 'CAN-A')]).toEqual([true, false]);
    expect([...litBy(p, flowsOf(p), { device: 'ADC-1' })!.buses].sort()).toEqual(['A429-TX3', 'CAN-A']);
    expect(litBy(p, flowsOf(p), {})).toBeUndefined();
  });
});

describe('a part of the aircraft on Topology', () => {
  const seen = vi.fn();
  beforeEach(() => { seen.mockClear(); Element.prototype.scrollIntoView = function (o) { seen((this as HTMLElement).getAttribute('aria-label') ?? this.textContent, o); }; });
  afterEach(() => { cleanup(); navigate('philosophy'); });
  const open = (p: Project, ...to: Parameters<typeof navigate>) => { navigate(...to); return render(<ProjectProvider initial={p}><Shell /></ProjectProvider>); };
  const canvas = () => within(screen.getByTestId('topology-canvas'));
  const status = () => within(screen.getByRole('region', { name: 'Shown in the drawing' })).getByRole('status').textContent;
  const big = madeUp(30, 12);

  it('opens a subsystem by its ID, and the drop-down goes to another and back to all', () => {
    open(big, 'topology', undefined, { subsystem: 's/b?' });
    const subsystem = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Subsystem' });
    expect(subsystem.selectedOptions[0].text).toBe('Subsystem "b" & more');
    const part = partOf(big, flowsOf(big), { subsystem: 's/b?' }, new Set());
    expect(status()).toBe(`${part.buses.size} of 12 buses shown, ${part.devices.size} LRUs`);
    fireEvent.change(subsystem, { target: { value: 's/c?' } });
    expect(window.location.hash).toBe('#/topology?subsystem=s%2Fc%3F');
    fireEvent.click(screen.getByRole('link', { name: 'Whole aircraft by subsystem' }));
    expect(screen.getByTestId('overview-canvas')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Every LRU and bus' }));
    expect(status()).toBe('12 of 12 buses shown, 30 LRUs');
  });

  it('opens the LRUs without a subsystem, with their neighbours', () => {
    open(big, 'topology', undefined, { subsystem: 'none' });
    expect(screen.queryByRole('alert')).toBeNull();
    const own = big.devices.filter((d) => !d.subsystemId).map((d) => d.id);
    expect(own.length).toBeGreaterThan(2);
    for (const id of own) expect(canvas().getByRole('group', { name: id }).className).toMatch(/\bmain\b/);
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Subsystem' }).selectedOptions[0].text).toBe('No subsystem');
  });

  it('keeps the part while something in it is chosen', () => {
    open(big, 'topology', undefined, { subsystem: 's/b?' });
    const before = status();
    fireEvent.click(canvas().getAllByRole('group')[0]);
    expect(window.location.hash).toMatch(/subsystem=s%2Fb%3F/);
    expect(window.location.hash).toMatch(/bus=/);
    expect(status()).toBe(before);
  });

  it('shows an LRU in the middle of the screen, with its neighbours only in a large project', () => {
    expect(isLarge(big)).toBe(true);
    expect(onTopology(big, big.devices[4])).toEqual({ device: 'ICD-DEV-3004', near: 'ICD-DEV-3004' });
    const small = sampleProject();
    expect(onTopology(small, small.devices[0])).not.toHaveProperty('near');
    open(big, 'topology', undefined, onTopology(big, big.devices[4]));
    expect(seen).toHaveBeenLastCalledWith('LRU 4', { block: 'center', inline: 'nearest' });
    expect(status()).toMatch(/^2 of 12 buses/);
  });

  it('says that a part is not in the project', () => {
    open(big, 'topology', undefined, { subsystem: 'gone' });
    expect(screen.getByRole('alert').textContent).toBe('gone is not a subsystem in this project. The whole drawing is shown.');
  });

  it('makes what a chosen LRU is not joined to faint, in both drawings', () => {
    for (const [p, name] of [[big, 'LRU 4'], [sampleProject(), 'ADC-1']] as const) {
      open(p, 'topology', name);
      expect(canvas().getByRole('group', { name }).className).toMatch(/\blit\b/);
      expect(screen.getByTestId('topology-canvas').querySelectorAll('.topo-pick.faint').length).toBeGreaterThan(0);
      cleanup();
    }
  });

  it('opens a bus with its row and settings in view and the focus on the row', () => {
    open(sampleProject(), 'topology');
    fireEvent.click(canvas().getByRole('link', { name: 'ETH-AV1' }));
    expect(document.activeElement?.textContent).toMatch(/^ETH-AV1/);
    expect(seen).toHaveBeenLastCalledWith(document.activeElement!.textContent, { block: 'start' });
    expect(document.activeElement!.closest('tr')!.nextElementSibling!.textContent).toMatch(/^ETH-AV1 · settings/);
  });
});
