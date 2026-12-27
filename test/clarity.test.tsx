import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { AllConnections } from '../src/webview/components/connections/AllConnections';
import { PortTable, rowOf } from '../src/webview/components/interfaces/PortTable';
import { ratesProblem, parseRates } from '../src/webview/lib/interfaces';
import { lruCounts } from '../src/webview/lib/lruCounts';
import { settingProblem } from '../src/webview/lib/protocols';
import { typeBusSetting, typedProblem } from '../src/webview/lib/typedSetting';
import { signalNames } from '../src/webview/lib/signalNames';
import { ProjectProvider } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { named } from '../src/storage/names';
import { installed } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/** Round 3 of issue 370: small things that hinder reading. */

const scrolled: Element[] = [];
beforeEach(() => {
  scrolled.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.location.hash = ''; delete (Element.prototype as Partial<Element>).scrollIntoView; });

const open = (p: Project, hash: string) => { window.location.hash = hash; render(<ProjectProvider initial={p}><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => act(() => { fireEvent.click(screen.getByRole('button', { name })); });
const aircraft = () => named(fromFiles(toFiles(installed())));

describe('what an LRU exchanges, under its name', () => {
  it('counts what arrives only, and the buses of what is sent', () => {
    const p = sampleProject();
    const of = (id: string) => lruCounts(p, p.devices.find((d) => d.id === id)!);
    expect(of('FCC-A')).toEqual({ sends: 'Sends 2 messages on 2 buses', receives: 'receives 4 messages from 2 LRUs', missed: 0 });
    // It subscribes to two, and FCC_ModeCmd is on no bus that reaches it.
    expect(of('EICAS')).toEqual({ sends: 'Sends 1 message on 1 bus', receives: 'receives 1 message from 1 LRU', missed: 1 });
    expect(of('SPT-L')).toEqual({ sends: 'Sends 1 message on 1 bus', receives: 'receives no message', missed: 0 });
  });

  it('jumps to Sends, to Receives and to the connections', () => {
    const p = aircraft();
    const fcc = p.devices.find((d) => d.id === 'FCC-A')!;
    open(p, `#/devices/${fcc.uid}`);
    const c = lruCounts(p, fcc);
    press(c.sends);
    press(c.receives);
    press('See its connections');
    expect(scrolled.map((x) => x.id)).toEqual(['lru-sends', 'lru-receives', 'lru-connections']);
    expect(document.activeElement?.id).toBe('lru-connections');
  });
});

describe('a rate typed with no unit', () => {
  it('is asked back for a port, and never read as bit/s', () => {
    for (const text of ['250', '250 kbit/s, 500', 'High, 100']) expect(parseRates(text)).toBeUndefined();
    expect(ratesProblem('250')).toBe('250 has no unit. Type 250 kbit/s, or 250 bit/s.');
    expect(parseRates('125, 250 kbit/s')).toEqual([125_000, 250_000]);
    expect(parseRates('115200')).toEqual([115_200]);
    expect(parseRates('250 bit/s')).toEqual([250]);
  });

  it('is asked back for a bus, whose speed is then unknown', () => {
    const p = sampleProject();
    const of = (q: Project, name: string) => q.buses.find((b) => b.name === name)!;
    expect(typedProblem(of(p, 'CAN-A'), 'Bit rate', '250')).toBe('250 has no unit. Type 250 kbit/s, or 250 bit/s.');
    expect(of(typeBusSetting(p, 'CAN-A', 'Bit rate', '250'), 'CAN-A').bitRate).toBeUndefined();
    expect(of(typeBusSetting(p, 'CAN-A', 'Bit rate', '250 kbit/s'), 'CAN-A').bitRate).toBe(250_000);
    expect(of(typeBusSetting(p, 'RS422-M1', 'Baud rate', '300'), 'RS422-M1').bitRate).toBe(300);
    // What a file holds is read as it was.
    expect(settingProblem(of(p, 'CAN-A'), 'Bit rate', '8')).toBeUndefined();
  });
});

describe('Connections', () => {
  const rows = () => within(screen.getByRole('group', { name: 'Buses' })).getAllByRole('row').slice(1).map((r) => r.querySelector('th')!.textContent!);
  it('finds a bus by a port on it, and by its kind', () => {
    const p = sampleProject();
    render(<ProjectProvider initial={p}><AllConnections onPick={() => {}} adding={false} onAdd={() => {}} /></ProjectProvider>);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search buses' }), { target: { value: 'ser1' } });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain('RS422-M1');
    expect(screen.getByRole('status').textContent).toBe(`1 of ${p.buses.length} buses`);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search buses' }), { target: { value: '' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Kind of bus' }), { target: { value: 'Ethernet' } });
    expect(rows().every((x) => x.includes('Ethernet'))).toBe(true);
    expect(rows()).toHaveLength(p.buses.filter((b) => b.protocol === 'Ethernet').length);
  });
  it('keeps the bus that is open in the list, whatever is searched for', () => {
    const p = sampleProject();
    render(<ProjectProvider initial={p}><AllConnections selected="CAN-A" detail={<p>Its settings</p>} onPick={() => {}} adding={false} onAdd={() => {}} /></ProjectProvider>);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search buses' }), { target: { value: 'ser1' } });
    expect(screen.getByRole('button', { name: /^CAN-A/, pressed: true })).toBeTruthy();
    expect(screen.getByText('Its settings')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(`1 of ${p.buses.length} buses`);
  });
});

describe('the pages of a signal and of a message', () => {
  it('folds a long Completeness card, below where the signal is implemented', () => {
    const p = sampleProject();
    const signal = p.signals.find((s) => s.name.includes('Airspeed') && !s.retiredBy)!;
    open(p, `#/signals/${signal.id}`);
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings.indexOf('Completeness')).toBeGreaterThan(headings.indexOf('Where it is implemented'));
    const card = screen.getByRole('heading', { name: 'Completeness' }).closest('section')!;
    const gaps = card.querySelectorAll('.sig-stage li').length;
    expect(!!card.querySelector('details')).toBe(gaps > 6);
    if (gaps > 6) expect(card.querySelector('summary')!.textContent).toBe(`Show ${gaps} gaps`);
  });

  it('jumps from the top of a message to its bits and to its receivers', () => {
    const p = sampleProject();
    open(p, `#/messages/${p.realizations.find((r) => r.frames.some((f) => f.layout))!.messageId}`);
    press('Bits and layout');
    press('Receivers');
    expect(scrolled.map((x) => x.id).slice(-2)).toEqual(['msg-bits', 'msg-receivers']);
  });
});

describe('Receives', () => {
  it('brings the messages of a need into view, and names signals', async () => {
    vi.useFakeTimers();
    const p = aircraft();
    open(p, `#/devices/${p.devices.find((d) => d.id === 'FCC-A')!.uid}`);
    press('Show messages for Air data L');
    act(() => { vi.runAllTimers(); });
    vi.useRealTimers();
    expect(document.activeElement?.textContent).toContain('For the need Air data L');
    expect(scrolled).toContain(document.activeElement);
    expect(screen.getByRole('button', { name: 'Show messages for Air data L' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('names the first signals of a message and counts the rest', () => {
    const p = sampleProject();
    const ids = p.signals.slice(0, 5).map((s) => s.id);
    expect(signalNames(p, ids)).toBe(`${p.signals.slice(0, 3).map((s) => s.name).join(', ')} and 2 more`);
    expect(signalNames(p, ids.slice(0, 2))).toBe(p.signals.slice(0, 2).map((s) => s.name).join(', '));
  });
});

describe('the port table of a description', () => {
  it('asks at the field for the unit of a rate', () => {
    const port = { id: 'CAN1', protocol: 'CAN' as const };
    render(<PortTable rows={[{ ...rowOf(port, false), rates: '250' }]} onRows={() => {}} />);
    expect(screen.getByRole('alert').textContent).toBe('250 has no unit. Type 250 kbit/s, or 250 bit/s.');
  });
});
