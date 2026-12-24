import { describe, expect, it } from 'vitest';
import { barRoom, barsApart } from '../src/webview/lib/barRows';
import { designOfStored, keptToShow } from '../src/storage/records';
import { flowLines, flowsOf } from '../src/webview/lib/flows';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { FRAME_HEAD, FRAME_PAD, sideBySide } from '../src/webview/lib/redundancyFrames';
import { BAR_H, CARD_H, CARD_W, CROSS_GAP, lineD, topology } from '../src/webview/lib/topology';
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
      for (const b of g.boxes) if (b !== own) for (const s of pieces) if (s.x >= b.x && s.x <= b.x + b.w) expect(s.to <= b.y - CROSS_GAP || s.from >= b.y + BAR_H + CROSS_GAP, `${l.label} at ${b.bus}`).toBe(true);
    }
  });
});
