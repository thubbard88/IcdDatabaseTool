import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { flowsOf } from '../src/webview/lib/flows';
import { laneDrawing, partOf } from '../src/webview/lib/lanes';
import { navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

import { named } from '../src/storage/names';
import { manyDevices } from './largeProject';
import { installed } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/** The points under "Topology" of issue 372. */

afterEach(() => { cleanup(); navigate('philosophy'); });
const open = (p: Project, ...to: Parameters<typeof navigate>) => { navigate(...to); return render(<ProjectProvider initial={p}><Shell /></ProjectProvider>); };

describe('one word', () => {
  it.each([[undefined], [{ show: 'drawing' as const }]])('heads the page with the word of its tab (%o)', (target) => {
    open(sampleProject(), 'topology', undefined, target);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Topology');
    expect(document.body.textContent).not.toMatch(/connectivity/i);
  });
});

describe('the rows of the two sides of the compact drawing', () => {
  it('lead each box at the right along a stripe, and none at the left', () => {
    const p = manyDevices(30, 5, 40);
    const g = laneDrawing(p, partOf(p, flowsOf(p), {}, new Set()));
    open(p, 'topology', undefined, { show: 'drawing' });
    const striped = [...document.querySelectorAll<SVGElement>('.topo-band')].map((x) => x.dataset.device).sort();
    expect(striped).toEqual(g.wires.filter((w) => g.rows.find((r) => r.id === w.device)!.side === 'right').map((w) => w.device).sort());
    expect(striped.length).toBeGreaterThan(0);
  });
});

describe('the compact drawing beside the Properties panel', () => {
  const p = manyDevices(30, 17, 60);
  const long = { ...p, devices: p.devices.map((d) => ({ ...d, title: 'Flight control computer number one' })) };
  const at = (room: number) => laneDrawing(long, partOf(long, flowsOf(long), {}, new Set()), [], room);

  it('keeps what each LRU is by setting the lines closer, and never wider than the room', () => {
    const g = at(860);
    expect(g.rows.every((r) => r.titled)).toBe(true);
    expect(g.w).toBeLessThanOrEqual(860);
  });

  it('gives it up only where the closest lines leave no room for it', () => {
    expect(at(500).rows.some((r) => r.titled)).toBe(false);
  });

  it('gives a subsystem name the width it needs in two lines, where the lines leave room', () => {
    const named = { ...long, subsystems: [{ id: 's', name: 'Flight management and autopilot' }], devices: long.devices.map((d) => ({ ...d, subsystemId: 's' })) };
    const width = (room: number) => laneDrawing(named, partOf(named, flowsOf(named), {}, new Set()), [], room);
    const g = width(664);
    expect(g.rows.some((r) => r.titled)).toBe(false);
    // "Flight management" at 12 pixels.
    expect(g.heads[0].w).toBeGreaterThanOrEqual(120);
    expect(g.w).toBeLessThanOrEqual(664);
    expect(width(500).heads[0].w).toBe(110);
  });

  it('says a subsystem name in full, also to the mouse', () => {
    const named = { ...long, subsystems: [{ id: 's', name: 'Flight management and autopilot' }], devices: long.devices.map((d) => ({ ...d, subsystemId: 's' })) };
    open(named, 'topology', undefined, { show: 'drawing' });
    expect(document.querySelector('.topo-head > div')!.getAttribute('title')).toBe('Flight management and autopilot');
  });
});

describe('the kinds of bus over the compact drawing', () => {
  const draw = (buses: number) => { const p = manyDevices(60, buses, 200); return laneDrawing(p, partOf(p, flowsOf(p), {}, new Set())); };

  it('are said once over their lines where the names stand close', () => {
    const g = draw(57);
    expect(g.kinds.map((k) => k.kind)).toEqual(['CAN']);
    expect(g.kinds[0].from).toBeLessThan(g.lanes[0].x);
    expect(g.kinds[0].to).toBeGreaterThan(g.lanes[g.lanes.length - 1].x);
    open(manyDevices(60, 57, 200), 'topology', undefined, { show: 'drawing' });
    expect(document.querySelectorAll('.topo-kind')).toHaveLength(1);
    expect(document.querySelectorAll('.topo-name span')).toHaveLength(0);
  });

  it('stay beside each name where there is room', () => {
    expect(draw(5).kinds).toEqual([]);
  });

  it('never lie on each other', () => {
    const p = manyDevices(60, 57, 200);
    const mixed = { ...p, buses: p.buses.map((b, i) => ({ ...b, protocol: ['CAN', 'CAN FD', 'FlexRay', 'RS-422'][i < 54 ? 0 : i - 53] })) };
    const g = laneDrawing(mixed, partOf(mixed, flowsOf(mixed), {}, new Set()));
    for (const level of [0, 1]) {
      const own = g.kinds.filter((k) => k.level === level);
      own.slice(1).forEach((k, i) => expect(k.at - own[i].at).toBeGreaterThan((k.kind.length + own[i].kind.length) * 11 * 0.3));
    }
  });
});

describe('the box under the drawing about an LRU', () => {
  it('says what it lists', () => {
    open(named(fromFiles(toFiles(installed()))), 'topology', 'FCC-A');
    const box = screen.getByRole('heading', { name: 'Messages FCC-A reads that several LRUs send' }).parentElement!;
    expect(box.querySelectorAll('li').length).toBeGreaterThan(0);
    expect(box.querySelector('li')!.textContent).toMatch(/ from /);
  });
});

describe('the panel over the overview in a narrow window', () => {
  it('takes no more than a quarter of the window', () => {
    const css = readFileSync('src/webview/components/topology/overview.css', 'utf8');
    const rule = /\.ov\.narrow \.ov-side\.chosen \{[^}]*max-height: max\(170px, (\d+)vh\)/.exec(css);
    expect(Number(rule?.[1])).toBeLessThanOrEqual(25);
  });
});

describe('Add bus', () => {
  it('is on the overview, and opens the guide', () => {
    open(named(fromFiles(toFiles(installed()))), 'topology', undefined, { show: 'overview' });
    expect(screen.getByTestId('overview-canvas')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add bus' }));
    expect(window.location.hash).toMatch(/^#\/buses\/add/);
  });
});
