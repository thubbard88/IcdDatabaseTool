import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { releaseBlockers } from '../src/webview/lib/baselines';
import { generateHeader } from '../src/webview/lib/codegen';
import { acceptWarning } from '../src/webview/lib/dispositions';
import { healthOf, type Health, type HealthItem, type RowId } from '../src/webview/lib/health';
import { withBusTypes } from '../src/webview/lib/protocols';
import { checksOf, deliveriesOf } from '../src/webview/lib/shared';
import { timingPaths } from '../src/webview/lib/timing';
import { outcomeWords, VERDICTS, worstVerdict } from '../src/webview/lib/verdict';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { analogProject } from './analogFixture';
import { largeProject } from './largeProject';
import { fixture, overloaded, prioritised, REF, withSignal } from './timingFixture';

/* Issue #125: what has been verified, counted once each, with what stands behind every count. */

const of = (p: Project): Health => withBusTypes(p.busTypes, () => healthOf(p, checksOf(p), deliveriesOf(p)));
const rowOf = (h: Health, id: RowId) => h.rows.find((r) => r.id === id)!;
const items = (p: Project, id: RowId): HealthItem[] => rowOf(of(p), id).items;
const said = (x: HealthItem) => [x.verdict, x.reasons.map((r) => r.text).join(' ')] as const;
const good = () => structuredClone(withSignal(prioritised(fixture()), { latencyMs: 20, endToEndMs: 40 }));
const twoReceivers = () => withSignal(fixture({ 'RX-1': { method: 'zoh', rateHz: 200 }, 'RX-2': undefined }), { latencyMs: 20, endToEndMs: 40 });

describe('the counts', () => {
  it.each([['the sample', sampleProject()], ['analog links', analogProject()], ['mixed results', twoReceivers()], ['nothing', emptyProject()]] as const)('add up to the items behind them: %s', (_, p) => {
    for (const row of of(p).rows) {
      expect(VERDICTS.reduce((n, v) => n + row.counts[v], 0)).toBe(row.items.length);
      expect(new Set(row.items.map((x) => x.key)).size).toBe(row.items.length);
      for (const x of row.items) {
        expect(x.reasons.length).toBeGreaterThan(0);
        expect(x.verdict).toBe(worstVerdict(x.reasons.map((r) => r.verdict)));
      }
    }
  });
  it('have every expected item', () => {
    const p = sampleProject();
    const h = of(p);
    expect(rowOf(h, 'definition').items).toHaveLength(p.signals.length);
    expect(rowOf(h, 'latency').items).toHaveLength(deliveriesOf(p).signals.length + deliveriesOf(p).discretes.length);
    expect(rowOf(h, 'assignment').items).toHaveLength(p.messages.flatMap((m) => m.signalIds).length + p.discreteLinks.flatMap((l) => l.discretes).length);
  });
  it('of an empty project are nothing at all, which is no pass', () => {
    const h = of(emptyProject());
    for (const row of h.rows) {
      expect(row.items).toEqual([]);
      expect(row.none).toMatch(/^No|^Nothing/);
    }
  });
  it('leave the project and the shared results as they were', () => {
    const p = sampleProject();
    const [report, deliveries] = [checksOf(p), deliveriesOf(p)];
    const before = [JSON.stringify(p), JSON.stringify(report), deliveries.signals.length];
    healthOf(p, report, deliveries);
    expect([JSON.stringify(p), JSON.stringify(report), deliveries.signals.length]).toEqual(before);
  });
});

describe('what each verdict takes', () => {
  it('a complete, passing delivery is verified, and an estimate is not', () => {
    expect(items(good(), 'latency').map((x) => x.verdict)).toEqual(['Verified']);
    expect(items(withSignal(fixture(), { endToEndMs: 40 }), 'latency').map((x) => x.verdict)).toEqual(['Estimated']);
    expect(items(overloaded(good()), 'latency')[0].verdict).toBe('Failed');
  });
  it('#112: a receiver nothing reaches is a failure in its own row, naming it', () => {
    const p = good();
    p.devices.push({ id: 'Other', title: 'Other', diagram: { x: 0, y: 0 }, ports: [] });
    p.roles['M-CAS'].Other = 'S';
    expect(items(p, 'latency').map((x) => [x.detail, x.verdict])).toEqual([['in AirData, to RX-1', 'Verified'], ['in AirData, to Other', 'Failed']]);
    const [place] = items(p, 'assignment');
    expect(said(place)).toEqual(['Failed', expect.stringContaining('Other')]);
    expect(place.link).toMatchObject({ screen: 'routing', param: 'M-CAS', target: { receiver: 'Other' } });
  });
  it('a message nobody receives is unassessed', () => {
    const p = good();
    delete p.roles['M-CAS']['RX-1'];
    expect(said(items(p, 'assignment')[0])).toEqual(['Unassessed', expect.stringContaining('No device subscribes to AirData')]);
    expect(items(p, 'latency')).toEqual([]);
  });
  it('#110: a jitter that cannot be right gives no result for the delivery', () => {
    const p = good();
    p.realizations[0].frames[0].jitterMs = -10;
    expect(said(items(p, 'assignment')[0])).toEqual(['Failed', expect.stringMatching(/jitter/i)]);
    expect(said(items(p, 'latency')[0])).toEqual(['Unassessed', expect.stringMatching(/jitter/i)]);
  });
  it('#115: two frames with one ID fail where they are placed, until one of them has another', () => {
    const p = good();
    p.realizations[1].frames[0].address = p.realizations[0].frames[0].address;
    expect(said(items(p, 'assignment')[0])).toEqual(['Failed', expect.stringContaining('already used by')]);
    p.realizations[1].frames[0].address = '0x7ff';
    const mended = structuredClone(p);
    expect(items(mended, 'assignment')[0].verdict).toBe('Verified');
  });
  it('#115: an ID used twice fails both headers of the bus', () => {
    const p = sampleProject();
    const frames = p.realizations.filter((r) => r.bus === 'CAN-A').flatMap((r) => r.frames);
    frames[1].address = frames[0].address;
    expect(items(p, 'headers').filter((x) => x.name === 'CAN-A').map((x) => x.verdict)).toEqual(['Failed', 'Failed']);
  });
  it('a header is verified only when it is ready', () => {
    for (const p of [sampleProject(), largeProject(2), analogProject()]) {
      for (const x of items(p, 'headers')) {
        const h = generateHeader(p, x.name, x.key.endsWith('/c') ? 'c' : 'cpp', 'values');
        if (x.verdict === 'Verified') expect(h.ready).toBe(true);
        if (!h.ready) expect(x.verdict).not.toBe('Verified');
      }
    }
  });
  it('the load of a bus without a limit is not a pass', () => {
    const p = good();
    expect(items(p, 'load')[0].verdict).toBe('Verified');
    const open = { ...p, buses: p.buses.map((b) => ({ ...b, loadLimitPct: undefined })) };
    expect(said(items(open, 'load')[0])).toEqual(['Unassessed', expect.stringContaining('has no load limit')]);
    expect(items(overloaded(p), 'load')[0].verdict).toBe('Failed');
  });
  it('a delivery without a limit is N/A with the reason and the place to set it, and is counted', () => {
    const p = withSignal(good(), { endToEndMs: undefined });
    const h = of(p);
    expect(h.unlimited).toBe(1);
    expect(rowOf(h, 'latency').items[0]).toMatchObject({ verdict: 'N/A', reasons: [{ text: 'No end-to-end limit is set for the signal.' }], link: { screen: 'signals', param: REF.signal } });
  });
  it('several reasons are all kept, the worst first', () => {
    const p = good();
    p.realizations[0].frames[0].address = undefined;
    p.devices.push({ id: 'Other', title: 'Other', diagram: { x: 0, y: 0 }, ports: [] });
    p.roles['M-CAS'].Other = 'S';
    expect(items(p, 'assignment')[0].reasons.map((r) => r.verdict)).toEqual(['Failed', 'Unassessed']);
  });
  it('accepting a warning says so and changes no count', () => {
    let p = sampleProject();
    const before = of(p).rows.map((r) => r.counts);
    for (const f of checksOf(p).findings.filter((x) => x.level === 'Warning')) p = acceptWarning(p, f, 'We live with it.', 'Reviewer', '2026-01-01T00:00:00Z');
    const h = of(p);
    expect(h.rows.map((r) => r.counts)).toEqual(before);
    expect(h.rows.flatMap((r) => r.items).flatMap((x) => x.reasons).some((r) => r.accepted === 'Reviewer: We live with it.' && r.verdict === 'Failed')).toBe(true);
  });
  it('uses the same words as Timing for the same delivery', () => {
    for (const p of [good(), fixture(), overloaded(fixture()), twoReceivers(), withSignal(fixture(), { endToEndMs: undefined })]) {
      const badges = timingPaths(p).flatMap((t) => t.results).map((r) => outcomeWords(r).split(', ')[0]);
      expect(items(p, 'latency').map((x) => x.verdict)).toEqual(badges);
    }
  });
});

describe('the screen', () => {
  let store: ReturnType<typeof useProject>;
  const Spy = () => { store = useProject(); return null; };
  const open = (p: Project, hash = '#/health') => { window.location.hash = hash; return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
  const go = (hash: string) => act(() => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); });
  const count = (name: RegExp) => screen.getByRole('button', { name });
  beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

  it('opens each count as a list of that many items, passing ones too, and gives the focus back', () => {
    const p = sampleProject();
    open(p);
    const total = of(p).rows.reduce((n, r) => n + VERDICTS.filter((v) => r.counts[v]).length, 0);
    const cells = () => screen.getAllByRole('button', { name: / of \d+ .* (Verified|Failed|Estimated|Unassessed|N\/A)$/ });
    expect(cells()).toHaveLength(total);
    const names = cells().map((x) => x.getAttribute('aria-label')!);
    for (const name of names) {
      const n = Number(/: (\d+) of/.exec(name)![1]);
      fireEvent.click(screen.getByRole('button', { name }));
      const lists = screen.getAllByRole('table');
      expect(within(lists[lists.length - 1]).getAllByRole('row')).toHaveLength(n + 1);
      expect(document.activeElement!.getAttribute('data-health')).toBe('list');
      fireEvent.click(screen.getByRole('button', { name: 'Close list' }));
      expect(document.activeElement).toBe(screen.getByRole('button', { name }));
    }
  });
  it('restores the list and the item after following it to its editor', async () => {
    open(sampleProject());
    fireEvent.click(count(/^Receiver latency: .* Unassessed$/));
    const hash = window.location.hash;
    expect(hash).toBe('#/health/latency?verdict=Unassessed');
    const link = screen.getAllByRole('link', { name: /^Open in Timing: / })[1];
    const name = link.getAttribute('aria-label')!;
    fireEvent.click(link);
    expect(screen.getByRole('heading', { level: 1 }).textContent).not.toBe('Health');
    go(hash);
    await waitFor(() => expect(document.activeElement!.getAttribute('aria-label')).toBe(name));
    expect(count(/^Receiver latency: .* Unassessed$/).getAttribute('aria-pressed')).toBe('true');
  });
  it('says what became of the item when it was repaired', () => {
    const p = twoReceivers();
    open(p);
    fireEvent.click(count(/^Receiver latency: 1 of 2 .* Unassessed$/));
    const hash = window.location.hash;
    fireEvent.click(screen.getByRole('link', { name: /to RX-2$/ }));
    act(() => store.update((q) => ({ ...q, devices: q.devices.map((d) => (d.id === 'RX-2' ? { ...d, sampling: { method: 'zoh', rateHz: 200 } } : d)) })));
    go(hash);
    expect(screen.getByText(/is now Estimated\.$/)).toBeTruthy();
    expect(screen.getByText('None of them is Unassessed now.')).toBeTruthy();
    expect(count(/^Receiver latency: 2 of 2 .* Estimated$/)).toBeTruthy();
  });
  it('shows what blocks a release, as the release itself decides it', () => {
    const p = sampleProject();
    open(p);
    const blockers = releaseBlockers(p);
    expect(blockers.length).toBeGreaterThan(0);
    for (const b of blockers) expect(screen.getByText(/^Blocked by/).textContent).toContain(b);
  });
  it('says nothing is verified where there is nothing to count', () => {
    open(emptyProject());
    expect(screen.getAllByText('Nothing to count, so nothing is verified')).toHaveLength(6);
    expect(screen.queryByRole('button', { name: / of \d+ / })).toBeNull();
  });
  it('says when what it shows is of an earlier version', () => {
    vi.useFakeTimers();
    open(largeProject(60));
    expect(screen.getByText('Of the project as it is on screen')).toBeTruthy();
    act(() => store.update((p) => ({ ...p, devices: p.devices.map((d, i) => (i ? d : { ...d, title: 'A' })) })));
    expect(screen.getByText('Being worked out')).toBeTruthy();
    expect(screen.queryByText('Of the project as it is on screen')).toBeNull();
    act(() => { vi.runAllTimers(); });
    expect(screen.getByText('Of the project as it is on screen')).toBeTruthy();
  });
  it.each(['philosophy', 'checks'])('is reached from %s', (from) => {
    open(sampleProject(), `#/${from}`);
    fireEvent.click(within(screen.getByRole('main')).getAllByRole('link').find((a) => a.getAttribute('href') === '#/health')!);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Health');
  });
});
