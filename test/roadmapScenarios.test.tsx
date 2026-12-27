import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { settled, stored } from '../src/core/stored/names';
import { Shell } from '../src/webview/App';
import { rateGuide } from '../src/webview/lib/changeRateSession';
import { runChecks } from '../src/core/checks';
import { healthOf } from '../src/core/health';
import { withBusTypes } from '../src/core/protocols';
import { buildReport } from '../src/core/report/reportModel';
import { NO_FILTER } from '../src/core/report/scope';
import { navigate, parseHash } from '../src/webview/lib/router';
import { checksOf, deliveriesOf } from '../src/core/shared';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';
import { analogProject } from './analogFixture';
import { hardware } from './addSignalFixture';
import { CAN, shared } from './rateFixture';
import { REF } from './timingFixture';
import { received, type Sent } from '../src/core/stored/records';
import { wholeOf } from './handedOver';

/* Issue #142: what the screens say together, each scenario from the first press to the last. */

let link: { postMessage: (m: ToHost) => void } | undefined;
vi.mock('../src/webview/model/host', async (real) => ({ ...(await real<object>()), host: () => link }));
let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const show = (p?: Project) => render(<ProjectProvider {...(p ? { initial: p } : {})}><Grab /><Shell /></ProjectProvider>);
const press = (name: string | RegExp) => fireEvent.click(screen.getAllByRole('button', { name })[0]);
const follow = (name: string | RegExp) => fireEvent.click(screen.getAllByRole('link', { name })[0]);
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const accept = () => { const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box && !(box as HTMLInputElement).checked) fireEvent.click(box); };

beforeEach(() => { link = undefined; rateGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); rateGuide.end(); vi.restoreAllMocks(); });

/** What Health, Checks and the latency report each say of the same project. */
function told(p: Project) {
  return withBusTypes(p.busTypes, () => {
    const checks = checksOf(p);
    const items = healthOf(p, checks, deliveriesOf(p)).rows.find((r) => r.id === 'latency')!.items.filter((x) => !x.key.startsWith('discrete/'));
    const made = buildReport({ project: p, source: { kind: 'working', unsaved: false }, scope: { kind: 'project' }, filter: NO_FILTER, breakdown: 'every', now: new Date('2026-05-06T07:08:09Z'), timeZone: 'UTC' });
    if ('problem' in made) throw new Error(made.problem);
    const { report } = made;
    return {
      items, report,
      unreached: checks.findings.filter((f) => f.id.startsWith('routing-undelivered:')).map((f) => f.id.slice('routing-undelivered:'.length)).sort(),
      noRoute: [...new Set(report.omissions.filter((o) => o.reasons.some((r) => /^No route|not put on any bus/.test(r))).map((o) => `${o.messageId}/${o.receiver}`))].sort(),
      omitted: report.omissions.map((o) => `${o.messageId}/${o.signalId}/${o.receiver}`),
    };
  });
}

function agree(p: Project) {
  const { items, report, unreached, noRoute, omitted } = told(p);
  expect(report.subscriptions.requested).toBe(items.length);
  expect(noRoute).toEqual(unreached);
  const byKey = new Map(items.map((x) => [x.key, x.verdict]));
  for (const key of omitted) expect(byKey.get(key), key).not.toBe('Verified');
  // Only a delivery whose every path is proven, within a limit, passes.
  for (const x of items.filter((i) => i.verdict === 'Verified')) {
    const rows = report.rows.filter((r) => `${r.messageId}/${r.signalId}/${r.receiver}` === x.key);
    expect(rows.length, x.key).toBeGreaterThan(0);
    for (const r of rows) expect([r.status, r.late, r.limitMs !== undefined], x.key).toEqual(['bounded', false, true]);
  }
}

/** FCC-B is not wired to anything. */
const cut = (p = hardware()): Project => settled({ ...p, devices: p.devices.map((d) => (d.id === 'FCC-B' ? { ...d, ports: d.ports.map((port) => ({ ...port, bus: '' })) } : d)) });

describe('a disconnected receiver, from Health', () => {
  const failed = (p: Project) => told(p).items.filter((x) => x.key.startsWith('ICD-MSG-0142/') && x.key.endsWith('/FCC-B') && x.evidence === 'No route');

  function connect(p: Project) {
    act(() => navigate('health'));
    show(p);
    press(/^Receiver latency: .* Failed/);
    follow(/^Open route: .*FCC-B/);
    expect(parseHash(window.location.hash)).toMatchObject({ screen: 'routing', param: 'ICD-MSG-0142', target: { receiver: 'FCC-B' } });
    press('Edit');
    press('ADC-1 CAN1 → FCC-B CAN1 over CAN-A');
    press('Apply');
  }

  it('gets a port that fits, and Health, Checks and the latency report count the same before and after', () => {
    const p = cut();
    agree(p);
    expect(failed(p).length).toBeGreaterThan(0);
    expect(told(p).unreached).toContain('ICD-MSG-0142/FCC-B');
    connect(p);
    expect(now.project.devices.find((d) => d.id === 'FCC-B')!.ports.find((x) => x.name === 'CAN1')!.bus).toBe('CAN-A');
    expect(now.edits).toBe(1);
    agree(now.project);
    expect(failed(now.project)).toEqual([]);
    expect(told(now.project).items.some((x) => x.verdict === 'Verified')).toBe(true);
    expect(told(now.project).unreached).not.toContain('ICD-MSG-0142/FCC-B');

    // The screens show those very numbers.
    act(() => navigate('checks'));
    const errors = runChecks(now.project).findings.filter((f) => f.level === 'Error').length;
    expect(within(screen.getByRole('group', { name: 'Filter findings' })).getByRole('button', { name: /^Errors/ }).textContent).toBe(`Errors ${errors}`);
    act(() => navigate('health'));
    for (const v of ['Verified', 'Failed', 'Estimated', 'Unassessed'] as const) {
      const items = withBusTypes(now.project.busTypes, () => healthOf(now.project, checksOf(now.project), deliveriesOf(now.project))).rows.find((r) => r.id === 'latency')!.items;
      const n = items.filter((x) => x.verdict === v).length;
      const at = screen.queryByRole('button', { name: new RegExp(`^Receiver latency: .* ${v}$`) });
      expect(at ? parseInt(at.textContent!) : 0, v).toBe(n);
    }
  });

  it('is not verified while its reading rate is unknown', () => {
    const p = cut();
    connect({ ...p, devices: p.devices.map((d) => { if (d.id !== 'FCC-B') return d; const { sampling: _, ...rest } = d; return rest; }) });
    const its = told(now.project).items.filter((x) => x.key.startsWith('ICD-MSG-0142/') && x.key.endsWith('/FCC-B') && x.verdict !== 'N/A');
    expect(its.length).toBeGreaterThan(0);
    for (const x of its) expect(['Unassessed', 'Failed'], x.key).toContain(x.verdict);
    agree(now.project);
  });

  it.each([
    ['no specified delay', (p: Project): Project => ({ ...p, signals: p.signals.map(({ latencyMs: _, ...s }) => s) })],
    ['no payload sizes', (p: Project): Project => ({ ...p, realizations: p.realizations.map((r) => ({ ...r, frames: r.frames.map(({ payloadBytes: _, ...f }) => f) })) })],
    ['no frame IDs', (p: Project): Project => ({ ...p, realizations: p.realizations.map((r) => ({ ...r, frames: r.frames.map(({ address: _, ...f }) => f) })) })],
    ['no bit rates', (p: Project): Project => ({ ...p, buses: p.buses.map(({ bitRate: _, ...b }) => b as Project['buses'][number]) })],
    ['no frames', (p: Project): Project => ({ ...p, realizations: p.realizations.map((r) => ({ ...r, frames: [] })) })],
    ['no routes', (p: Project): Project => ({ ...p, realizations: [] })],
    ['analog links', () => analogProject()],
    ['nothing taken away', (p: Project) => p],
  ] as const)('the three agree with %s', (_, without) => agree(without(hardware())));
});

describe('a change of rate', () => {
  const rates = (p: Project) => Object.fromEntries(p.realizations.flatMap((r) => r.frames.map((f) => [f.id, f.rateHz])));
  /** A folder: it keeps the last project it was sent, and gives that to whoever opens it. */
  function folder(p: Project) {
    const disk = { project: JSON.stringify(stored(p)), revision: 1, saves: 0 };
    const say = (m: ToWebview) => window.dispatchEvent(new MessageEvent('message', { data: JSON.parse(JSON.stringify(m)) }));
    link = {
      postMessage: (m) => queueMicrotask(() => act(() => {
        if (m.type === 'ready') say({ type: 'project', reason: 'load', session: 1, revision: `v${disk.revision}`, project: JSON.parse(disk.project) as Project, folder: '/data/icd', user: 'someone' });
        if (m.type === 'save') { disk.project = JSON.stringify(wholeOf(m, received(JSON.parse(disk.project) as Sent))); disk.saves++; say({ type: 'saved', session: 1, version: m.version, revision: `v${++disk.revision}` }); }
      })),
    };
    return disk;
  }
  const at = ['timing', REF.signal, { ...REF, tab: 'bus' }] as const;
  async function preview() {
    act(() => navigate(...at));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Change rate step by step' }));
    fireEvent.change(screen.getByLabelText('Rate, Hz'), { target: { value: '100' } });
    press(/^Continue/);
    fireEvent.click(within(screen.getByRole('region', { name: /CAN-A/ })).getByRole('checkbox'));
    press(/^Continue/);
    expect(title()).toBe('Compare with the design');
    const receivers = within(screen.getByRole('region', { name: 'Receivers compared' })).getAllByRole('rowheader').map((x) => /to (RX-\d)/.exec(x.textContent!)?.[1]);
    expect(new Set(receivers)).toEqual(new Set(['RX-1', 'RX-2', 'RX-3']));
  }

  it('cancelled leaves everything as it was, applied can be undone, and saved is there when it is opened again', async () => {
    const disk = folder(settled(shared()));
    const first = disk.project;
    await preview();
    const before = now.project;
    press('Discard draft'); press('Discard draft');
    expect([now.project === before, now.dirty, now.edits, disk.saves]).toEqual([true, false, 0, 0]);
    expect(parseHash(window.location.hash)).toMatchObject({ screen: 'timing', param: REF.signal, target: { ...REF, tab: 'bus' } });
    cleanup();

    await preview();
    const old = rates(now.project);
    press(/^Continue/); accept(); press('Apply to working copy');
    expect(rates(now.project)).toEqual({ ...old, [CAN]: 100 });
    press('Undo this change');
    expect(rates(now.project)).toEqual(old);
    expect(now.dirty).toBe(false);
    expect(disk.project).toBe(first);

    accept(); press('Apply to working copy');
    await act(async () => { now.save(); });
    expect([disk.saves, now.dirty]).toEqual([1, false]);
    const kept = now.project;
    cleanup(); rateGuide.end();

    act(() => navigate(...at));
    show();
    await screen.findByRole('button', { name: 'Change rate step by step' });
    expect(rates(now.project)).toEqual({ ...old, [CAN]: 100 });
    expect(stored(now.project)).toEqual(stored(kept));
    expect(now.dirty).toBe(false);
  });
});
