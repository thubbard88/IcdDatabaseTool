import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonRepository } from '../src/storage/jsonRepository';
import { named } from '../src/storage/names';
import { EMPTY } from '../src/storage/repository';
import { designOfStored, keptToShow, received, toSend } from '../src/storage/records';
import type { StoredProject } from '../src/storage/storedProject';
import { Shell } from '../src/webview/App';
import { wire } from '../src/webview/lib/instances/installations';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { navigate, type Target } from '../src/webview/lib/router';
import { exampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { Routing } from '../src/webview/screens/Routing';
import { copy, done, threeAdcs } from './instances/fixtures';
import { MARKS } from '../src/webview/components/routing/RoleCell';
import type { RouteEvaluation } from '../src/webview/lib/interfaces';
import { withInputs } from './instances/withInputs';
import { stated } from './sentFixture';
import { Holding, inStore } from './instances/withView';

afterEach(cleanup);

const renderScreen = (initial?: Project) =>
  render(
    <ProjectProvider initial={initial}>
      <Routing />
    </ProjectProvider>,
  );

/** Crew_Alerts is not defined in the sample, so nobody could subscribe to it (#307). */
const ALERTS = stated(exampleProject(), 'ICD-MSG-0170');
const checks = () => within(screen.getByRole('list', { name: 'Open checks' }));
const cell = (re: RegExp) => screen.getByRole('button', { name: re });

/** FCC-1 is wired to every bus, as a source can be chosen only where it arrives (#311). */
const wired = (d: InstanceDesign): InstanceDesign => ({ ...d, devices: d.devices.map((x) => (x.name !== 'FCC-1' ? x
  : { ...x, ports: [...x.ports, ...['CAN-B', 'CAN-C'].map((bus, i) => ({ ...x.ports[0], id: `P${i + 2}`, name: `CAN${i + 2}`, bus }))] })) });

describe('Routing screen', () => {
  it('has the name of its tab first', () => {
    renderScreen();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Routing: who sends and who receives');
  });

  it('announces and shows which of the two layouts are on', () => {
    renderScreen();
    for (const name of [/^LRUs as rows$/, /^Larger cells$/]) {
      expect(cell(name).getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(cell(name));
      expect(cell(name).getAttribute('aria-pressed')).toBe('true');
    }
    const rule = readFileSync('src/webview/theme.css', 'utf8').split('\n').find((x) => x.includes(".chip[aria-pressed='true'],"))!;
    expect(rule).toContain(".btn[aria-pressed='true']");
  });

  it('shows carrier buses in full in the larger cells', () => {
    renderScreen();
    fireEvent.click(cell(/^Larger cells$/));
    expect(cell(/^ADC-1 publishes AirData_Status on /).textContent).toContain('CAN-A and A429-TX3');
  });

  // #273: at first a letter and a mark, so that all of it can be seen at one look.
  it('shows a letter and a mark, the rest in the tooltip, and says in the legend what each stands for', () => {
    renderScreen();
    expect(cell(/^ADC-1 publishes AirData_Status on /).textContent).toBe('P');
    const s = cell(/^FCC-A receives AirData_Status on /);
    expect([s.textContent, s.title]).toEqual(['R ~', 'FCC-A receives AirData_Status on CAN-A. Delivered, capabilities not confirmed']);
    expect(cell(/^EICAS receives FCC_ModeCmd, pending/).textContent).toBe('R ?');
    expect(cell(/^DCU no role Crew_Alerts$/).textContent).toBe('–');
    const legend = () => screen.getByRole('note', { name: 'Legend' }).textContent;
    for (const x of ['P publishes', 'R receives', 'R receives, pending', '✓ delivered', '~ delivered, capabilities not confirmed', '○ still to be wired', '✕ cannot be delivered', '? cannot be told']) expect(legend()).toContain(x);
    fireEvent.click(cell(/^Larger cells$/));
    expect(cell(/^FCC-A receives AirData_Status on /).textContent).toBe('RCAN-ADeliverednot confirmed');
    expect(legend()).toMatch(/Delivered: .*Not confirmed: /);
  });
  it('has a mark of its own for each way a subscription can fare', () => {
    const at = (status: RouteEvaluation['status'], confirmed = false) => MARKS.find((x) => x.of({ status, confirmed } as RouteEvaluation))!.mark;
    expect([at('Realized', true), at('Realized'), at('Unrealized'), at('Incompatible'), at('Unknown')]).toEqual(['✓', '~', '○', '✕', '?']);
  });

  it('offers the three roles under Edit and updates the checks live', () => {
    renderScreen(ALERTS);
    const choose = (at: RegExp, role: string) => { fireEvent.click(cell(at)); fireEvent.click(cell(new RegExp(`^${role}$`))); };
    fireEvent.click(cell(/^Edit$/));
    expect(checks().getByText('Published but no LRU is a receiver of it.')).toBeTruthy();

    choose(/^DCU no role Crew_Alerts$/, 'Publish');
    expect(screen.getByRole('group', { name: 'Publish a message of its own' }).textContent).toContain('A published message has one publisher, so DCU is not added to it.');
    fireEvent.click(cell(/^Cancel$/));

    choose(/^DCU no role Crew_Alerts$/, 'Receive');
    expect(cell(/^DCU receives Crew_Alerts on /).textContent).toMatch(/^R /);
    // It says what that did, where it can be seen. With nothing to say it takes no room.
    expect(screen.getByText(/^DCU is now a receiver of Crew_Alerts/).closest('[role=status]')!.className).toBe('');
    expect(checks().queryByText('Published but no LRU is a receiver of it.')).toBeNull();

    choose(/^DCU receives Crew_Alerts on /, 'None');
    fireEvent.click(cell(/^Remove the role$/));
    expect(cell(/^DCU no role Crew_Alerts$/).textContent).toContain('–');
  });

  it('shows a role that nothing carries as pending', () => {
    // A role from before (#311): no new one is made where nothing carries the message.
    renderScreen({ ...ALERTS, roles: { ...ALERTS.roles, 'ICD-MSG-0170': { ...ALERTS.roles['ICD-MSG-0170'], 'ADC-1': 'S' } } });
    fireEvent.click(cell(/^Edit$/));
    const c = cell(/^ADC-1 receives Crew_Alerts, pending: no wiring carries it/);
    expect([c.textContent, c.className]).toEqual([expect.stringMatching(/^R [^✓~]$/), expect.stringContaining('pending')]);
    expect(checks().getByText('ADC-1 is on no bus that carries this message.')).toBeTruthy();
  });
});

describe('several LRUs that publish one definition', () => {
  let now: InstanceDesign;
  beforeEach(() => act(() => navigate('routing')));
  const open = (d: InstanceDesign, props: { param?: string; target?: { message: string; device: string } } = {}) =>
    render(<Holding design={d} seen={(x) => { now = x; }}><Routing {...props} /></Holding>);
  const row = (name: string) => screen.getByRole('link', { name }).closest('tr')!;
  const head = () => cell(/^AirData_Status 1\.2$/);
  const cut = () => { const s = threeAdcs(); return { ...s, d: done(wire(s.d, s.adcs[1], 'P1', '')) }; };

  it('have a row each under one heading, with publisher and bus', () => {
    open(threeAdcs().d);
    expect(head().closest('tr')!.textContent).toContain('3 sources');
    expect(['L', 'C', 'R'].map((x) => row(`ADC-${x}.AirData_Status`).querySelector('th')!.textContent)).toEqual(['ADC-L CAN-A', 'ADC-C CAN-B', 'ADC-R CAN-C'].map((x) => expect.stringMatching(new RegExp(`^${x}ICD-MSG-\\d+$`))));
  });

  it('keep the row of ADC-C when it is disconnected, and that of ADC-L as it was', () => {
    open(cut().d);
    const c = within(row('ADC-C.AirData_Status'));
    for (const fcc of ['FCC-2', 'FCC-3']) expect(c.getByRole('button', { name: new RegExp(`^${fcc} receives ADC-C\\.AirData_Status, pending: no wiring carries it`) }).className).toContain('pending');
    const l = within(row('ADC-L.AirData_Status'));
    for (const fcc of ['FCC-1', 'FCC-2']) expect(l.getByRole('button', { name: new RegExp(`^${fcc} receives ADC-L\\.AirData_Status on CAN-A`) })).toBeTruthy();
    expect(row('ADC-C.AirData_Status').textContent).toContain('CAN-B');
  });

  it('mark a receiver in the row of each source it reads', () => {
    open(threeAdcs().d);
    for (const x of ['L', 'C']) expect(cell(new RegExp(`^FCC-2 receives ADC-${x}\\.`)).getAttribute('aria-label')).toContain('One of its 2 sources');
    expect(cell(/^FCC-1 receives ADC-L\./).getAttribute('aria-label')).not.toContain('sources');
  });

  it('fold, and still show what is not delivered', () => {
    open(cut().d);
    fireEvent.click(head());
    expect(head().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('link', { name: 'ADC-C.AirData_Status' })).toBeNull();
    const tr = head().closest('tr')!;
    expect(tr.textContent).toContain('3 sources2 not delivered');
    const at = (device: string) => { const i = [...document.querySelectorAll('thead [aria-colindex]')].find((x) => x.textContent === device)!.getAttribute('aria-colindex'); return tr.querySelector(`[aria-colindex="${i}"]`)!.textContent; };
    expect([at('FCC-1'), at('FCC-2'), at('FCC-3'), at('ADC-C')]).toEqual(['Reads 1', 'Reads 21 not delivered', 'Reads 21 not delivered', 'Publishes']);
    fireEvent.click(head());
    expect(row('ADC-C.AirData_Status')).toBeTruthy();
  });

  it('are passed with the arrow keys, their heading as well', () => {
    open(threeAdcs().d);
    act(() => head().focus());
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement!.getAttribute('aria-label')).toBe('ADC-L.AirData_Status');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(head());
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement!.tagName).toBe('TD');
  });

  it('are searched, and stand as columns when LRUs are the rows', () => {
    open(threeAdcs().d);
    fireEvent.change(screen.getByLabelText('Search messages'), { target: { value: 'adc-r' } });
    expect(head().closest('tr')!.textContent).toContain('1 of 3 sources');
    fireEvent.change(screen.getByLabelText('Search messages'), { target: { value: '' } });
    fireEvent.click(cell(/^LRUs as rows$/));
    expect(head().closest('th')!.getAttribute('scope')).toBe('col');
    fireEvent.click(head());
    expect(screen.queryByRole('link', { name: 'ADC-L.AirData_Status' })).toBeNull();
    fireEvent.click(head());
    fireEvent.click(cell(/^LRUs as rows$/));
  });

  it('unfold for a link to a cell', () => {
    const s = threeAdcs();
    const { rerender } = open(s.d);
    fireEvent.click(head());
    act(() => navigate('routing', s.messages[1], { message: s.messages[1], device: 'FCC-2' }));
    rerender(<Holding design={s.d}><Routing param={s.messages[1]} target={{ message: s.messages[1], device: 'FCC-2' }} /></Holding>);
    expect(row('ADC-C.AirData_Status').className).toBe('selected');
  });

  const set = (at: RegExp, role: string) => { fireEvent.click(cell(at)); fireEvent.click(cell(new RegExp(`^${role}$`))); };
  it('give a subscription to the input that fits, or ask which', () => {
    const s = withInputs();
    open(wired(s.d));
    fireEvent.click(cell(/^Edit$/));
    set(/^FCC-1 no role ADC-R\./, 'Receive');
    expect(now.subscriptions.at(-1)).toMatchObject({ messageId: s.messages[2], device: s.fccs[0], input: 'ICD-IFC-0600-I2' });
    set(/^FCC-1 no role ADC-C\./, 'Receive');
    expect(screen.getByRole('group', { name: 'The role was not set' }).textContent).toContain('Every input of FCC-1 for it has a source');
    cleanup();
    const three = withInputs(3);
    open(wired(three.d));
    fireEvent.click(cell(/^Edit$/));
    set(/^FCC-1 no role ADC-R\./, 'Receive');
    fireEvent.click(screen.getByRole('radio', { name: /^Air data 3/ }));
    fireEvent.click(cell(/^Assign$/));
    expect(now.subscriptions.at(-1)).toMatchObject({ device: three.fccs[0], input: 'ICD-IFC-0600-I3' });
  });

  it('take another publisher as an instance of its own', () => {
    open(threeAdcs().d);
    fireEvent.click(cell(/^Edit$/));
    set(/^FCC-4 no role ADC-L\./, 'Publish');
    expect(now.messages).toHaveLength(3);
    fireEvent.click(cell(/^Add AirData_Status from FCC-4$/));
    expect(now.messages).toHaveLength(4);
    expect(head().closest('tr')!.textContent).toContain('4 sources');
    expect(document.activeElement!.getAttribute('aria-label')).toMatch(/^FCC-4 publishes FCC-4\.AirData_Status, pending/);
  });

  it('are changed together, and what an interface does not permit is refused', () => {
    const s = withInputs();
    open(wired(s.d));
    fireEvent.click(cell(/^Edit$/));
    fireEvent.click(cell(/^FCC-1 no role ADC-C\./), { ctrlKey: true });
    fireEvent.click(cell(/^FCC-1 no role ADC-R\./), { ctrlKey: true });
    const bar = within(screen.getByRole('group', { name: 'Change several roles' }));
    fireEvent.click(bar.getByRole('button', { name: 'Receive' }));
    expect(bar.getByText(/1 cell changes.*1 refused/)).toBeTruthy();
    fireEvent.click(bar.getByRole('button', { name: 'Set 1 cell to Receive' }));
    expect(now.subscriptions).toHaveLength(7);
    expect(screen.getByText(/^Set 1 cell to Receive\./)).toBeTruthy();
  });

  it('are named with their source in the properties of a cell and of a bus', () => {
    const s = threeAdcs({ shared: true });
    const at = (screenName: 'routing' | 'topology', param: string | undefined, target: Target) => {
      act(() => navigate(screenName, param, target));
      render(<ProjectProvider initial={inStore(s.d)}><Shell /></ProjectProvider>);
    };
    at('routing', undefined, { message: s.messages[1], device: 'FCC-2' });
    expect(document.querySelector('#route-inspector')!.textContent).toBe('ADC-C.AirData_Status at FCC-2');
    cleanup();
    at('topology', undefined, { bus: s.buses[0] });
    const list = within(screen.getByRole('list', { name: 'Messages on CAN-A' }));
    expect(list.getAllByRole('link').map((x) => x.textContent)).toEqual(['ADC-L.AirData_Status', 'ADC-C.AirData_Status', 'ADC-R.AirData_Status']);
  });
});

describe('a message that has to leave by a named port', () => {
  it('is pending in the matrix and not connected in the properties, also with another port on the bus', () => {
    const s = threeAdcs();
    const d = copy(s.d);
    d.deviceTypes![0].ports.push({ id: 'CAN2', protocol: 'CAN', direction: 'Bidirectional' });
    d.devices.find((x) => x.id === s.adcs[0])!.ports.push({ id: 'P2', name: 'CAN2', bus: s.buses[0], portId: 'CAN2' });
    const status = (now: InstanceDesign) => {
      cleanup();
      act(() => navigate('routing', undefined, { message: s.messages[0], device: 'FCC-1' }));
      render(<ProjectProvider initial={inStore(now)}><Shell /></ProjectProvider>);
      const panel = within(screen.getByRole('region', { name: 'ADC-L.AirData_Status at FCC-1' }));
      return [cell(/^FCC-1 receives ADC-L\./).getAttribute('aria-label')!.includes('pending'), !!panel.queryByText('Delivered')];
    };
    expect(status(d)).toEqual([false, true]);
    expect(status(done(wire(d, s.adcs[0], 'P1', s.buses[2])))).toEqual([true, false]);
  });
});

describe('a proposed connection that gives a shared definition another way of sending', () => {
  const apply = (released: boolean) => {
    const s = threeAdcs({ released });
    const d = copy(s.d);
    // ADC-L and FCC-4 are both on a second bus, which does not carry the message yet.
    d.deviceTypes![0].ports.push({ id: 'CAN2', protocol: 'CAN', direction: 'Bidirectional' });
    d.devices.find((x) => x.id === s.adcs[0])!.ports.push({ id: 'P2', name: 'CAN2', bus: s.buses[2], portId: 'CAN2' });
    d.subscriptions.push({ id: `${s.messages[0]}/${s.fccs[3]}`, messageId: s.messages[0], device: s.fccs[3] });
    act(() => navigate('routing', undefined, { message: s.messages[0], device: 'FCC-4' }));
    render(<ProjectProvider initial={inStore(d)}><Shell /></ProjectProvider>);
    fireEvent.click(cell(/^Edit$/));
    const panel = within(screen.getByRole('region', { name: 'ADC-L.AirData_Status at FCC-4' }));
    fireEvent.click(panel.getByRole('button', { name: /over CAN-C$/ }));
    fireEvent.click(within(panel.getByRole('group', { name: 'Preview of the connection' })).getByRole('button', { name: 'Apply' }));
    return panel;
  };
  it('closes its preview once it is made', () => {
    const panel = apply(false);
    expect(panel.queryByRole('group', { name: 'Preview of the connection' })).toBeNull();
    expect(panel.getByText('Delivered')).toBeTruthy();
  });
  it('keeps its preview when a released revision stands in the way', () => {
    const panel = apply(true);
    fireEvent.click(within(screen.getByRole('dialog', { name: /is released and cannot be changed$/ })).getByRole('button', { name: 'Close' }));
    expect(panel.getByRole('group', { name: 'Preview of the connection' })).toBeTruthy();
    expect(panel.queryByText('Delivered')).toBeNull();
  });
});

describe('what is set on Routing and Buses', () => {
  const records = (p: Project) => designOfStored(keptToShow(p));
  let store: ReturnType<typeof useProject>;
  const Peek = () => { store = useProject(); return null; };
  const open = (p: Project, screenName: 'routing' | 'buses', param?: string) => {
    act(() => navigate(screenName, param));
    render(<ProjectProvider initial={p}><Peek /><Shell /></ProjectProvider>);
  };
  /** Saved into a folder, and opened again from it as a new window would. */
  const reopened = async () => {
    const folder = mkdtempSync(join(tmpdir(), 'icd-routing-'));
    try {
      await new JsonRepository(folder).save(toSend(store.project) as StoredProject, EMPTY);
      return named(received((await new JsonRepository(folder).load())!.project));
    } finally { rmSync(folder, { recursive: true, force: true }); }
  };
  /** One edit: it is saved, it is there after opening again, and one Undo takes it back. */
  const proves = async (edit: () => void) => {
    const before = store.project;
    edit();
    expect(store.edits).toBe(1);
    const after = records(store.project);
    expect(after).not.toEqual(records(before));
    const next = await reopened();
    expect(records(next)).toEqual(after);
    expect(next.roles).toEqual(store.project.roles);
    act(() => store.undo());
    expect(store.project).toBe(before);
    cleanup();
    return next;
  };
  const role = (at: RegExp, to: string) => { fireEvent.click(cell(/^Edit$/)); fireEvent.click(cell(at)); fireEvent.click(cell(new RegExp(`^${to}$`))); };

  it('is stored with the input it goes to', async () => {
    const s = withInputs(3);
    open(inStore(wired(s.d)), 'routing');
    const next = await proves(() => { role(/^FCC-1 no role ADC-R\./, 'Receive'); fireEvent.click(screen.getByRole('radio', { name: /^Air data 3/ })); fireEvent.click(cell(/^Assign$/)); });
    expect(records(next).subscriptions.find((x) => x.device === s.fccs[0] && x.messageId === s.messages[2])!.input).toBe('ICD-IFC-0600-I3');
    open(next, 'routing');
    expect(cell(/^FCC-1 receives ADC-R\./)).toBeTruthy();
  });
  it('is stored as a message of its own for another publisher', async () => {
    open(inStore(threeAdcs().d), 'routing');
    open(await proves(() => { role(/^FCC-4 no role ADC-L\./, 'Publish'); fireEvent.click(cell(/^Add AirData_Status from FCC-4$/)); }), 'routing');
    expect(cell(/^FCC-4 publishes FCC-4\.AirData_Status/)).toBeTruthy();
  });
  it('is stored in the sample project as well', async () => {
    open(exampleProject(), 'routing');
    open(await proves(() => role(/^DCU no role AirData_Status$/, 'Receive')), 'routing');
    expect(cell(/^DCU receives AirData_Status/)).toBeTruthy();
  });
  it('is stored as addresses of their own', async () => {
    open(inStore(threeAdcs({ shared: true }).d), 'buses', 'CAN-A');
    const next = await proves(() => fireEvent.click(cell(/^Set 2 /)));
    expect(next.realizations.map((r) => r.frames[0].address)).toEqual(['0x18F', '0x190', '0x191']);
  });
});
