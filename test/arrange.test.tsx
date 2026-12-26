import { describe, expect, it } from 'vitest';
import { arranged, isReadable, type Arranged } from '../src/webview/lib/arrange';
import { barsApart } from '../src/webview/lib/barRows';
import { overviewOf } from '../src/webview/lib/overview';
import { overviewDrawing, OVERVIEW_SMALLEST } from '../src/webview/lib/overviewDrawing';
import { sideBySide } from '../src/webview/lib/redundancyFrames';
import { BAR_H, CARD_H, CARD_W, topology } from '../src/webview/lib/topology';
import { sampleProject } from '../src/webview/model/sample';
import type { Bus, Device, Project } from '../src/webview/model/types';

/** An aircraft whose LRUs and buses were added one by one, so that all stand in one column (issue 381). */
export function added(count: number): Project {
  const p = sampleProject();
  const buses = Array.from({ length: Math.min(11, count + 3) }, (_, i): Bus => ({ ...p.buses[0], id: `ICD-BUS-${2001 + i}`, name: `BUS-${i + 1}`, code: `B${i + 1}`, draft: false, diagram: { kind: 'bar', x: 80, y: 40 + 180 * i, w: 450 } }));
  const devices = Array.from({ length: count }, (_, i): Device => ({
    ...p.devices[0], id: `LRU-${i + 1}`, uid: `lru-${i}`, title: 'Attitude and heading reference, bought from a supplier', subsystemId: p.subsystems[i % 5 % p.subsystems.length]?.id,
    diagram: { x: 100, y: 120 + 180 * i }, ports: [0, 3, 5, 8].map((k) => ({ name: `P${k}`, bus: buses[(i + k) % buses.length].name })),
  }));
  return { ...p, devices, buses, messages: [], roles: {}, realizations: [], discreteLinks: [] };
}

interface Rect { x: number; y: number; w: number; h: number }
const meets = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** Everything with a name on it: the LRUs, the names of the groups and of the subsystems. */
const named = ({ g, captions }: Arranged): Rect[] => [...g.cards.map((c) => ({ x: c.x, y: c.y, w: CARD_W, h: CARD_H })), ...captions.map((c) => ({ x: c.x, y: c.y, w: Math.min(c.w, 120), h: 18 }))];
const pieces = ({ g }: Arranged) => g.lines.flatMap((l) => l.points.slice(1).map(([x, y], i): Rect => { const [a, b] = l.points[i]; return { x: Math.min(a, x), y: Math.min(b, y) + 0.5, w: Math.max(0.1, Math.abs(x - a)), h: Math.max(0.1, Math.abs(y - b) - 1) }; }));

describe('every LRU and bus, where the kept places make no readable drawing', () => {
  it('sees that lines run behind the LRUs of one column, and that the sample is good as it is', () => {
    const drawn = (p: Project) => topology(barsApart(sideBySide(p, undefined)).project);
    expect(isReadable(drawn(added(12)))).toBe(false);
    expect(isReadable(drawn(sampleProject()))).toBe(true);
  });

  it.each([2, 3, 12, 20].flatMap((n) => [1344, 1044, 644, 440].map((room) => [n, room])))('puts no line over a name, with %i LRUs in %i px', (n, room) => {
    const a = arranged(added(n), room);
    expect(a.g.cards).toHaveLength(n);
    const rects = named(a);
    for (const line of pieces(a)) expect(rects.filter((r) => meets(line, r))).toEqual([]);
    const solid = [...rects, ...a.g.boxes.map((b) => ({ x: b.x, y: b.y, w: b.w, h: BAR_H }))];
    solid.forEach((r, i) => solid.slice(i + 1).forEach((o) => expect(meets(r, o)).toBe(false)));
    // A line that goes past another bus says so, and stops short of it.
    for (const l of a.g.lines) {
      const [[x, from], [, to]] = l.points.slice(-2);
      const past = a.g.boxes.filter((b) => b.bus !== l.bus && x > b.x && x < b.x + b.w && b.y > Math.min(from, to) && b.y + BAR_H < Math.max(from, to)).map((b) => b.y);
      expect(l.crosses ?? []).toEqual(expect.arrayContaining(past));
    }
  });

  it('uses the width: four LRUs beside each other in a wide panel, two in a narrow one', () => {
    const columns = (room: number) => { const { cards } = arranged(added(12), room).g; return Math.max(...cards.map((c) => cards.filter((o) => o.y === c.y).length)); };
    expect(columns(1344)).toBeGreaterThanOrEqual(4);
    expect(columns(644)).toBe(2);
  });

  it('puts no two lines on one another', () => {
    const { lines } = arranged(added(12), 1344).g;
    const ends = lines.map((l) => l.points.at(-1)![0]).sort((a, b) => a - b);
    ends.slice(1).forEach((x, i) => expect(x - ends[i]).toBeGreaterThanOrEqual(1));
  });
});

describe('the whole aircraft by subsystem in a narrow panel', () => {
  it.each([290, 440, 640])('is no wider than what %i px can show', (room) => {
    const d = overviewDrawing(overviewOf(added(12)), room);
    expect(d.w * OVERVIEW_SMALLEST).toBeLessThanOrEqual(room + 1);
  });
});
