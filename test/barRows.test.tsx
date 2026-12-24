import { describe, expect, it } from 'vitest';
import { barRoom, barsApart } from '../src/webview/lib/barRows';
import { designOfStored, keptToShow } from '../src/storage/records';
import { flowLines, flowsOf } from '../src/webview/lib/flows';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { FRAME_HEAD, FRAME_PAD, sideBySide } from '../src/webview/lib/redundancyFrames';
import { BAR_H, CARD_H, CARD_W, CROSS_GAP, LINE_STEP, lineD, topology } from '../src/webview/lib/topology';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import type { Bus, Project } from '../src/webview/model/types';

/** The redundant LRUs with 12 buses, all drawn on one line, and every LRU on three of them. */
export function twelveBuses(): Project {
  const p = redundantExample();
  const buses = Array.from({ length: 12 }, (_, i): Bus => ({ ...p.buses[i % 3], id: `ICD-BUS-${1001 + i}`, name: `CAN-${i + 1}`, code: `CAN-${i + 1}`, diagram: { kind: 'bar', x: 80 + 90 * i, y: 280, w: 200 } }));
  return { ...p, buses, realizations: [], devices: p.devices.map((d, i) => ({ ...d, ports: [0, 4, 8].map((k) => ({ name: `CAN${k}`, bus: `CAN-${((i + k) % 12) + 1}` })) })) };
}

/** The groups of the example, which are read by the IDs of the LRUs. */
const groups = designOfStored(keptToShow(redundantExample()));
const drawn = (p: Project, d?: InstanceDesign) => { const at = barsApart(sideBySide(p, d)); return { ...at, g: topology(at.project) }; };
type Rect = { x: number; y: number; w: number; h: number };
const meets = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('the bars on Topology', () => {
  // The drawing is only made smaller for a narrow panel, so what holds here holds at every width.
  it.each([['the sample', sampleProject], ['redundant LRUs', redundantExample], ['12 buses', twelveBuses]])('cover neither each other nor an LRU, and have room for their text: %s', (_, make) => {
    const p = make();
    const { g, frames } = drawn(p, make === sampleProject ? undefined : groups);
    const rects = [...g.boxes.map((b) => ({ ...b, h: BAR_H })), ...g.cards.map((c) => ({ ...c, w: CARD_W, h: CARD_H }))];
    expect(rects).toHaveLength(p.devices.length + p.buses.filter((b) => b.diagram.kind !== 'link').length);
    rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => expect(meets(a, b), JSON.stringify([a, b])).toBe(false)));
    for (const b of g.boxes) if (b.kind === 'bar') expect(b.w).toBeGreaterThanOrEqual(barRoom(`${b.bus} · ${b.summary}`));
    for (const l of g.lines) for (const b of g.boxes) if (b.bus === l.bus && b.kind === 'bar') expect(l.points[0][0] > b.x && l.points[0][0] < b.x + b.w, l.label).toBe(true);
    expect(frames).toHaveLength(make === sampleProject ? 0 : 2);
    for (const f of frames) for (const id of f.members) expect(g.cards.find((c) => c.id === id)!.y).toBe(f.y + FRAME_PAD + FRAME_HEAD);
    for (const f of frames) for (const b of g.boxes) expect(meets({ ...b, h: BAR_H }, f)).toBe(false);
  });

  it.each([['the sample', sampleProject], ['redundant LRUs', redundantExample], ['12 buses', twelveBuses]])('have lines that do not lie on each other: %s', (_, make) => {
    const { g } = drawn(make(), make === sampleProject ? undefined : groups);
    const parts = g.lines.flatMap((l) => l.points.slice(1).map((b, i) => { const a = l.points[i]; return { of: l.label, x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) }; }));
    // Side by side with less than 6 px between them they would look like one. A line may cross another at a right angle.
    const along = (a: Rect, b: Rect) => (a.w === 0 && b.w === 0 && Math.abs(a.x - b.x) < 6 && a.y < b.y + b.h && b.y < a.y + a.h) || (a.h === 0 && b.h === 0 && Math.abs(a.y - b.y) < 6 && a.x < b.x + b.w && b.x < a.x + a.w);
    parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => expect(along(a, b), JSON.stringify([a, b])).toBe(false)));
  });

  it('keep one line of an LRU in the middle, and leave it to a link that is there', () => {
    const p = redundantExample();
    const at = (q: Project, id: string) => topology(q).lines.filter((l) => l.label?.startsWith(`${id} connects`)).map((l) => l.points[0][0] - q.devices.find((d) => d.id === id)!.diagram.x - CARD_W / 2);
    expect(at(p, 'FCC-2')).toEqual([0, LINE_STEP]);
    const link: Bus = { ...p.buses[0], id: 'ICD-BUS-0009', name: 'LINK', diagram: { kind: 'link', route: 'over' } };
    const both = { ...p, buses: [...p.buses, link], devices: p.devices.map((d) => (d.id === 'FCC-2' || d.id === 'FCC-3' ? { ...d, ports: [...d.ports, { name: 'L', bus: 'LINK' }] } : d)) };
    expect(at(both, 'FCC-2')).toEqual([-LINE_STEP, LINE_STEP]);
  });

  it('have a line of its own for an LRU above and one under them in the same column', () => {
    const p = redundantExample();
    const [a, b] = [p.devices.find((d) => d.id === 'ADC-L')!, p.devices.find((d) => d.id === 'FCC-4')!];
    const bar = (name: string, y: number): Bus => ({ ...p.buses.find((x) => x.name === name)!, diagram: { kind: 'bar', x: 0, y, w: 900 } });
    const { lines } = topology({ ...p, buses: [bar('CAN-C', 300), bar('CAN-A', 400)], devices: [{ ...a, diagram: { x: 100, y: 0 } }, { ...b, diagram: { x: 100, y: 600 } }] });
    expect(lines.map((l) => l.points[0][0]).sort((x, y) => x - y)).toEqual([200, 206]);
  });

  it('stay where they are when none covers another, and nothing that is stored moves', () => {
    const p = sampleProject();
    expect(barsApart({ project: p, frames: [] }).project).toBe(p);
    const q = twelveBuses();
    const before = JSON.stringify(q);
    drawn(q, groups);
    expect(JSON.stringify(q)).toBe(before);
  });

  it.each([3, 6, 9, 12])('are not covered by the label of a route that is not delivered: %i buses', (n) => {
    // Bars from the left to the right edge, so that only the room between them is left.
    const p = twelveBuses();
    const { g, project } = drawn({ ...p, buses: p.buses.slice(0, n).map((b) => ({ ...b, diagram: { kind: 'bar', x: 80, y: 280, w: 1200 } })) }, groups);
    const labels = flowLines(g, flowsOf(project)).map((l) => l.label);
    expect(labels).toHaveLength(6);
    for (const l of labels) for (const b of g.boxes) expect(meets(l, { ...b, h: BAR_H }), JSON.stringify([l, b])).toBe(false);
  });

  it('have a gap to every line that only crosses them, and touch their own', () => {
    const { g } = drawn(twelveBuses(), groups);
    const crossing = g.lines.filter((l) => l.crosses);
    expect(crossing.length).toBeGreaterThan(5);
    for (const l of g.lines) {
      const pieces = [...lineD(l).matchAll(/M (\S+) (\S+) L \S+ (\S+)/g)].map(([, x, from, to]) => ({ x: +x, from: +from, to: +to }));
      const own = g.boxes.find((b) => b.bus === l.bus)!;
      expect(pieces.some((s) => s.to === own.y || s.from === own.y + BAR_H)).toBe(true);
      for (const b of g.boxes) if (b !== own) for (const s of pieces) if (s.x > b.x - CROSS_GAP && s.x < b.x + b.w + CROSS_GAP) expect(s.to <= b.y - CROSS_GAP || s.from >= b.y + BAR_H + CROSS_GAP, `${l.label} at ${b.bus}`).toBe(true);
    }
  });
});
