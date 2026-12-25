import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { Shell } from '../src/webview/App';
import { runChecks } from '../src/webview/lib/checks';
import { acceptWarning, sortFindings } from '../src/webview/lib/dispositions';
import { messagesOf, nextAfter, outcomeOf } from '../src/webview/lib/review';
import { href, navigate } from '../src/webview/lib/router';
import { addressOf, missingParts } from '../src/webview/lib/targets';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

const MSG = 'ICD-MSG-0142';
const LATE = 'latency:ICD-PHY-0301';
const FRAME = { screen: 'messages', param: MSG, target: { realization: 'ICD-PHY-0301', frame: 'ICD-PHY-0301-F1' } } as const;

describe('does a target still resolve', () => {
  it('every target of the sample does', () => {
    const p = sampleProject();
    for (const f of runChecks(p).findings) for (const t of f.targets) expect(missingParts(p, t), f.id).toEqual([]);
  });

  it('names the outermost part that has gone, once', () => {
    const p = sampleProject();
    const kinds = (q: Project, target = {}) => missingParts(q, { ...FRAME, target: { ...FRAME.target, ...target } }).map((m) => `${m.kind} ${m.id}`);
    expect(kinds(p, { field: 'nope' })).toEqual(['field nope']);
    expect(kinds(p, { signal: 'ICD-SIG-9999' })).toEqual(['signal ICD-SIG-9999']);
    expect(kinds({ ...p, realizations: p.realizations.map((r) => ({ ...r, frames: [] })) }, { field: 'x' })).toEqual(['frame ICD-PHY-0301-F1']);
    expect(kinds({ ...p, realizations: [] }, { field: 'x' })).toEqual(['realization ICD-PHY-0301']);
    expect(missingParts({ ...p, messages: [] }, { screen: 'routing', param: MSG })).toMatchObject([{ kind: 'item', main: true, deleted: true }]);
    expect(missingParts(p, { screen: 'changes', param: 'anything' })).toEqual([]);
  });

  it('tells a record that moved from one that was deleted', () => {
    const p = sampleProject();
    const at = (receiver: string) => missingParts(p, { screen: 'routing', param: 'ICD-MSG-0150', target: { receiver } });
    expect(at('EICAS')).toEqual([]);
    p.roles['ICD-MSG-0150'].EICAS = '';
    expect(at('EICAS')).toMatchObject([{ deleted: false, text: 'EICAS is no longer a receiver of FCC_ModeCmd.' }]);
    expect(at('GONE')).toMatchObject([{ deleted: true }]);
    expect(missingParts(p, { ...FRAME, target: { ...FRAME.target, signal: 'ICD-SIG-0660' } })).toMatchObject([{ kind: 'signal', deleted: false }]);
  });

  it('finds the page of a record from its ID', () => {
    const p = sampleProject();
    expect(addressOf(p, 'messages', 'ICD-PHY-0301-F1')).toEqual({ param: MSG, target: FRAME.target });
    expect(addressOf(p, 'devices', 'FCC-A CAN-A')).toEqual({ param: 'FCC-A' });
    expect(addressOf(p, 'devices', 'FCC')).toEqual({});
    expect(addressOf(p, 'buses', p.buses[0].id)).toEqual({ param: p.buses[0].name });
  });
});

describe('review helpers', () => {
  it('goes on with the next finding down, then up, then the first', () => {
    expect(nextAfter(['a', 'b', 'c', 'd'], 'b', ['a', 'd'])).toBe('d');
    expect(nextAfter(['a', 'b', 'c'], 'c', ['a', 'b'])).toBe('b');
    expect(nextAfter([], 'x', ['a'])).toBe('a');
    expect(nextAfter(['a'], 'a', [])).toBeUndefined();
  });

  it('tells resolved, removed, accepted and still open apart', () => {
    const p = sampleProject();
    const f = runChecks(p).findings.find((x) => x.id === LATE)!;
    const of = (q: Project, id = LATE, place: Parameters<typeof outcomeOf>[3] = f.targets[0]) => outcomeOf(q, sortFindings(runChecks(q), q.dispositions), id, place).kind;
    expect(of(p)).toBe('open');
    expect(of({ ...p, signals: p.signals.map((s) => ({ ...s, endToEndMs: undefined })) })).toBe('resolved');
    expect(of({ ...p, realizations: p.realizations.filter((r) => r.id !== 'ICD-PHY-0301') })).toBe('removed');
    const lone = runChecks(p).findings.find((x) => x.rule === 'lone-device')!;
    expect(of(acceptWarning(p, lone, 'ok', 'me', '2026-01-01'), lone.id, lone.targets[0])).toBe('accepted');
  });

  it('knows which messages a finding is about', () => {
    const p = sampleProject();
    const about = Object.fromEntries(runChecks(p).findings.map((f) => [f.id, messagesOf(p, f)]));
    expect(about[LATE]).toEqual([MSG]);
    expect(about['lone-device:RS422-M1']).toEqual([]);
  });
});

/* The screen, worked with the keyboard only. */

let edit: (change: (p: Project) => Project) => void;
const Grab = () => { edit = useProject().update; return null; };
const open = (p = sampleProject(), hash = '#/checks') => {
  window.location.hash = hash;
  return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
const change = (fn: (p: Project) => Project) => act(() => edit(fn));

const focused = () => document.activeElement as HTMLElement;
/** Elements Tab stops at, in order. */
const stops = () => [...document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary, [tabindex]')].filter((e) => e.tabIndex >= 0 && !(e as HTMLButtonElement).disabled);
/** Presses Tab until the wanted element has focus. Fails if Tab never reaches it. */
function tabTo(name: string | RegExp) {
  const all = stops();
  const from = focused();
  const start = all.findIndex((e) => e === from || !!(from.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING && from !== document.body));
  const order = from === document.body ? all : [...all.slice(Math.max(start, 0)), ...all.slice(0, Math.max(start, 0))];
  const label = (e: HTMLElement) => e.getAttribute('aria-label') ?? e.textContent ?? '';
  const hit = order.find((e) => (typeof name === 'string' ? label(e) === name : name.test(label(e))));
  if (!hit) throw new Error(`Tab does not reach ${name}`);
  act(() => hit.focus());
  expect(focused()).toBe(hit);
}
/** A key on whatever has focus. Enter activates a link or button, as a browser does. */
function press(key: string) {
  const el = focused();
  if (fireEvent.keyDown(el, { key }) && key === 'Enter' && (el.tagName === 'A' || el.tagName === 'BUTTON')) fireEvent.click(el);
}
const said = () => screen.getAllByRole('status').map((x) => x.textContent).join(' ');
const pressed = (name: string) => screen.getAllByRole('button', { name })[0].getAttribute('aria-pressed');
const details = () => within(screen.getByRole('region', { name: 'Finding details' }));
const list = () => document.querySelector<HTMLElement>('.review-list')!;
const bar = () => screen.getByRole('region', { name: 'Review' });
const noLimits = (p: Project): Project => ({ ...p, signals: p.signals.map(({ endToEndMs: _, ...s }) => s) });

describe('review queue', () => {
  beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true, writable: true });
  });

  it('selects nothing by itself, and shows values, LRUs and the places to go for the selected finding', () => {
    open();
    expect(details().getByText(/Select a finding/)).toBeTruthy();
    tabTo('AirData_Status on CAN-A');
    press('Enter');
    expect(focused().getAttribute('aria-pressed')).toBe('true');
    expect(details().getByText('1.3 ms over')).toBeTruthy();
    expect(details().getByText('40 ms')).toBeTruthy();
    expect(details().getByText('FCC-A')).toBeTruthy();
    // Several cases fail: each is listed, and nothing opens until one is chosen.
    expect(within(details().getByRole('list', { name: 'Places to look' })).getAllByRole('link')).toHaveLength(3);
    expect(screen.queryByRole('link', { name: /^Compare rates/, current: 'page' })).toBeNull();
    press('ArrowUp');
    expect(focused().textContent).toBe('FCC_ModeCmd');
    expect(details().getByRole('link', { name: 'Inspect route: FCC_ModeCmd at EICAS' })).toBeTruthy();
  });

  it('comes back to the same filter, row, scroll and focus when the finding is still open', () => {
    open();
    tabTo('Errors 3');
    press('Enter');
    tabTo('Choose from 3 places for AirData_Status on CAN-A');
    press('Enter');
    // Choosing puts the focus on the list of places, without leaving.
    expect(focused().textContent).toBe('Compare rates: [Calibrated Airspeed] to FCC-A');
    tabTo('Compare rates: [Baro Altitude] to FCC-A');
    list().scrollTop = 40;
    Object.defineProperty(window, 'scrollY', { value: 120, configurable: true, writable: true });
    press('Enter');
    expect(screen.getAllByRole('link', { name: 'Timing', current: 'page' })[0]).toBeTruthy();
    expect(window.location.hash).toBe(href('timing', 'ICD-SIG-0612', { realization: 'ICD-PHY-0301', frame: 'ICD-PHY-0301-F1', signal: 'ICD-SIG-0612', receiver: 'FCC-A', finding: LATE }));
    expect(bar().textContent).toMatch(/Opened from Checks: AirData_Status on CAN-A \(Error, still open\)/);

    tabTo('Back to Checks');
    press('Enter');
    expect(pressed('Errors 3')).toBe('true');
    expect(pressed('AirData_Status on CAN-A')).toBe('true');
    expect(focused().textContent).toBe('Compare rates: [Baro Altitude] to FCC-A');
    expect(list().scrollTop).toBe(40);
    expect(vi.mocked(window.scrollTo)).toHaveBeenLastCalledWith(0, 120);
    // Looked at is not accepted and not resolved.
    expect(said()).toMatch(/Looked at, still open: AirData_Status on CAN-A/);
    expect(screen.getByLabelText('Whole project').textContent).toBe('Open errors3Open warnings16Accepted warnings0');
    expect(screen.getByText(/No unsaved changes/)).toBeTruthy();
  });

  it('announces a resolved finding and focuses the next open one', () => {
    open();
    tabTo('Errors 3');
    press('Enter');
    tabTo('Inspect route: FCC_ModeCmd at EICAS');
    press('Enter');
    change((p) => ({ ...p, roles: { ...p.roles, 'ICD-MSG-0150': { ...p.roles['ICD-MSG-0150'], EICAS: '' } } }));
    expect(bar().textContent).toMatch(/Resolved:.*FCC_ModeCmd/);
    // The routing screen stays: its message is still there.
    expect(screen.getByRole('link', { name: 'Routing', current: 'page' })).toBeTruthy();
    expect(screen.queryByText('This record cannot be opened')).toBeNull();
    tabTo('Back to Checks');
    press('Enter');
    expect(said()).toMatch(/Resolved: the checks no longer find a problem with FCC_ModeCmd.*Next open finding: AirData_Status on CAN-A/);
    expect(pressed('Errors 2')).toBe('true');
    expect(focused().textContent).toBe('AirData_Status on CAN-A');
    expect(focused().getAttribute('aria-pressed')).toBe('true');
  });

  it('says when only the case that was opened is fixed', () => {
    open();
    fireEvent.click(screen.getAllByRole('button', { name: 'AirData_Status on A429-TX3' })[0]);
    fireEvent.click(screen.getByRole('link', { name: 'Compare rates: [Baro Altitude] to EICAS in label 203' }));
    change((p) => ({ ...p, signals: p.signals.map((s) => (s.id === 'ICD-SIG-0612' ? { ...s, endToEndMs: 500 } : s)) }));
    fireEvent.click(within(bar()).getByRole('button', { name: 'Back to Checks' }));
    expect(said()).toMatch(/still open: AirData_Status on A429-TX3\. \[Baro Altitude\] to EICAS in label 203 is no longer part of it/);
    expect(focused().textContent).toBe('AirData_Status on A429-TX3');
  });

  it('shows an empty state once nothing is left, with a way to widen', () => {
    const p = sampleProject();
    delete p.roles['ICD-MSG-0150'].EICAS;
    open(p, `#/checks/${MSG}`);
    expect(pressed('Only AirData_Status')).toBe('true');
    tabTo('Errors 2');
    press('Enter');
    tabTo('Choose from 3 places for AirData_Status on CAN-A');
    press('Enter');
    press('Enter');
    change(noLimits);
    tabTo('Back to Checks');
    press('Enter');
    expect(focused().textContent).toBe('No open errors for AirData_Status.');
    expect(said()).toMatch(/Resolved.*Nothing else is open in this list/);
    tabTo(/^Show all levels/);
    press('Enter');
    // That EICAS receives it although a word lacks bits is the first of what is left (#307).
    expect(focused().textContent).toBe('AirData_Status');
    tabTo('Whole project');
    press('Enter');
    expect(screen.getByRole('button', { name: 'RS422-M1' })).toBeTruthy();
  });

  it('says so when a project has no findings at all', () => {
    const p = sampleProject();
    open({ ...p, signals: [], messages: [], devices: [], buses: [], realizations: [], roles: {}, mappings: [], connectors: [], discreteLinks: [] });
    expect(screen.getByText('No open findings in the whole project.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Show/ })).toBeNull();
    expect(screen.getByLabelText('Whole project').textContent).toBe('Open errors0Open warnings0Accepted warnings0');
  });

  it('narrows to one message and says what is outside, and never narrows to one that does not exist', () => {
    open();
    expect((screen.getByRole('button', { name: 'Only one message' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Crew_Alerts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Only Crew_Alerts' }));
    expect(screen.getByRole('button', { name: 'All 1' })).toBeTruthy();
    expect(screen.getByText('Only Crew_Alerts. 19 more elsewhere in the project.')).toBeTruthy();
    expect(screen.getByLabelText('Whole project').textContent).toContain('Open errors3');
    act(() => navigate('checks', 'ICD-MSG-9999'));
    expect(said()).toMatch(/ICD-MSG-9999 is not in the project/);
    expect(screen.getByRole('button', { name: 'All 20' })).toBeTruthy();
  });

  it('opens no other record when the target was deleted, and offers Recheck', () => {
    open();
    fireEvent.click(screen.getByRole('link', { name: 'Open in Connections: RS422-M1' }));
    expect(screen.getByRole('link', { name: 'Connections', current: 'page' })).toBeTruthy();
    change((p) => ({ ...p, buses: p.buses.filter((b) => b.name !== 'RS422-M1') }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('This record cannot be opened');
    expect(within(screen.getByRole('main')).getByText('Bus RS422-M1 is not in the project any more.')).toBeTruthy();
    // Taking the deletion back brings the screen back.
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.queryByText('This record cannot be opened')).toBeNull();
    change((p) => ({ ...p, buses: p.buses.filter((b) => b.name !== 'RS422-M1') }));
    tabTo('Recheck');
    press('Enter');
    expect(said()).toMatch(/RS422-M1 is no longer reported, because its record was removed/);
    tabTo('Recheck');
    press('Enter');
    expect(said()).toMatch(/Checked again: \d+ open errors? and \d+ open warnings?/);
    expect(screen.queryByRole('button', { name: 'Recheck' })).toBeNull();
  });

  it('does not open a link whose frame is not there, even on a screen that exists', () => {
    open(sampleProject(), href('messages', MSG, { realization: 'ICD-PHY-0301', frame: 'GONE', finding: LATE }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('This record cannot be opened');
    fireEvent.click(screen.getByRole('button', { name: 'Back to Checks' }));
    // Followed from a pasted address: the finding is still found and selected.
    expect(pressed('AirData_Status on CAN-A')).toBe('true');
    expect(focused().textContent).toBe('AirData_Status on CAN-A');
  });

  it('accepts from the keyboard and moves on, wording it apart from resolved', () => {
    open();
    tabTo('Warnings 16');
    press('Enter');
    tabTo('Accept warning for RS422-M1');
    press('Enter');
    expect(focused().getAttribute('aria-label')).toBe('Reason for accepting RS422-M1');
    press('Escape');
    expect(focused().getAttribute('aria-label')).toBe('Accept warning for RS422-M1');
    press('Enter');
    fireEvent.change(focused(), { target: { value: 'Later' } });
    tabTo('Accepted by');
    fireEvent.change(focused(), { target: { value: 'me' } });
    tabTo('Accept');
    fireEvent.submit(focused().closest('form')!);
    expect(said()).toMatch(/Accepted with a reason: RS422-M1/);
    expect(screen.getByLabelText('Whole project').textContent).toBe('Open errors3Open warnings15Accepted warnings1');
    expect(focused().textContent).toBe('ADC-1, FCC-B, EICAS, DCU, SPT-L, PTA');
  });
});

describe('another data folder', () => {
  const post = (message: ToWebview) => act(() => { window.dispatchEvent(new MessageEvent('message', { data: message })); });
  beforeEach(() => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (_: ToHost) => {} }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('starts the review afresh and carries no decision or target over', async () => {
    vi.resetModules();
    const { Shell: S } = await import('../src/webview/App');
    const { ProjectProvider: P } = await import('../src/webview/model/store');
    const router = await import('../src/webview/lib/router');
    render(<P><S /></P>);
    const load = (project: Project, session: number, reason: 'load' | 'external' = 'load') => post({ type: 'project', reason, session, revision: `r${session}${reason}`, project, folder: `/data/${session}`, user: 'taylor' });
    const lone = runChecks(sampleProject()).findings.find((f) => f.rule === 'lone-device')!;
    load(acceptWarning(sampleProject(), lone, 'First folder only', 'taylor', '2026-01-01'), 1);
    act(() => router.navigate('checks'));
    fireEvent.click(screen.getByRole('button', { name: 'Errors 3' }));
    fireEvent.click(screen.getByRole('link', { name: 'Inspect route: FCC_ModeCmd at EICAS' }));
    expect(bar()).toBeTruthy();
    // A change from outside to the same folder keeps the place.
    load({ ...acceptWarning(sampleProject(), lone, 'First folder only', 'taylor', '2026-01-01'), nextRelease: '9' }, 1, 'external');
    expect(bar()).toBeTruthy();

    load(sampleProject(), 2);
    expect(screen.queryByRole('region', { name: 'Review' })).toBeNull();
    act(() => router.navigate('checks'));
    expect(pressed('All 20')).toBe('true');
    expect(details().getByText(/Select a finding/)).toBeTruthy();
    expect(screen.queryByText(/First folder only/)).toBeNull();
    // The signed-in name is filled in.
    fireEvent.click(screen.getByRole('button', { name: 'Accept warning for RS422-M1' }));
    expect((screen.getByLabelText('Accepted by') as HTMLInputElement).value).toBe('taylor');
  });
});
