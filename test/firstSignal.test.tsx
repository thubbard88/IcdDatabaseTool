import { rateNote } from '../src/webview/lib/frames';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { currentDraft, endDraft } from '../src/webview/lib/addSignalSession';
import { portNeeds, usualFor, type PortUse } from '../src/webview/lib/guided/hardware';
import { NEW_SUBSYSTEM } from '../src/webview/lib/editMessage';
import { runChecks } from '../src/webview/lib/checks';
import { navigate } from '../src/webview/lib/router';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { PortType, Project } from '../src/webview/model/types';
import { hardware } from './addSignalFixture';

/* The first signal of a project: two new LRUs on a new bus, each form opened once (#256). */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project) => { act(() => navigate('signals')); return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const route = () => within(screen.getByRole('region', { name: 'Route to FCC-1' }));
const box = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const needed = () => screen.queryAllByText('Needed for this route').map((x) => document.querySelector(`[aria-describedby="${x.id}"]`)!.getAttribute('aria-label'));
const define = (id: string, direction: string, more: () => void = () => {}) => {
  fireEvent.click(route().getByRole('button', { name: `Quick add ${id}: only what this route needs` }));
  type('What it is', 'A computer'); type('LRU type', '+'); type('Type name', `${id} unit`);
  press('Add port'); type('ID of port 1', 'CAN1');
  type('Direction of CAN1', direction); type('Supported rates of CAN1', '500 kbit/s'); type('Variant of CAN1', 'Classic CAN 2.0');
  more();
  press('Stage and return');
};
const toRoutes = () => {
  open(emptyProject());
  fireEvent.click(screen.getAllByRole('button', { name: 'Add signal' })[0]);
  type('Name', 'Wheel Speed'); type(/^Lowest value/, '0'); type(/^Highest value/, '100'); type(/^Resolution/, '0.1');
  type('Minimum update rate, Hz', '100'); type('Specified delay: longest wait at the source (ms), one period of the frame included, optional', '5'); type('End-to-end limit, ms, optional', '50');
  press('Continue');
  press('Create a message'); type('Message name', 'Wheel_Status'); type('Subsystem', NEW_SUBSYSTEM); type('Name of the new subsystem', 'Brakes');
  type('Short name of the LRU', 'IRS-1'); press('Add as publisher');
  type('Short name of the LRU', 'FCC-1'); press('Add as receiver');
  press('Continue');
};

beforeEach(() => { endDraft(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); endDraft(); vi.restoreAllMocks(); });

describe('a signal between two new LRUs on a new bus', () => {
  it('takes one visit to each form, and ends with a delay that is judged', () => {
    toRoutes();
    define('IRS-1', 'Transmit');
    define('FCC-1', 'Receive', () => type('Reads its inputs at, Hz', '100'));
    expect(route().queryByRole('button', { name: /^Set the read rate/ })).toBeNull();
    fireEvent.click(route().getByRole('button', { name: 'Quick add a bus: only what this route needs' }));
    press('Stage and return');
    expect(route().getByText('Compatible')).toBeTruthy();
    press('Continue');
    expect(box('Transmit rate, Hz').value).toBe('200');
    type(/^Frame ID/, '0x190');
    press('Continue to review');
    expect(within(screen.getByRole('table', { name: 'Delay at each receiver' })).getByText('Bounded')).toBeTruthy();
    // It is sent that often for its specified delay, so that is nothing to mend.
    expect(screen.queryByText(/Sent faster than required/)).toBeNull();
    expect(now.edits).toBe(0);
  });
  it('marks what the route needs while the form is open, and says when nothing is missing', () => {
    toRoutes();
    fireEvent.click(route().getByRole('button', { name: 'Quick add IRS-1: only what this route needs' }));
    type('What it is', 'A computer'); type('LRU type', '+'); type('Type name', 'IRS unit');
    press('Add port'); type('ID of port 1', 'CAN1');
    expect(needed()).toEqual(['Direction of CAN1', 'Supported rates of CAN1', 'Variant of CAN1']);
    expect(screen.getByText('The route stays open until this is filled in: CAN1 direction, supported rates and variant.')).toBeTruthy();
    expect([box('Supported rates of CAN1').placeholder, box('Variant of CAN1').placeholder]).toEqual(['e.g. 500 kbit/s', 'e.g. Classic CAN 2.0']);
    expect([...document.getElementById(box('Variant of CAN1').getAttribute('list')!)!.querySelectorAll('option')].map((x) => x.value)).toEqual(['Classic CAN 2.0', 'CAN FD']);
    type('Direction of CAN1', 'Transmit'); type('Supported rates of CAN1', '500 kbit/s');
    expect(needed()).toEqual(['Variant of CAN1']);
    type('Variant of CAN1', 'Classic CAN 2.0');
    expect(needed()).toEqual([]);
    expect(screen.queryByText(/^The route stays open/)).toBeNull();
    // Blank is still allowed: the draft keeps what is known, and the check goes on saying what is not.
    type('Variant of CAN1', '');
    press('Stage and return');
    expect(currentDraft()!.draft.staged).toHaveLength(2);
  });
  it('asks for the read rate of a receiver that has none, and the route is fine without it', () => {
    toRoutes();
    define('IRS-1', 'Transmit');
    define('FCC-1', 'Receive');
    fireEvent.click(route().getByRole('button', { name: 'Quick add a bus: only what this route needs' }));
    press('Stage and return');
    expect(route().getByText('Compatible')).toBeTruthy();
    fireEvent.click(route().getByRole('button', { name: 'Set the read rate of FCC-1' }));
    type('Reads its inputs at, Hz', '100');
    press('Stage and return');
    expect(route().queryByRole('button', { name: /^Set the read rate/ })).toBeNull();
    expect(currentDraft()!.draft.staged.at(-1)).toEqual({ kind: 'sampling', device: 'FCC-1', rateHz: 100, method: '' });
  });
});

describe('what a route needs of a port', () => {
  const port = (x: Partial<PortType> = {}): PortType => ({ id: 'P', protocol: 'CAN', ...x });
  const use = (x: Partial<PortUse> = {}): PortUse => ({ sends: true, receives: false, protocols: ['CAN'], ...x });
  const full = port({ direction: 'Transmit', rates: [500_000], variant: 'Classic CAN 2.0' });
  it('is asked of the ports that could serve it, until one of them is complete', () => {
    expect(portNeeds([port()], use())).toEqual([{ index: 0, needs: ['direction', 'rates', 'variant'] }]);
    expect(portNeeds([port(), full], use())).toEqual([]);
    // The wrong way round, or for another bus, it is of no use here and nothing is asked of it.
    expect(portNeeds([port({ direction: 'Receive' }), port({ protocol: 'ARINC 429' }), port()], use()).map((x) => x.index)).toEqual([2]);
    expect(portNeeds([{ ...full, direction: 'Receive' }, port()], use()).map((x) => x.index)).toEqual([1]);
    expect(portNeeds([port({ protocol: 'ARINC 429' })], use({ protocols: [] }))).toEqual([{ index: 0, needs: ['direction', 'rates'] }]);
    expect(portNeeds([port({ protocol: 'Discrete' })], use({ protocols: [] }))).toEqual([]);
  });
  it('is offered from the usual settings of the protocol', () => {
    expect(usualFor('CAN')).toEqual({ rates: ['500 kbit/s'], variants: ['Classic CAN 2.0', 'CAN FD'] });
    expect(usualFor('Something else')).toEqual({ rates: [], variants: [] });
  });
});

describe('a change of a type that others have', () => {
  it('still has to be reviewed when the project itself has LRUs of it', () => {
    const p = hardware();
    const bare = { ...p, deviceTypes: p.deviceTypes!.map((t) => ({ ...t, ports: t.ports.map(({ rates: _r, ...x }) => x) })) };
    open(bare);
    fireEvent.click(screen.getAllByRole('button', { name: 'Add signal' })[0]);
    type('Name', 'Wheel Speed'); type(/^Lowest value/, '0'); type(/^Highest value/, '100'); type(/^Resolution/, '0.1'); type('Minimum update rate, Hz', '20');
    press('Continue');
    press('Create a message'); type('Message name', 'Wheel_Status'); type('Subsystem', 'air'); type('Publisher', 'ADC-1');
    fireEvent.click(screen.getByRole('checkbox', { name: /^FCC-A/ }));
    press('Continue');
    press('Open the ports of ADC-1');
    expect(needed().length).toBeGreaterThan(0);
    for (const x of screen.getAllByLabelText(/^Supported rates of/)) fireEvent.change(x, { target: { value: '500 kbit/s' } });
    expect(needed()).toEqual([]);
    press('Stage and return');
    expect(screen.getByRole('alert').textContent).toMatch(/Other LRUs use this type/);
    fireEvent.click(screen.getByRole('checkbox', { name: 'I have reviewed what this does to every LRU of this type' }));
    press('Stage and return');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Check the physical route');
  });
});

describe('sent faster than required', () => {
  const found = (latencyMs: number | undefined, rateHz: number) => {
    const p = sampleProject();
    const r = p.realizations[0];
    const s = p.signals.find((x) => r.frames[0].layout!.fields.some((f) => f.signalId === x.id) && x.rateHz === 50)!;
    const q = { ...p, signals: p.signals.map((x) => (x === s ? { ...x, latencyMs } : { ...x, rateHz: 1000 })), realizations: [{ ...r, frames: [{ ...r.frames[0], rateHz }] }] };
    return runChecks(q).findings.filter((f) => f.rule === 'rate-faster').map((f) => f.text).join();
  };
  it('is not said of a rate that the specified delay asks for', () => {
    expect(found(undefined, 100)).toMatch(/at 100 Hz, needs 50 Hz/);
    expect(found(20, 100)).toMatch(/at 100 Hz, needs 50 Hz/);
    expect(found(10, 100)).toBe('');
    expect(found(10, 200)).toMatch(/at 200 Hz, needs 100 Hz/);
  });
  it('is said by the line above the frame just when Checks says it', () => {
    const p = sampleProject();
    const r = p.realizations[0];
    const s = p.signals.find((x) => r.frames[0].layout!.fields.some((f) => f.signalId === x.id) && x.rateHz === 50)!;
    const line = (latencyMs: number | undefined, rateHz: number) => {
      const sent = { ...r, frames: [{ ...r.frames[0], rateHz }] };
      const q = { ...p, signals: p.signals.map((x) => (x === s ? { ...x, latencyMs } : { ...x, onChange: true })), realizations: [sent] };
      const text = rateNote(q, sent)!.text;
      expect(text.includes('faster than required')).toBe(runChecks(q).findings.some((f) => f.rule === 'rate-faster'));
      return text;
    };
    expect(line(5, 200)).toBe('Meets the update rate of its signal. The specified delay is checked on Checks and Timing.');
    expect(line(10, 200)).toContain(`Sent faster than required: ${s.name} 2×.`);
    expect(line(undefined, 200)).toContain(`Sent faster than required: ${s.name} 4×.`);
  });
});
