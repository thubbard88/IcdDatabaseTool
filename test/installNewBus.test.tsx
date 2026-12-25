// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { designOfStored, kept, withDesign } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { removeDevice, wire } from '../src/webview/lib/instances/installations';
import { busGuide, beginBus } from '../src/webview/lib/addBusSession';
import { installGuide } from '../src/webview/lib/installLruSession';
import { newBus } from '../src/webview/lib/addBus';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { done } from './instances/fixtures';
import { ADAHRS, installed } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const saved = (p: Project) => named(fromFiles(toFiles(p)));
const show = (p: Project, ...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>); };
const title = () => screen.getByRole('heading', { level: 1 }).textContent;

beforeEach(() => { installGuide.end(); busGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); installGuide.end(); busGuide.end(); vi.restoreAllMocks(); });

/** Four FCCs that wait for air data, not wired to anything. No ADAHRS and no bus is there. */
function fccsAlone(): Project {
  const p = installed();
  let d = designOfStored(kept(p));
  for (const x of d.devices.filter((y) => y.name!.startsWith('ADAHRS'))) d = done(removeDevice(d, x.id));
  for (const x of d.devices) for (const port of x.ports) d = done(wire(d, x.id, port.id, ''));
  return saved(withDesign(p, { ...d, buses: [], connectors: [] }));
}

/** Every click and choice is counted. What only the user knows, such as a name, is not. */
let clicks = 0;
const click = (at: HTMLElement) => { clicks++; fireEvent.click(at); };
const press = (name: string | RegExp) => click(screen.getByRole('button', { name }));
const choose = (label: string, text: string) => {
  clicks++;
  const select = screen.getByLabelText(label) as HTMLSelectElement;
  fireEvent.change(select, { target: { value: [...select.options].find((o) => o.textContent === text)!.value } });
};
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

function toWiring(p: Project) {
  show(p, 'descriptions', undefined, { type: ADAHRS });
  clicks = 0;
  press('Install it');
  type('Name', 'ADAHRS-L'); type('What it is', 'Air data and attitude');
  press('Continue');
}
const toSends = (p: Project) => {
  toWiring(p);
  choose('A429-TX1, ARINC 429', 'New bus for this port');
  choose('CAN1, CAN', 'New bus for this port');
  press('Continue');
};
const readers = () => within(screen.getByRole('group', { name: 'Received by, AirData from ADAHRS-L' }));

describe('installing on buses that do not exist yet', () => {
  it('takes one wizard and at most 10 clicks, with the message on both paths to four receivers', () => {
    const p = fccsAlone();
    toSends(p);
    click(readers().getByRole('checkbox', { name: /^FCC-A, Air data L/ }));
    press('Also Air data L of FCC-B, FCC-C and FCC-D');
    for (const x of ['A', 'B', 'C', 'D']) expect((readers().getByRole('checkbox', { name: new RegExp(`^FCC-${x}, Air data L`) }) as HTMLInputElement).checked).toBe(true);
    // Both wired ports send, and each receiver got its free port on each new bus, ticked and listed.
    for (const box of within(screen.getByRole('group', { name: 'Sent through' })).getAllByRole('checkbox')) expect((box as HTMLInputElement).checked).toBe(true);
    expect(readers().getAllByRole('checkbox', { name: /^Wire .* of FCC-. to .* as well$/ })).toHaveLength(8);
    press('Continue to review');
    const accept = screen.queryByRole('checkbox', { name: /^Apply with th/ });
    if (accept) click(accept);
    press('Apply to working copy');
    expect(title()).toBe('ADAHRS-L is in the working copy');
    expect(clicks).toBeLessThanOrEqual(10);
    expect(store.edits).toBe(1);
    const q = store.project;
    expect(q.buses.map((b) => b.protocol).sort()).toEqual(['ARINC 429', 'CAN']);
    for (const b of q.buses) {
      expect(q.devices.filter((x) => x.ports.some((y) => y.bus === b.name))).toHaveLength(5);
      expect(q.realizations.filter((r) => r.bus === b.name)).toHaveLength(1);
    }
    act(() => store.undo());
    expect(store.project).toBe(p);
    console.log(`J5: ${clicks} clicks and choices`);
  });

  it('keeps what was said not to be wired, and makes no bus that no port was left on', () => {
    toSends(fccsAlone());
    fireEvent.click(readers().getByRole('checkbox', { name: /^FCC-A, Air data L/ }));
    const wireIt = () => readers().getByRole('checkbox', { name: /^Wire CAN1 of FCC-A/ }) as HTMLInputElement;
    fireEvent.click(wireIt());
    expect(wireIt().checked).toBe(false);
    press('Back');
    choose('CAN1, CAN', 'Leave it free');
    press('Continue'); press('Continue to review');
    expect(within(screen.getByRole('table', { name: 'What each sends' })).getAllByRole('row')).toHaveLength(2);
    expect(screen.queryByText(/^Bus CAN/)).toBeNull();
  });

  it('can be named, and a name that is taken is said at its box', () => {
    toWiring(fccsAlone());
    choose('CAN1, CAN', 'New bus for this port');
    choose('A429-TX1, ARINC 429', 'New bus for this port');
    const boxes = screen.getAllByLabelText(/^Name of the new/) as HTMLInputElement[];
    fireEvent.change(boxes[1], { target: { value: boxes[0].value } });
    press('Continue');
    expect(title()).toBe('Wire the ports');
    expect(screen.getAllByText(/already/).length).toBeGreaterThan(0);
  });

  it('offers to add a port to a receiver that has none free', () => {
    const p = fccsAlone();
    const d = designOfStored(kept(p));
    // A description with no list of ports for its inputs, so a port added to the type takes the message.
    const open = saved(withDesign(p, {
      ...d, deviceTypes: d.deviceTypes!.map((t) => (t.name === 'ADAHRS' ? t : { ...t, ports: t.ports.filter((q) => q.id !== 'CAN1') })),
      devices: d.devices.map((x) => ({ ...x, ports: x.ports.filter((q) => q.portId !== 'CAN1') })),
      interfaces: d.interfaces.map((x, i) => (i ? { ...x, revisions: x.revisions.map((r) => ({ ...r, inputs: r.inputs.map((input) => ({ ...input, ports: [] })) })) } : x)),
    }));
    toSends(open);
    fireEvent.click(readers().getByRole('checkbox', { name: /^FCC-A, Air data L/ }));
    expect(screen.getByText(/^FCC-A has no free port for CAN/)).toBeTruthy();
    const addPort = () => {
      press('Add a port to FCC-A');
      expect(title()).toBe('Add a port to FCC-A');
      press('Add port');
      const form = within(screen.getByRole('form', { name: 'Set up FCC-A' }));
      const row = form.getAllByRole('row').at(-1)!;
      const boxes = within(row);
      fireEvent.change(boxes.getAllByRole('textbox')[0], { target: { value: 'CAN9' } });
      fireEvent.change(boxes.getByRole('combobox', { name: /direction/i }), { target: { value: 'Receive' } });
      const agreed = form.queryByRole('checkbox', { name: /^I have reviewed/ });
      if (agreed) fireEvent.click(agreed);
      press('Stage and return');
    };
    addPort();
    expect((readers().getByRole('checkbox', { name: /^Wire CAN9 of FCC-A/ }) as HTMLInputElement).checked).toBe(true);
    // It can be taken back where it was added.
    press(/^Take back: LRU type/);
    expect(readers().queryByRole('checkbox', { name: /^Wire CAN9 of FCC-A/ })).toBeNull();
    addPort();
    press('Continue to review');
    const accept = screen.queryByRole('checkbox', { name: /^Apply with th/ });
    if (accept) fireEvent.click(accept);
    press('Apply to working copy');
    const fcc = store.project.devices.find((x) => x.id === 'FCC-A')!;
    expect(fcc.ports.find((x) => x.name === 'CAN9')?.bus).toBeTruthy();
  });
});

/** ADAHRS-L on no bus, its CAN and first ARINC 429 port free. */
function unwired(): Project {
  const p = installed();
  let d = designOfStored(kept(p));
  const x = d.devices.find((y) => y.name === 'ADAHRS-L')!;
  for (const port of x.ports) d = done(wire(d, x.id, port.id, ''));
  return saved(withDesign(p, { ...d, realizations: d.realizations.filter((r) => !d.messages.some((m) => m.id === r.messageId && m.publisher === x.id)), subscriptions: d.subscriptions.filter((s) => !d.messages.some((m) => m.id === s.messageId && m.publisher === x.id)), connectors: [] }));
}
const onBus = (p: Project, name: string) => p.realizations.filter((r) => r.bus === name).length;

describe('the bus wizard', () => {
  const toConnectivity = () => {
    show(unwired(), 'buses', undefined);
    act(() => beginBus(store.project, { opening: store.opening }, { screen: 'buses' }, { protocol: 'ARINC 429', wires: [{ device: 'ADAHRS-L', port: 'A429-TX1' }] }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  };
  const apply = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Continue to review' }));
    const accept = screen.queryByRole('checkbox', { name: /^Apply with th/ });
    if (accept) fireEvent.click(accept);
    fireEvent.click(screen.getByRole('button', { name: 'Apply to working copy' }));
  };

  it('puts what a wired port is described with on the new bus, ticked, in the same edit', () => {
    toConnectivity();
    const tick = screen.getByRole('checkbox', { name: /^ADAHRS-L A429-TX1 is described with 5 words of AirData\. Put them on this bus$/ }) as HTMLInputElement;
    expect(tick.checked).toBe(true);
    apply();
    const name = store.project.buses.at(-1)!.name;
    expect(onBus(store.project, name)).toBe(1);
    expect(store.edits).toBe(1);
    expect(screen.queryByRole('button', { name: /^Put AirData on/ })).toBeNull();
  });

  it('offers it as a button afterwards where it was left out', () => {
    toConnectivity();
    fireEvent.click(screen.getByRole('checkbox', { name: /Put them on this bus$/ }));
    apply();
    const name = store.project.buses.at(-1)!.name;
    expect(onBus(store.project, name)).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: `Put AirData on ${name}` }));
    expect(onBus(store.project, name)).toBe(1);
  });

  it('keeps the list of LRUs without a port open for the draft', () => {
    show(unwired(), 'buses', undefined);
    act(() => beginBus(store.project, { opening: store.opening }, { screen: 'buses' }, { protocol: 'ARINC 429' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const list = () => screen.getByText(/without a free port that fits$/).closest('details')!;
    expect(list().open).toBe(false);
    fireEvent.click(screen.getByText(/without a free port that fits$/));
    act(() => { list().dispatchEvent(new Event('toggle')); });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(list().open).toBe(true);
  });
});

describe('a draft that is open', () => {
  const banner = () => screen.queryByText(/^You already have a draft open/);
  const start = (protocol?: string) => act(() => beginBus(store.project, { opening: store.opening }, { screen: 'buses' }, protocol ? { protocol } : undefined));
  const rename = () => fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'MINE' } });

  it('says nothing when asked for itself, and stops saying it once somebody goes on', () => {
    show(unwired(), 'buses', undefined);
    start('CAN'); rename();
    start('CAN');
    expect(banner()).toBeNull();
    start('ARINC 429');
    expect(banner()).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(banner()).toBeNull();
  });

  it('does not come back once it was cancelled', () => {
    show(unwired(), 'buses', undefined);
    start(); rename();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel draft' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard the draft' }));
    expect(busGuide.current()).toBeUndefined();
    start();
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).not.toBe('MINE');
    expect(busGuide.current()!.draft).toMatchObject({ protocol: newBus(store.project).protocol, wires: [] });
  });
});
