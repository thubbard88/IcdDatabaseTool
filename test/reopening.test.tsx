import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LastPlaces, placeIn } from '../src/extension/lastPlace';
import type { Found, Unsaved } from '../src/extension/keptEdits';
import { SessionHost } from '../src/extension/session';
import type { Location } from '../src/storage/location';
import type { PageAddress, ToHost, ToWebview } from '../src/storage/messages';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { hardware } from './addSignalFixture';
import { largeProject } from './largeProject';
import { checked } from './present';
import { memoryStorage } from './storages';

/* Issue #254: the workbench opens where it was left, and says on every screen what is not committed. */

const p = sampleProject();
const at = (path: string): Location => ({ kind: 'folder', path });
const fcc = p.devices.find((d) => d.id === 'FCC-A')!;

describe('the place kept for a project', () => {
  it('goes by permanent IDs, and opens with the names of today', () => {
    expect(placeIn(p, { screen: 'devices', param: fcc.uid })).toEqual({ screen: 'devices', param: 'FCC-A' });
    expect(placeIn(p, { screen: 'software', param: `${fcc.uid}~ICD-SIG-0611` })).toEqual({ screen: 'software', param: 'FCC-A~ICD-SIG-0611' });
    expect(placeIn(p, { screen: 'devices', param: `${fcc.uid} ${fcc.ports[0].name}` })).toEqual({ screen: 'devices', param: `FCC-A ${fcc.ports[0].name}` });
    expect(placeIn(p, { screen: 'signals', target: { signal: 'ICD-SIG-0611' } })).toEqual({ screen: 'signals', target: { signal: 'ICD-SIG-0611' } });
  });
  it('leads to the screen when the record is gone, and to the page when only what was selected on it is', () => {
    expect(placeIn(p, { screen: 'signals', param: 'ICD-SIG-9999' })).toEqual({ screen: 'signals' });
    expect(placeIn(p, { screen: 'messages', param: 'ICD-MSG-0142', target: { signal: 'ICD-SIG-9999' } })).toEqual({ screen: 'messages', param: 'ICD-MSG-0142' });
  });
  it('is none for an empty project, and for what cannot be read', () => {
    expect(placeIn(emptyProject(), { screen: 'signals' })).toBeUndefined();
    expect(placeIn(undefined, { screen: 'signals' })).toBeUndefined();
    for (const bad of [undefined, 'signals', { screen: 'nowhere' }, { screen: 'signals', param: 3 }]) expect(placeIn(p, bad)).toBeUndefined();
    expect(placeIn(p, { screen: 'signals', target: { signal: 3 } })).toEqual({ screen: 'signals' });
  });
  it('is one for each project, written a moment later and known at once', () => {
    vi.useFakeTimers();
    const held = new Map<string, unknown>();
    let writes = 0;
    const places = new LastPlaces({ get: (k) => held.get(k), update: (k, v) => { writes += 1; held.set(k, v); } }, 500);
    for (let i = 0; i < 9; i++) { places.set(at('/a'), { screen: 'signals', param: `${i}` }); vi.advanceTimersByTime(60); }
    // Not put off by going on: 500 ms after the first.
    expect(writes).toBe(1);
    places.set(at('/b'), { screen: 'buses' });
    expect([places.get(at('/a')), places.get(at('/b')), places.get(undefined)]).toEqual([{ screen: 'signals', param: '8' }, { screen: 'buses' }, undefined]);
    vi.advanceTimersByTime(500);
    expect(new LastPlaces({ get: (k) => held.get(k), update: () => {} }).get(at('/b'))).toEqual({ screen: 'buses' });
    vi.useRealTimers();
  });
});

describe('the host', () => {
  const kept = new Map<string, PageAddress>();
  const places = { get: (l: Location | undefined) => kept.get(JSON.stringify(l)), set: (l: Location | undefined, x: PageAddress) => void kept.set(JSON.stringify(l), x) };
  const opened = async (project: Project | undefined, found: Unsaved[] = []) => {
    const s = memoryStorage();
    if (project) s.put(project);
    const posts: ToWebview[] = [];
    const edits = { hold: () => {}, any: async () => found.length > 0, find: async (): Promise<Found[]> => found.map((u) => ({ file: 'f', time: new Date(), edits: u })), adopt: async () => true, drop: async () => {} };
    const h = new SessionHost(() => checked(s.open()), { post: (m) => posts.push(m), ask: async (_m, _d, ...c) => c[0], error: () => {}, show: () => {}, reopen: () => {} }, { known: 'me', need: async () => 'me' }, undefined, edits, places);
    await h.start(at('/x'));
    return { h, posts, load: posts.find((m) => m.type === 'project')! };
  };
  beforeEach(() => kept.clear());
  it('gives the place with the project it is of', async () => {
    places.set(at('/x'), { screen: 'signals', param: 'ICD-SIG-0611' });
    expect((await opened(p)).load).toMatchObject({ reason: 'load', place: { screen: 'signals', param: 'ICD-SIG-0611' } });
    expect((await opened(undefined)).load).not.toHaveProperty('place');
  });
  it('finds a record that only the edits to be put back hold', async () => {
    const mine = { ...p, signals: [...p.signals, { ...p.signals[0], id: 'ICD-SIG-7777', name: '[New]' }] };
    places.set(at('/x'), { screen: 'signals', param: 'ICD-SIG-7777' });
    expect((await opened(p)).load).toMatchObject({ place: { screen: 'signals' } });
    const { posts, load } = await opened(p, [{ at: at('/x'), base: 'old', stored: p, project: mine }]);
    expect(posts.map((m) => m.type)).toEqual(['project', 'restore', 'project']);
    expect(load).toMatchObject({ place: { screen: 'signals', param: 'ICD-SIG-7777' } });
  });
  it('keeps what the page tells of the project on screen, and nothing of one before', async () => {
    const { h, load } = await opened(p);
    const { session } = load as { session: number };
    await h.receive({ type: 'place', session, page: { screen: 'buses' } });
    await h.receive({ type: 'place', session: session - 1, page: { screen: 'signals' } });
    expect(places.get(at('/x'))).toEqual({ screen: 'buses' });
  });
});

describe('the page', () => {
  let posted: ToHost[];
  const post = (m: ToWebview) => act(() => void window.dispatchEvent(new MessageEvent('message', { data: m })));
  const load = (more: object = {}) => post({ type: 'project', reason: 'load', session: 1, revision: 'r1', project: p, folder: '/a', user: 'Ann', ...more } as ToWebview);
  const told = () => posted.flatMap((m) => (m.type === 'place' ? [m.page] : []));
  const title = () => screen.getByRole('heading', { level: 1 }).textContent;
  let router: typeof import('../src/webview/lib/router');
  let store: typeof import('../src/webview/model/store');
  let now: { update: (change: (x: Project) => Project) => boolean };
  async function mount() {
    posted = [];
    vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => void posted.push(m) }));
    vi.resetModules();
    window.location.hash = '';
    router = await import('../src/webview/lib/router');
    store = await import('../src/webview/model/store');
    const { Shell } = await import('../src/webview/App');
    const Spy = () => { now = store.useProject(); return null; };
    render(<store.ProjectProvider><Spy /><Shell /></store.ProjectProvider>);
  }
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('opens where the project was left, with no step to go back over', async () => {
    await mount();
    load({ place: { screen: 'signals', param: 'ICD-SIG-0611' } });
    expect(title()).toBe('[Calibrated Airspeed]');
    expect(screen.getByRole('button', { name: 'Go back' }).getAttribute('aria-disabled')).toBe('true');
    expect(told()).toEqual([{ screen: 'signals', param: 'ICD-SIG-0611' }]);
  });
  it('opens on Philosophy without one, and a link from the side bar wins', async () => {
    await mount();
    load();
    expect(told()).toEqual([{ screen: 'philosophy' }]);
    cleanup();
    await mount();
    load({ place: { screen: 'signals', param: 'ICD-SIG-0611' } });
    post({ type: 'navigate', screen: 'devices', param: 'FCC-A' });
    expect(told().pop()).toEqual({ screen: 'devices', param: fcc.uid });
  });
  it('says nothing of a place before there is a project, or it would replace the one that was left', async () => {
    await mount();
    expect(told()).toEqual([]);
  });
  it('goes to the place of another project, and stays when the same one is read again', async () => {
    await mount();
    load();
    act(() => router.navigate('buses'));
    load({ session: 2, place: { screen: 'signals' } });
    expect(router.currentRoute().screen).toBe('buses');
    load({ session: 3, folder: '/b', place: { screen: 'signals' } });
    expect(router.currentRoute().screen).toBe('signals');
    load({ session: 4, folder: '/c' });
    expect(router.currentRoute().screen).toBe('signals');
  });
  it('goes to the first page for a project with nothing in it, where it says how to start (#297)', async () => {
    await mount();
    load();
    act(() => router.navigate('buses'));
    load({ session: 2, folder: '/empty', project: undefined });
    expect(router.currentRoute().screen).toBe('philosophy');
    expect(screen.getByRole('button', { name: 'Start with a signal' })).toBeTruthy();
  });
  it('does not take an applied draft into another project, also from the page that says it was applied (#297)', async () => {
    await mount();
    load({ project: hardware({ without: ['ADC-1', 'FCC-A', 'FCC-B'] }) });
    const { busGuide } = await import('../src/webview/lib/addBusSession');
    act(() => router.navigate('buses'));
    const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
    press('Add bus');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'CAN-H' } });
    press('Continue');
    for (const lru of ['ADC-1', 'FCC-A']) fireEvent.click(within(screen.getByRole('group', { name: lru })).getByRole('checkbox', { name: /^CAN2/ }));
    press('Continue');
    press('Continue to review');
    const box = screen.queryByRole('checkbox', { name: /^Apply with th/ });
    if (box) fireEvent.click(box);
    press('Apply to working copy');
    expect(title()).toBe('CAN-H is in the working copy');
    load({ session: 2, folder: '/b' });
    act(() => router.navigate('signals'));
    expect(busGuide.current()?.applied).toBeUndefined();
    expect(screen.queryByRole('region', { name: 'Bus draft' })).toBeNull();
  });
  it('does not keep a guided workflow, which needs its draft', async () => {
    await mount();
    load({ place: { screen: 'signals' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add signal' }));
    expect(router.currentRoute().param).toBeTruthy();
    expect(told()).toEqual([{ screen: 'signals' }]);
  });
  it.each([['buses', 'button', 'ETH-AV1'], ['software', 'radio', 'DCU'], ['connectors', 'radio', 'DCU'], ['code', 'radio', 'ETH-AV1']] as const)('tells which record was picked on %s', async (where, _role, name) => {
    await mount();
    load({ place: { screen: where } });
    const main = document.querySelector('.work-main')!;
    const pick = [...main.querySelectorAll<HTMLElement>('button, input[type=radio]')].find((b) => (b.textContent || b.closest('label')?.textContent || '').startsWith(name))!;
    fireEvent.click(pick);
    const id = p.devices.find((d) => d.id === name)?.uid ?? p.buses.find((b) => b.name === name)!.id;
    expect(told().pop()).toEqual({ screen: where, param: id });
    expect(screen.getByRole('button', { name: 'Go back' }).getAttribute('aria-disabled')).toBe('true');
  });

  const link = () => screen.queryByRole('link', { name: /not committed$/ });
  it('says on every screen how much is not committed, and nothing when all is', async () => {
    await mount();
    load();
    for (const s of ['philosophy', 'messages', 'health'] as const) { act(() => router.navigate(s)); expect(link()!.textContent).toBe('8 changed items not committed'); }
    fireEvent.click(link()!);
    expect(title()).toBe('Review 8 changed items, with 18 changes');
    act(() => void now.update((x) => ({ ...x, committed: { ...x } as unknown as Project['committed'] })));
    expect(link()).toBeNull();
  });
  it('counts a large project once typing has stopped, and shows the number before until then', async () => {
    await mount();
    vi.useFakeTimers();
    const big = largeProject(60);
    const committed = { ...big } as unknown as Project['committed'];
    const describedTo = (n: number) => (x: Project): Project => ({ ...x, signals: x.signals.map((s, i) => (i < n ? { ...s, description: 'changed' } : s)) });
    load({ project: describedTo(1)({ ...big, committed }) });
    act(() => router.navigate('philosophy'));
    expect(link()).toBeNull();
    act(() => void vi.advanceTimersByTime(400));
    expect(link()!.textContent).toBe('1 changed item not committed');
    act(() => void now.update(describedTo(2)));
    expect(link()!.textContent).toBe('1 changed item not committed');
    act(() => void vi.advanceTimersByTime(400));
    expect(link()!.textContent).toBe('2 changed items not committed');
  }, 20000);
});
