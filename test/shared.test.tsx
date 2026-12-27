import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { analogPaths } from '../src/webview/lib/analogDelay';
import { busLoad } from '../src/webview/lib/busLoad';
import { pendingItems } from '../src/webview/lib/changes';
import { runChecks } from '../src/webview/lib/checks';
import { coverage } from '../src/webview/lib/coverage';
import { diff } from '../src/webview/lib/diff';
import { impactOf } from '../src/webview/lib/impact';
import { once } from '../src/webview/lib/once';
import { projectRequirements } from '../src/webview/lib/requirements';
import { navigate } from '../src/webview/lib/router';
import { catalogueRows, signalTrace } from '../src/webview/lib/signalCatalogue';
import { timingPaths } from '../src/webview/lib/timing';
import { sampleProject } from '../src/webview/model/sample';
import { designOf } from '../src/storage/migrate';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { largeProject } from './largeProject';
import { stored } from '../src/storage/names';

/** Work on the whole project must not be repeated for each signal, row or render. Calls are counted, so nothing here depends on the speed of the machine. */

vi.mock('../src/webview/lib/timing', async (original) => {
  const real = await original<typeof import('../src/webview/lib/timing')>();
  return { ...real, timingPaths: vi.fn(real.timingPaths) };
});
vi.mock('../src/webview/lib/analogDelay', async (original) => {
  const real = await original<typeof import('../src/webview/lib/analogDelay')>();
  return { ...real, analogPaths: vi.fn(real.analogPaths) };
});
vi.mock('../src/webview/lib/checks', async (original) => {
  const real = await original<typeof import('../src/webview/lib/checks')>();
  return { ...real, runChecks: vi.fn(real.runChecks) };
});
vi.mock('../src/webview/lib/coverage', async (original) => {
  const real = await original<typeof import('../src/webview/lib/coverage')>();
  return { ...real, coverage: vi.fn(real.coverage) };
});
vi.mock('../src/webview/lib/busLoad', async (original) => {
  const real = await original<typeof import('../src/webview/lib/busLoad')>();
  return { ...real, busLoad: vi.fn(real.busLoad) };
});

beforeEach(() => void vi.clearAllMocks());

describe('a project of over a thousand signals', () => {
  it('times the project once for the whole catalogue', () => {
    const p = largeProject(60);
    expect(p.signals).toHaveLength(1080);
    expect(catalogueRows(p)).toHaveLength(1080);
    expect(timingPaths).toHaveBeenCalledTimes(1);
    expect(analogPaths).toHaveBeenCalledTimes(1);
    expect(coverage).toHaveBeenCalledTimes(p.devices.length);
  });

  it('times the project once for all generated requirements', () => {
    const p = largeProject(60);
    expect(new Set(projectRequirements(p).map((r) => r.signalId)).size).toBeGreaterThan(800);
    expect(timingPaths).toHaveBeenCalledTimes(1);
    expect(coverage).toHaveBeenCalledTimes(p.devices.length);
  });

  it('shares that one timing between the two', () => {
    const p = largeProject(60);
    catalogueRows(p);
    projectRequirements(p);
    expect(timingPaths).toHaveBeenCalledTimes(1);
  });

  it('works out the impact of a bus change with one timing of each version and one load for each bus', () => {
    const p = largeProject(10);
    const changed: Project = { ...p, committed: designOf(stored(p)), buses: p.buses.map((b) => (b.name === 'CAN-A' ? { ...b, bitRate: 250_000 } : b)) };
    const { rows } = impactOf(changed, pendingItems(changed));
    expect(rows.length).toBeGreaterThan(100);
    expect(timingPaths).toHaveBeenCalledTimes(2);
    // An analog link has no load to work out.
    expect(busLoad).toHaveBeenCalledTimes(2 * p.buses.filter((b) => b.protocol !== 'Analog').length);
    expect(rows.find((r) => r.bus === 'CAN-A' && r.route === 'Retained')!.after!.loadText).toBe(busLoad(changed, changed.buses[0]).text);
  });
});

describe('shared results are the same as working each one out', () => {
  const twoFrames = (): Project => {
    const p = sampleProject();
    // The same signal in a second, slower frame of one realization: the trace shows the first.
    return { ...p, realizations: p.realizations.map((r) => (r.id === 'ICD-PHY-0302' ? { ...r, frames: [...r.frames, { ...r.frames[0], id: 'ICD-PHY-0302-F9', label: '211', address: '0211', rateHz: 1 }] } : r)) };
  };

  it.each([['the sample', sampleProject], ['a signal in two frames', twoFrames], ['two copies', () => largeProject(2)]])('%s', (_, make) => {
    const p = make();
    const paths = timingPaths(p);
    for (const s of p.signals) {
      const trace = signalTrace(p, s.id)!;
      for (const i of trace.implementations) {
        const own = i.channel ? analogPaths(p).filter((x) => x.governing && x.limitMs !== undefined) : paths;
        expect(i.timing).toEqual(own.find((x) => x.realization.id === i.realization.id && x.signal.id === s.id));
      }
      const unmapped = trace.status !== 'Current' ? [] : trace.software.filter((u) => !u.mapping && coverage(p, u.device).mapped > 0).map((u) => `Not mapped to software in ${u.device}.`);
      expect(trace.problems.filter((x) => x.startsWith('Not mapped')).sort()).toEqual(unmapped.sort());
    }
  });

  it('follow an edit, and an undo of it', () => {
    const p = sampleProject();
    const id = 'ICD-SIG-0611';
    const late = catalogueRows(p).find((r) => r.signal.id === id)!.problems;
    expect(late.length).toBeGreaterThan(0);
    const edited: Project = { ...p, signals: p.signals.map((s) => (s.id === id ? { ...s, endToEndMs: 500 } : s)) };
    expect(catalogueRows(edited).find((r) => r.signal.id === id)!.problems).toEqual([]);
    expect(catalogueRows(p).find((r) => r.signal.id === id)!.problems).toEqual(late);
    expect(timingPaths).toHaveBeenCalledTimes(2);
  });
});

describe('screens', () => {
  it('check the project once on the LRUs screen, whichever LRU is chosen', () => {
    navigate('devices');
    render(<ProjectProvider initial={sampleProject()}><Shell /></ProjectProvider>);
    fireEvent.click(screen.getByRole('link', { name: 'FCC-B' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Place in the workbench' })).getByRole('link', { name: 'Installed LRUs' }));
    fireEvent.click(screen.getByRole('link', { name: 'ADC-1' }));
    expect(runChecks).toHaveBeenCalledTimes(1);
  });

  it('time the project once for the catalogue and a signal opened from it', () => {
    navigate('signals');
    render(<ProjectProvider initial={sampleProject()}><Shell /></ProjectProvider>);
    fireEvent.click(screen.getByRole('button', { name: '[Mach]' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/Mach/);
    expect(timingPaths).toHaveBeenCalledTimes(1);
  });
});

describe('once', () => {
  it('works each object out once, and treats an equal copy as another object', () => {
    const work = vi.fn((x: { n: number }) => ({ twice: x.n * 2 }));
    const get = once(work);
    const a = { n: 1 };
    expect(get(a)).toBe(get(a));
    expect(get({ n: 1 })).toEqual({ twice: 2 });
    expect(work).toHaveBeenCalledTimes(2);
  });

  it('lets go of old results, so a long undo history does not keep one for each step', () => {
    const work = vi.fn((x: { n: number }) => ({ twice: x.n * 2 }));
    const get = once(work);
    const steps = Array.from({ length: 50 }, (_, n) => ({ n }));
    steps.forEach(get);
    get(steps[49]);
    expect(work).toHaveBeenCalledTimes(50);
    expect(get(steps[0])).toEqual({ twice: 0 });
    expect(work).toHaveBeenCalledTimes(51);
  });
});

describe('comparing long lists', () => {
  it('finds what was added, removed and changed among many', () => {
    const p = largeProject(20);
    const [first, second, ...rest] = p.signals;
    const after = [{ ...first, rateHz: 77 }, ...rest, { ...second, id: 'ICD-SIG-NEW' }];
    const found = diff({ signals: p.signals }, { signals: after });
    expect(found.map((c) => c.path)).toEqual([['signals', first.id, 'rateHz'], ['signals', second.id], ['signals', 'ICD-SIG-NEW']]);
    expect(found[1].prev).toBe(first.id);
    expect(found[2].prev).toBe(rest[rest.length - 1].id);
    // The order of records says nothing.
    expect(diff({ signals: p.signals }, { signals: [...p.signals].reverse() })).toEqual([]);
  });
});
