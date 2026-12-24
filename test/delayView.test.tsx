import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import {
  arrange, clearFilters, DEFAULT_VIEW, delayRows, filterCounts, filterRows, isOpen, isWithin, setGroups, setSearch, summarize, summaryParts, toggleGroup, toggleRow, verdict,
  type DelayRow, type DelayView, type GroupKey,
} from '../src/webview/lib/delayView';
import { analogDelays, analogPaths } from '../src/webview/lib/analogDelay';
import { receiverDelays } from '../src/webview/lib/endToEndDelay';
import { navigate } from '../src/webview/lib/router';
import { setDeviceSampling } from '../src/webview/lib/sampling';
import { timingPaths } from '../src/webview/lib/timing';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Bus, Device, Frame, Message, Project, Realization, Signal } from '../src/webview/model/types';

/** A project with nothing in it but what the test names. */
const empty = (): Project => ({ ...sampleProject(), signals: [], subsystems: [{ id: 'SUB-1', name: 'Air data' }], messages: [], devices: [], buses: [], realizations: [], roles: {}, mappings: [], discreteLinks: [], connectors: [] });
const signal = (id: string, name: string, endToEndMs: number): Signal => ({ id, name, type: 'float', unit: 'kt', min: 0, max: 512, bandwidthHz: 10, maxRate: 10, latencyMs: 20, endToEndMs });
const bus = (name: string, bitRate = 500_000): Bus => ({ ...sampleProject().buses.find((b) => b.name === 'CAN-A')!, name, id: `BUS-${name}`, bitRate });
const device = (id: string, buses: string[], rateHz?: number): Device => ({ id, title: id, ports: buses.map((b) => ({ name: `P-${b}`, bus: b })), diagram: { x: 0, y: 0 }, ...(rateHz ? { sampling: { method: 'zoh', rateHz } } : {}) });
const message = (id: string, signalIds: string[]): Message => ({ id, name: `Msg ${id}`, subsystemId: 'SUB-1', signalIds, requirements: [] });
const realization = (id: string, messageId: string, busName: string, frames: Frame[]): Realization => ({ id, messageId, bus: busName, title: id, frames });

const RECEIVERS = ['FCC-A', 'FCC-B', 'EICAS', 'PFD'];
const roles = (publisher: string, receivers: string[]) => Object.fromEntries([[publisher, 'P' as const], ...receivers.map((r) => [r, 'S' as const] as const)]);

/** One signal on two buses to four receivers. */
const eight = (): Project => ({
  ...empty(),
  signals: [signal('S1', 'Airspeed', 20)], messages: [message('M1', ['S1'])],
  buses: [bus('CAN-A'), bus('CAN-B')],
  devices: [device('ADC-1', ['CAN-A', 'CAN-B']), ...RECEIVERS.map((r) => device(r, ['CAN-A', 'CAN-B'], 100))],
  realizations: ['CAN-A', 'CAN-B'].map((b, i) => realization(`R${i + 1}`, 'M1', b, [{ id: `R${i + 1}-F1`, address: '0x18F', rateHz: 50, payloadBytes: 8 }])),
  roles: { M1: roles('ADC-1', RECEIVERS) },
});

const rowsOf = (p: Project) => delayRows(p, receiverDelays(timingPaths(p)));
const view = (v: Partial<DelayView> = {}): DelayView => ({ ...DEFAULT_VIEW, ...v });
const GROUPINGS: GroupKey[] = ['receiver', 'signal', 'subsystem', 'publisher', 'message', 'bus', 'status', 'none'];

/** Rows with chosen results, where only the view is under test. */
const [template] = rowsOf(eight());
const made = (key: string, r: Partial<DelayRow>): DelayRow => ({ ...template, key, status: 'bounded', late: false, estimated: false, delayMs: 10, marginMs: 10, ...r });
const MIXED = [
  made('ok', { marginMs: 5, delayMs: 15 }),
  made('late', { late: true, marginMs: -11.3, delayMs: 31.3 }),
  made('est-late', { status: 'estimated', estimated: true, late: true, marginMs: -2, delayMs: 22 }),
  made('est-ok', { status: 'estimated', estimated: true, marginMs: 3, delayMs: 17 }),
  made('open', { status: 'incomplete', marginMs: undefined, delayMs: undefined, knownMarginMs: 4, knownDelayMs: 16 }),
  made('open-late', { status: 'incomplete', late: true, marginMs: undefined, delayMs: undefined, knownMarginMs: -1, knownDelayMs: 21 }),
  made('over', { status: 'overloaded', marginMs: undefined, delayMs: undefined, knownMarginMs: undefined, knownDelayMs: undefined }),
];
const keysOf = (v: Partial<DelayView>, rows = MIXED) => arrange(rows, view({ group: 'none', ...v })).flatMap((g) => g.rows.map((r) => r.key));

describe('delay view', () => {
  it('keeps eight paths for one signal on two buses to four receivers, however they are grouped', () => {
    const rows = rowsOf(eight());
    expect(new Set(rows.map((r) => r.key)).size).toBe(8);
    const count = (group: GroupKey) => arrange(rows, view({ group })).length;
    expect([count('receiver'), count('bus'), count('signal')]).toEqual([4, 2, 1]);
    for (const group of GROUPINGS) expect(arrange(rows, view({ group })).reduce((n, g) => n + g.rows.length, 0)).toBe(8);
  });

  it('puts a message with two publishers in one group, not in both', () => {
    const p = eight();
    const two = { ...p, devices: [...p.devices, device('ADC-2', ['CAN-A', 'CAN-B'])], roles: { M1: { ...p.roles.M1, 'ADC-2': 'P' as const } } };
    const groups = arrange(rowsOf(two), view({ group: 'publisher' }));
    expect(groups.map((g) => [g.title, g.rows.length])).toEqual([['ADC-1, ADC-2', 8]]);
  });

  it('keeps signals that share a name, and frames without a label, apart', () => {
    const p = eight();
    const q: Project = {
      ...p, signals: [signal('S1', 'Airspeed', 20), signal('S2', 'Airspeed', 40)], messages: [message('M1', ['S1', 'S2'])],
      realizations: [realization('R1', 'M1', 'CAN-A', [{ id: 'F1', rateHz: 50, payloadBytes: 8, signalIds: ['S1', 'S2'] }, { id: 'F2', rateHz: 50, payloadBytes: 8, signalIds: ['S1'] }])],
    };
    const rows = rowsOf(q);
    expect(rows).toHaveLength(12);
    expect(new Set(rows.map((r) => r.key)).size).toBe(12);
    expect(arrange(rows, view({ group: 'signal' })).map((g) => [g.title, g.rows.length])).toEqual([['Airspeed (S1)', 8], ['Airspeed (S2)', 4]]);
    expect([...new Set(rows.map((r) => r.frame))]).toEqual(['F1', 'F2']);
  });

  it('finds a path by every kind of name, in any case, with all words required', () => {
    const rows = rowsOf(eight());
    for (const word of ['airspeed', 's1', 'msg m1', 'm1', 'adc-1', 'fcc-a', 'can-b', '0x18f', 'r2-f1', 'zero-order']) expect(filterRows(rows, view({ search: word })).length, word).toBeGreaterThan(0);
    expect(filterRows(rows, view({ search: 'FCC-A can-b' }))).toHaveLength(1);
    expect(filterRows(rows, view({ search: 'FCC-A nowhere' }))).toHaveLength(0);
  });

  it('counts a late incomplete path under both, once in the total, and never as passing', () => {
    expect(filterCounts(MIXED, view())).toEqual({ all: 7, late: 3, overloaded: 1, incomplete: 2, within: 2, nolimit: 0, estimated: 2 });
    expect(filterRows(MIXED, view({ status: 'within' })).map((r) => r.key)).toEqual(['ok', 'est-ok']);
    expect(MIXED.filter((r) => r.status === 'incomplete' || r.status === 'overloaded').some(isWithin)).toBe(false);
    expect(filterRows(MIXED, view({ status: 'late', estimated: true })).map((r) => r.key)).toEqual(['est-late']);
    // Each chip promises what pressing it lists.
    for (const status of ['all', 'late', 'overloaded', 'incomplete', 'within'] as const) {
      expect(filterRows(MIXED, view({ status, estimated: true }))).toHaveLength(filterCounts(MIXED, view({ status: 'late', estimated: true }))[status]);
    }
    expect(MIXED.map(verdict)).toEqual(['Verified', 'Failed, late', 'Failed, late', 'Estimated', 'Unassessed, incomplete', 'Failed, late, incomplete', 'Failed, overloaded']);
  });

  it('sorts on unrounded figures, with overloaded and incomplete paths on top by default', () => {
    expect(keysOf({})).toEqual(['over', 'open-late', 'open', 'late', 'est-late', 'est-ok', 'ok']);
    expect(keysOf({ descending: true })).toEqual(['ok', 'est-ok', 'est-late', 'late', 'open', 'open-late', 'over']);
    expect(keysOf({ sort: 'delay' }).slice(0, 4)).toEqual(['ok', 'est-ok', 'est-late', 'late']);
    const close = [made('b', { marginMs: 1.0004 }), made('a', { marginMs: 1.0001 }), made('c', { marginMs: 1.0009 })];
    expect(keysOf({}, close)).toEqual(['a', 'b', 'c']);
  });

  it('takes a group minimum from finite margins of the rows shown', () => {
    expect(summarize(MIXED).tightest?.key).toBe('late');
    expect(summarize(filterRows(MIXED, view({ estimated: true }))).tightest?.key).toBe('est-late');
    expect(summarize(filterRows(MIXED, view({ status: 'incomplete' }))).tightest).toBeUndefined();
    expect(summaryParts(summarize(MIXED)).map((x) => x.text)).toEqual(['7 paths', '3 late', '1 overloaded', '2 incomplete', 'minimum margin −11.30 ms']);
    expect(summaryParts(summarize([MIXED[3]])).at(-1)!.text).toBe('minimum margin +3.00 ms by estimate');
  });

  it('opens matching groups for a search and puts the earlier state back afterwards', () => {
    const before = toggleRow(toggleGroup(view(), 'FCC-A'), 'row');
    let v = setSearch(before, 'air');
    expect(isOpen(v, 'FCC-A')).toBe(true);
    v = setGroups(v, ['FCC-A', 'FCC-B'], false);
    expect(isOpen(v, 'FCC-B')).toBe(false);
    v = clearFilters(v);
    expect([isOpen(v, 'FCC-A'), isOpen(v, 'FCC-B'), v.expanded.has('row')]).toEqual([false, true, true]);
    // Closing a receiver says nothing about the same LRU as a publisher.
    expect(isOpen({ ...v, group: 'publisher' }, 'FCC-A')).toBe(true);
  });
});

let store: ReturnType<typeof useProject>;
function Probe() {
  store = useProject();
  return null;
}
const open = (p: Project) => {
  navigate('timing');
  return render(<ProjectProvider initial={p}><Probe /><Shell /></ProjectProvider>);
};
const panel = () => screen.getByRole('heading', { name: 'End-to-end delay by receiver' }).closest('section')!;
const inPanel = () => within(panel());
const header = (name: RegExp) => inPanel().getByRole('button', { name });
const details = () => inPanel().queryAllByRole('button', { name: /^Details of/ });
const search = (text: string) => fireEvent.change(inPanel().getByLabelText('Search'), { target: { value: text } });
const groupBy = (value: GroupKey) => fireEvent.change(inPanel().getByLabelText('Group by'), { target: { value } });
const chip = (name: RegExp) => inPanel().getByRole('button', { name });

describe('receiver delays on Timing', () => {
  beforeEach(() => {
    window.scrollTo = vi.fn() as typeof window.scrollTo;
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('searches, filters and sorts to the figures of the model itself', () => {
    const p = setDeviceSampling(setDeviceSampling(sampleProject(), 'FCC-A', { rateHz: 40 }), 'FCC-B', { rateHz: 50 });
    const model = receiverDelays(timingPaths(p));
    const late = model.filter((r) => r.receiver === 'FCC-A' && r.late && r.status !== 'overloaded');
    const tightest = Math.min(...late.map((r) => r.marginMs!));
    expect(late.length).toBeGreaterThan(1);
    open(p);
    search('fcc-a');
    fireEvent.click(chip(/^Late/));
    // Default order is by margin already; the heading says so.
    expect(inPanel().getByRole('columnheader', { name: /Margin/ }).getAttribute('aria-sort')).toBe('ascending');
    expect(chip(/^Late/).textContent).toBe(`Late ${late.length}`);
    expect(panel().querySelector('.dl-count')!.textContent).toMatch(new RegExp(`^${late.length} of ${model.length + analogDelays(analogPaths(p)).length} paths`));
    const min = `minimum margin −${Math.abs(tightest).toFixed(2)} ms`;
    expect(header(/^FCC-A · /).textContent).toContain(min);
    expect(details()[0].closest('tr')!.textContent).toContain(`−${Math.abs(tightest).toFixed(2)}`);
    fireEvent.click(inPanel().getByRole('button', { name: /^Margin/ }));
    expect(inPanel().getByRole('columnheader', { name: /Margin/ }).getAttribute('aria-sort')).toBe('descending');
    expect(details().at(-1)!.closest('tr')!.textContent).toContain(`−${Math.abs(tightest).toFixed(2)}`);
  });

  it('keeps the warning on a closed group, and the closed group after a search that finds nothing', () => {
    open(eight());
    expect(details()).toHaveLength(8);
    fireEvent.click(header(/^FCC-A · /));
    expect(header(/^FCC-A · /).getAttribute('aria-expanded')).toBe('false');
    expect(header(/^FCC-A · /).textContent).toMatch(/2 paths · 2 late · minimum margin −/);
    expect(details()).toHaveLength(6);
    search('no such thing');
    expect(inPanel().getByText(/No matching paths/)).toBeTruthy();
    fireEvent.click(inPanel().getByRole('button', { name: 'Clear filters' }));
    expect(header(/^FCC-A · /).getAttribute('aria-expanded')).toBe('false');
    expect(details()).toHaveLength(6);
    search('FCC-A');
    expect(details()).toHaveLength(2);
    search('');
    expect(details()).toHaveLength(6);
    fireEvent.click(inPanel().getByRole('button', { name: 'Collapse all groups' }));
    expect(details()).toHaveLength(0);
    fireEvent.click(inPanel().getByRole('button', { name: 'Expand all groups' }));
    expect(details()).toHaveLength(8);
  });

  it('says so when there are no paths at all', () => {
    open(empty());
    expect(inPanel().getByText(/No timing paths configured/)).toBeTruthy();
    expect(inPanel().queryByLabelText('Search')).toBeNull();
  });

  it('opens a row to every value of the single-signal table', () => {
    const p = setDeviceSampling(eight(), 'FCC-A', { method: 'interp', rateHz: 100 });
    navigate('signals', 'S1');
    const first = render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
    const table = screen.getByRole('region', { name: 'Delay by receiver' });
    expect(screen.queryByLabelText('Group by')).toBeNull();
    const cells = [...within(table).getAllByRole('row').find((r) => /FCC-A on CAN-A/.test(r.textContent!))!.querySelectorAll('td')].map((c) => c.textContent!);
    first.unmount();
    open(p);
    expect(document.querySelector('.dl-detail')).toBeNull();
    fireEvent.click(details().find((b) => /to FCC-A on CAN-A/.test(b.getAttribute('aria-label')!))!);
    const fact = (label: string) => inPanel().getAllByText(label, { selector: '.dl-detail dt' })[0].nextElementSibling!.textContent!;
    const [, method, specified, access, frame, receive, rebuild, nominal, slowest, margin, status, nominalError, worstError] = cells;
    expect(`${fact('Sampling method')}${fact('Receiver rate')}`).toBe(method);
    expect([fact('Specified delay'), fact('Wait for the bus'), fact('Receiver sampling wait'), fact('Reconstruction delay')]).toEqual([specified, access, receive, rebuild]);
    expect(inPanel().getAllByText('Transmission', { selector: '.dl-detail dt' })[0].nextElementSibling!.textContent).toBe(frame);
    expect(fact('Nominal modelled delay')).toBe(nominal);
    expect(slowest).toBe(`${fact('Slowest modelled delay')} of 20`);
    expect(fact('Margin')).toBe(margin);
    expect(fact('Status').startsWith(status)).toBe(true);
    expect([fact('Average value error'), fact('Largest value error')]).toEqual([nominalError, worstError]);
  });

  it('comes back from a device to the same rows, scroll and focus, with nothing to undo or save', () => {
    open(eight());
    groupBy('bus');
    search('airspeed');
    fireEvent.click(chip(/^Late/));
    fireEvent.click(inPanel().getByRole('button', { name: /^Delay/ }));
    fireEvent.click(details()[1]);
    const name = details()[1].getAttribute('aria-label')!;
    const link = within(details()[1].closest('tr')!).getAllByRole('link')[1];
    const receiver = link.textContent!;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 300 } as DOMRect);
    fireEvent.click(link);
    expect(screen.queryByRole('heading', { name: 'End-to-end delay by receiver' })).toBeNull();
    // On return the row is 1200 px down a page that starts at the top.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 1200 } as DOMRect);
    fireEvent.click(screen.getAllByRole('link', { name: 'Timing' })[0]);
    expect((inPanel().getByLabelText('Search') as HTMLInputElement).value).toBe('airspeed');
    expect((inPanel().getByLabelText('Group by') as HTMLSelectElement).value).toBe('bus');
    expect(chip(/^Late/).getAttribute('aria-pressed')).toBe('true');
    expect(inPanel().getByRole('columnheader', { name: /Delay/ }).getAttribute('aria-sort')).toBe('ascending');
    expect(inPanel().getByRole('button', { name }).getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement!.textContent).toBe(receiver);
    expect(document.activeElement!.closest('tr')!.contains(inPanel().getByRole('button', { name }))).toBe(true);
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 900);
    expect([store.dirty, store.edits]).toEqual([false, 0]);
  });

  it('lets a link to one path win over where the list was left', () => {
    open(eight());
    fireEvent.click(within(details()[0].closest('tr')!).getAllByRole('link')[0]);
    act(() => navigate('timing', 'S1', { realization: 'R1', frame: 'R1-F1', signal: 'S1', receiver: 'PFD' }));
    expect(panel().contains(document.activeElement)).toBe(false);
  });

  it('passes the finding under review along on every link, so the way back stays', () => {
    open(eight());
    act(() => navigate('timing', undefined, { finding: 'late:x' }));
    fireEvent.click(details()[0]);
    const links = inPanel().getAllByRole('link', { hidden: true });
    expect(links.length).toBeGreaterThan(16);
    expect(links.filter((a) => !a.getAttribute('href')!.includes('finding=late%3Ax')).map((a) => a.textContent)).toEqual([]);
    fireEvent.click(within(details()[0].closest('tr')!).getAllByRole('link')[0]);
    expect(screen.getByText(/Back to Checks/i)).toBeTruthy();
  });

  it('flags unknown sampling, overload and estimates without passing them', () => {
    const p = eight();
    // FCC-A has no rate. Frames on CAN-B have no address, so their order is not known. CAN-C is far too slow.
    const q: Project = {
      ...p, buses: [...p.buses, bus('CAN-C', 1000)], signals: [signal('S1', 'Airspeed', 500)],
      devices: [device('ADC-1', ['CAN-A', 'CAN-B', 'CAN-C']), device('FCC-A', ['CAN-A']), device('FCC-B', ['CAN-B'], 100), device('PFD', ['CAN-C'], 100)],
      realizations: [
        p.realizations[0],
        realization('R2', 'M1', 'CAN-B', [{ id: 'F1', rateHz: 50, payloadBytes: 8, signalIds: ['S1'] }, { id: 'F2', rateHz: 50, payloadBytes: 8, signalIds: ['S1'] }]),
        realization('R3', 'M1', 'CAN-C', [{ id: 'F3', address: '0x1', rateHz: 50, payloadBytes: 8 }]),
      ],
      roles: { M1: roles('ADC-1', ['FCC-A', 'FCC-B', 'PFD']) },
    };
    open(q);
    expect(['All', 'Late', 'Overloaded', 'Incomplete', 'Within limit', 'Estimated'].map((x) => chip(new RegExp(`^${x} \\d`)).textContent)).toEqual(['All 4', 'Late 0', 'Overloaded 1', 'Incomplete 1', 'Within limit 2', 'Estimated 2']);
    expect(header(/^PFD · /).textContent).toBe('▾PFD · 1 path · 1 overloaded');
    expect(header(/^FCC-A · /).textContent).toBe('▾FCC-A · 1 path · 1 incomplete');
    expect(header(/^FCC-B · /).textContent).toMatch(/2 paths · minimum margin \+\d+\.\d\d ms by estimate$/);
    const cell = (name: RegExp) => details().find((b) => name.test(b.getAttribute('aria-label')!))!.closest('tr')!;
    expect(cell(/FCC-B/).textContent).toMatch(/EstimatedEstimated$/);
    expect(cell(/FCC-B/).querySelector('.ok')).toBeNull();
    expect(cell(/PFD/).textContent).toMatch(/No limit.*No finite margin.*Failed, overloaded/);
    expect(cell(/FCC-A/).textContent).toMatch(/at least .*Unassessed, incomplete/);
    fireEvent.click(chip(/^Estimated/));
    expect(details()).toHaveLength(2);
  });

  it('drops the view when another data folder is opened, and keeps it when the same one is read again', async () => {
    vi.resetModules();
    vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: () => undefined }));
    const fresh = { ...(await import('../src/webview/App')), ...(await import('../src/webview/lib/router')) };
    fresh.navigate('timing');
    render(<fresh.App />);
    const post = (session: number, folder: string, reason: 'load' | 'external') => act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: { type: 'project', reason, session, folder, revision: `${session}-${reason}`, project: eight() } }));
    });
    post(1, '/one', 'load');
    search('FCC-A');
    expect(details()).toHaveLength(2);
    post(1, '/one', 'external');
    expect(details()).toHaveLength(2);
    post(2, '/two', 'load');
    expect((inPanel().getByLabelText('Search') as HTMLInputElement).value).toBe('');
    expect(details()).toHaveLength(8);
    vi.unstubAllGlobals();
  });

  it('stays usable with 1,000 paths', () => {
    const ids = Array.from({ length: 125 }, (_, i) => `S${i}`);
    const base = eight();
    const p: Project = { ...base, signals: ids.map((id, i) => signal(id, `Signal ${i}`, 20 + i)), messages: [message('M1', ids)] };
    // Limits are several times what an idle machine needs, so only a change in kind fails them.
    const timed = (work: () => void) => { const t = performance.now(); work(); return performance.now() - t; };
    const rows = rowsOf(p);
    expect(rows).toHaveLength(1000);
    expect(timed(() => GROUPINGS.forEach((group) => arrange(rows, view({ group }))))).toBeLessThan(2000);
    open(p);
    // Drawn 200 at a time, all of them within reach.
    expect(details()).toHaveLength(200);
    const bar = () => within(screen.getByRole('navigation', { name: 'Pages of paths, above the list' }));
    expect(bar().getByRole('status').textContent).toBe('1 to 200 of 1,000 paths');
    fireEvent.click(bar().getByRole('button', { name: 'Last page of paths' }));
    expect(bar().getByRole('status').textContent).toMatch(/to 1,000 of 1,000 paths$/);
    fireEvent.click(bar().getByRole('button', { name: 'First page of paths' }));
    expect(document.querySelectorAll('.dl-detail')).toHaveLength(0);
    const first = details()[0];
    expect(timed(() => fireEvent.click(first))).toBeLessThan(2000);
    expect(document.querySelectorAll('.dl-detail')).toHaveLength(1);
    expect(timed(() => search('signal 12 FCC-A'))).toBeLessThan(3000);
    expect(details()).toHaveLength(2 * 7); // Signals 12, 112 and 120 to 124, on two buses
    expect([store.dirty, store.edits]).toEqual([false, 0]);
  }, 60_000);
});
