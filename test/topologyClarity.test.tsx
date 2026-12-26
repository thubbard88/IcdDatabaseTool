import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { flowsOf } from '../src/webview/lib/flows';
import { laneDrawing, partOf } from '../src/webview/lib/lanes';
import { navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

import { manyDevices } from './largeProject';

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

  it('says a subsystem name in full, also to the mouse', () => {
    const named = { ...long, subsystems: [{ id: 's', name: 'Flight management and autopilot' }], devices: long.devices.map((d) => ({ ...d, subsystemId: 's' })) };
    open(named, 'topology', undefined, { show: 'drawing' });
    expect(document.querySelector('.topo-head > div')!.getAttribute('title')).toBe('Flight management and autopilot');
  });
});
