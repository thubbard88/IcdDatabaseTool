import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { runChecks } from '../src/webview/lib/checks';
import { setValue } from '../src/webview/lib/instances/installations';
import type { Edited } from '../src/webview/lib/instances/types';
import { unsubscribe } from '../src/webview/lib/instances/subscriptions';
import { editRecords } from '../src/webview/lib/editRecords';
import { navigate, parseHash } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { useInstances } from '../src/webview/model/instances';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { A429_BUSES, ADAHRS_NAMES, FCC_NAMES, installed, twoPaths, NEEDED_HZ } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/** Step 3 of issue 307 (task issue 319): needs, what is available, and the hard block. */

let store: ReturnType<typeof useProject>;
let view: ReturnType<typeof useInstances>;
const Grab = () => { store = useProject(); view = useInstances(); return null; };
const opened = (p: Project) => named(fromFiles(toFiles(p)));
function open(p: Project, name = 'FCC-A') {
  const uid = p.devices.find((d) => d.id === name)!.uid!;
  window.location.hash = `#/devices/${uid}`;
  render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
}
const needs = () => screen.getByRole('table', { name: 'Needs' });
const messages = (name = 'FCC-A') => screen.getByRole('table', { name: `Messages for ${name}` });
const press = (name: string | RegExp) => act(() => { fireEvent.click(screen.getByRole('button', { name })); });
const tick = (name: string | RegExp) => act(() => { fireEvent.click(screen.getByRole('checkbox', { name })); });
const box = (name: string | RegExp) => screen.getByRole<HTMLInputElement>('checkbox', { name });
const search = (text: string) => act(() => { fireEvent.change(screen.getByRole('searchbox', { name: 'Search messages' }), { target: { value: text } }); });
const uidOf = (name: string) => view.design.devices.find((x) => x.name === name)!.id;
const subs = () => view.design.subscriptions;
/** Every FCC without a source, and nothing else changed. */
function unread(p: Project): Project {
  return opened(p.records!.subscriptions.reduce((q, s) => editRecords(q, (d) => unsubscribe(d, s.id)).project, p));
}

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.location.hash = ''; });

describe('Receives', () => {
  it('keeps the sources of twelve subscriptions made on the screen, and leaves the open input open', () => {
    open(unread(opened(installed())));
    expect(subs()).toHaveLength(0);
    for (const fcc of FCC_NAMES) {
      act(() => navigate('devices', uidOf(fcc)));
      ADAHRS_NAMES.forEach((_, k) => {
        press(`Show messages for Air data ${'LCR'[k]}`);
        tick(new RegExp(`^Subscribe to AirData from ADAHRS-${'LCR'[k]} on ${A429_BUSES[k]}$`));
        press(`Show messages for Air data ${'LCR'[k]}`);
      });
    }
    expect(subs()).toHaveLength(12);
    for (const fcc of FCC_NAMES) {
      const own = view.design.interfaces.flatMap((i) => i.revisions).find((r) => r.name === 'FCC-700 interface')!;
      own.inputs.forEach((input, k) => {
        const s = subs().find((x) => x.device === uidOf(fcc) && x.input === input.id)!;
        expect(view.design.messages.find((m) => m.id === s.messageId)!.publisher).toBe(uidOf(ADAHRS_NAMES[k]));
      });
    }
    // The ADAHRS needs stay open, here and in Routing, with no subscription for them.
    act(() => navigate('devices', uidOf('ADAHRS-L')));
    expect(within(needs()).getAllByText('No source yet')).toHaveLength(2);
    expect(within(needs()).getAllByText('Unresolved')).toHaveLength(2);
    act(() => navigate('routing'));
    const list = screen.getByRole('list', { name: 'Needs with no source yet' });
    expect(list.textContent).toContain('ADAHRS-L: Baro correction, required');
    expect(list.textContent).toContain('ADAHRS-R: Weight on wheels, required');
    expect(subs().filter((x) => ADAHRS_NAMES.some((n) => x.device === uidOf(n)))).toHaveLength(0);
  });

  it('leads on from a subscription to the software variables of the LRU (#381)', () => {
    open(unread(opened(installed())));
    const link = () => screen.queryByRole('link', { name: 'Software variables of FCC-A' });
    press('Show messages for Air data L');
    expect(link()).toBeNull();
    tick(`Subscribe to AirData from ADAHRS-L on ${A429_BUSES[0]}`);
    expect(parseHash(link()!.getAttribute('href')!)).toMatchObject({ screen: 'software', param: 'FCC-A' });
    // Once it is undone there is nothing to lead on from.
    act(() => store.undo());
    expect(link()).toBeNull();
  });

  it('says which need a subscribed message is read for, and marks one of another need in the list of a need', () => {
    open(opened(installed()));
    const row = (k: number) => within(messages()).getAllByRole('row').find((r) => r.textContent!.includes(`from ${ADAHRS_NAMES[k]}`) && within(r).queryByRole('checkbox'))!.textContent;
    expect(row(1)).toContain('Subscribed for Air data C');
    press('Show messages for Air data L');
    expect(row(0)).toContain('Subscribed for Air data L');
    expect(row(1)).toContain('Subscribed for another need, Air data C');
    expect(screen.getByRole('region', { name: 'Receives' }).textContent).toContain('it covers every path that the message arrives by');
  });

  it('shows a need with its arrival port, and links to the description to add one', () => {
    open(opened(installed()), 'ADAHRS-L');
    expect(needs().textContent).toContain('Arrives at CAN1');
    expect(screen.getByRole('link', { name: 'Add a need' }).getAttribute('href')).toMatch(/interface=.*tab=needs/);
    expect(screen.getByText('Step 3 of 4')).toBeTruthy();
    expect(screen.getByText('0 of 2').parentElement!.textContent).toContain('required needs have a source');
  });

  it('lists a row for each path, and a working path does not hide a broken one, in a row or in a count', () => {
    const p = opened(twoPaths());
    // FCC-A loses CAN-A: AirData of ADAHRS-L still arrives over A429-TX3.
    const cut = opened({ ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: d.ports.map((x) => (x.bus === 'CAN-A' ? { ...x, bus: '' } : x)) } : d)) });
    open(cut);
    const rows = () => within(messages()).getAllByRole('row').filter((r) => r.textContent!.includes('AirData from ADAHRS-L'));
    expect(rows().length).toBeGreaterThanOrEqual(2);
    const broken = rows().find((r) => r.textContent!.includes('CAN-A'))!;
    // Nothing says that FCC-A was to get it over CAN-A, so this is no fault (issue 370).
    expect(broken.textContent).toContain('Not used here: FCC-A is not on CAN-A');
    expect(broken.textContent).not.toContain('Unavailable');
    expect(screen.getByRole('button', { name: 'Unavailable · 0' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Subscribed · 4' })).toBeTruthy();
    expect(needs().textContent).toContain('Not used here: FCC-A is not on CAN-A');
    expect(needs().textContent).toContain('Delivered on A429-TX3');
  });

  it('does not let an unavailable row be chosen, and says why before anyone tries', () => {
    const p = opened(installed());
    const spoilt = unread(p);
    open(opened({ ...spoilt, signals: spoilt.signals.map((s) => (s.name === '[Mach]' ? { ...s, resolution: '0' } : s)) }));
    // Not listed before a need or a search, and counted.
    expect(screen.queryByRole('checkbox', { name: /from ADAHRS-L/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Unavailable · 3' })).toBeTruthy();
    expect(document.body.textContent).toContain('3 unavailable paths are not listed');
    press('Show messages for Air data L');
    const x = box('Subscribe to AirData from ADAHRS-L on A429-TX3');
    expect(x.disabled).toBe(true);
    x.click();
    expect(subs()).toHaveLength(0);
    expect(within(messages()).getByRole('link', { name: /\[Mach\] has no resolution: mend AirData from ADAHRS-L/ }).getAttribute('href')).toMatch(/^#\/signals\//);
  });

  it('subscribes where the supplier rate is below the need, keeps the finding, and clears it for that LRU alone', () => {
    const p = unread(opened(installed()));
    const rates = (q: Project, name: string, hz: number) => editRecords(q, (d) => {
      const id = d.devices.find((x) => x.name === name)!.id;
      const frames = d.realizations.filter((r) => d.messages.find((m) => m.id === r.messageId)!.publisher === id).flatMap((r) => r.frames);
      return frames.reduce((e, f) => setValue(e.design, f.id, 'rate', hz === 50 ? undefined : { rateHz: hz }), { design: d, problems: [], notes: [] } as Edited);
    }).project;
    const low = opened(rates(p, 'ADAHRS-L', 25));
    expect(NEEDED_HZ).toBe(40);
    open(low);
    press('Show messages for Air data L');
    tick('Subscribe to AirData from ADAHRS-L on A429-TX3');
    expect(subs()).toHaveLength(1);
    expect(messages().textContent).toContain('sent at 25 Hz');
    const late = () => runChecks(store.project).findings.filter((f) => /25 Hz/.test(JSON.stringify(f)));
    expect(late().length).toBeGreaterThan(0);
    const right = () => store.project.realizations.filter((r) => r.bus === 'A429-TX5').flatMap((r) => r.frames.map((f) => f.rateHz));
    const before = right();
    act(() => { store.update((q) => rates(q, 'ADAHRS-L', 50)); });
    expect(late()).toHaveLength(0);
    expect(right()).toEqual(before);
    // Without a packing that is needed, a new subscription is blocked, and the old one stays.
    act(() => { store.update((q) => editRecords(q, (d) => {
      const next = structuredClone(d);
      for (const r of next.definitions.flatMap((x) => x.revisions)) for (const e of r.encodings) if (e.name === 'ARINC 429') for (const f of e.frames) delete f.layout;
      return { design: next, problems: [], notes: [] };
    }).project); });
    expect(subs()).toHaveLength(1);
    expect(box('Subscribe to AirData from ADAHRS-L on A429-TX3').checked).toBe(true);
    act(() => navigate('devices', uidOf('FCC-B')));
    press('Show messages for Air data L');
    expect(box('Subscribe to AirData from ADAHRS-L on A429-TX3').disabled).toBe(true);
  });

  it('returns from a repair of the encoding to the same need, search, filter, unfolded row and scroll, and chooses nothing', () => {
    const packed = unread(opened(installed()));
    /** The word of the airspeed with or without its layout, in the description of the sender. */
    const word = (p: Project, keep: boolean) => editRecords(p, (d) => {
      const next = structuredClone(d);
      const from = packed.records!.definitions.flatMap((x) => x.revisions).flatMap((r) => r.encodings);
      for (const e of next.definitions.flatMap((x) => x.revisions).flatMap((r) => r.encodings)) {
        for (const f of e.frames) if (f.label === '206') { if (keep) f.layout = from.find((y) => y.id === e.id)!.frames.find((y) => y.id === f.id)!.layout; else delete f.layout; }
      }
      return { design: next, problems: [], notes: [] };
    }).project;
    open(word(packed, false));
    press('Show messages for Air data L');
    search('airspeed');
    press(/^Unavailable ·/);
    press('Signals of AirData from ADAHRS-L on A429-TX3');
    Object.defineProperty(window, 'scrollY', { value: 120, configurable: true, writable: true });
    const link = within(messages()).getByRole('link', { name: /has no bits: mend AirData from ADAHRS-L/ });
    act(() => link.focus());
    fireEvent.click(link);
    expect(parseHash(window.location.hash).screen).toBe('messages');
    act(() => { store.update((q) => word(q, true)); });
    press('Back to FCC-A › Receives');
    expect((screen.getByRole('searchbox', { name: 'Search messages' }) as HTMLInputElement).value).toBe('airspeed');
    expect(screen.getByRole('button', { name: /^Unavailable ·/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Show messages for Air data L' }).getAttribute('aria-pressed')).toBe('true');
    expect(vi.mocked(window.scrollTo)).toHaveBeenLastCalledWith(0, 120);
    expect(screen.getByText(/is now Available, and the list shows Unavailable for "airspeed"/)).toBeTruthy();
    expect(subs()).toHaveLength(0);
    press('Show repaired path');
    expect(box('Subscribe to AirData from ADAHRS-L on A429-TX3')).toMatchObject({ checked: false, disabled: false });
    expect(screen.getByRole('button', { name: 'Signals of AirData from ADAHRS-L on A429-TX3' }).getAttribute('aria-expanded')).toBe('true');
    expect(subs()).toHaveLength(0);
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true, writable: true });
  });

  it('puts the focus back on the link that was followed', async () => {
    const spoilt = unread(opened(installed()));
    open(opened({ ...spoilt, signals: spoilt.signals.map((s) => (s.name === '[Mach]' ? { ...s, resolution: '0' } : s)) }));
    press('Show messages for Air data L');
    const link = within(messages()).getByRole('link', { name: /has no resolution: mend AirData from ADAHRS-L/ });
    const label = link.getAttribute('aria-label');
    act(() => link.focus());
    fireEvent.click(link);
    press('Back to FCC-A › Receives');
    expect(document.activeElement!.getAttribute('aria-label')).toBe(label);
  });

  it('shows the software variables of each subscribed message, once', () => {
    open(opened(installed()));
    const table = screen.getByRole('table', { name: 'Software variables of FCC-A' });
    expect(within(table).getAllByRole('columnheader', { name: /^Receives / })).toHaveLength(3);
  });

  it('lists what an LRU without a description receives, and takes a subscription off it', () => {
    const p = sampleProject();
    const name = p.devices.find((d) => Object.values(p.roles).some((r) => r[d.id] === 'S'))!.id;
    open(p, name);
    const before = Object.values(store.project.roles).filter((r) => r[name] === 'S').length;
    const [first] = within(messages(name)).getAllByRole<HTMLInputElement>('checkbox').filter((x) => x.checked);
    act(() => { fireEvent.click(first); });
    const confirm = screen.queryByRole('button', { name: 'Remove the role' });
    if (confirm) act(() => { fireEvent.click(confirm); });
    expect(Object.values(store.project.roles).filter((r) => r[name] === 'S').length).toBe(before - 1);
  });
});
