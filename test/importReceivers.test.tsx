import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { planImport, type Choices } from '../src/webview/lib/dbc/import';
import { parseDbc } from '../src/webview/lib/dbc/parse';
import { dbcGuide } from '../src/webview/lib/dbc/session';
import { navigate } from '../src/webview/lib/router';
import { subscribersOf } from '../src/webview/lib/routing';
import { ProjectProvider } from '../src/webview/model/store';
import { addDevice } from '../src/webview/lib/deviceEdit';
import { attachDevice } from '../src/webview/lib/busEdit';
import { canProject, CHOICES, dbcText } from './dbcFixture';

/* Issue 374: the receivers that a DBC file names are shown, confirmed, and explained where they cannot be made. */

const text = dbcText('classic.dbc');
const plan = (choices: Partial<Choices> = {}) => planImport(canProject(), 'BUS', parseDbc(text), { ...CHOICES, ...choices, answers: { ...choices.answers } });
const answers = (by: string) => Object.fromEntries(plan().conflicts.map((c) => [c.key, by]));
beforeEach(() => { dbcGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); dbcGuide.end(); vi.restoreAllMocks(); });

describe('the receivers of a DBC file', () => {
  const got = plan({ answers: answers('apart') });
  const made = got.receivers.filter((r) => r.state === 'add');

  it('are listed, and those that cannot be made say why', () => {
    expect(made.length).toBeGreaterThan(1);
    const no = got.receivers.filter((r) => r.state === 'no');
    expect(no.length).toBeGreaterThan(0);
    for (const r of no) expect(r.why).toBeTruthy();
    for (const r of made) expect(subscribersOf(got.project, got.project.messages.find((m) => m.name === r.message)!)).toContain(r.lru);
    // A cycle time is what is sent, and no requirement.
    expect(got.project.signals.filter((s) => s.rateHz !== undefined)).toEqual([]);
  });

  it('are left out where the person says so', () => {
    const one = made[0];
    const without = plan({ answers: answers('apart'), without: [one.key] });
    expect(without.receivers.find((r) => r.key === one.key)!.state).toBe('off');
    expect(subscribersOf(without.project, without.project.messages.find((m) => m.name === one.message)!)).not.toContain(one.lru);
  });

  it('are confirmed in the comparison', async () => {
    act(() => navigate('buses'));
    render(<ProjectProvider initial={canProject()}><Shell /></ProjectProvider>);
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    press('Import DBC');
    const bytes = new TextEncoder().encode(text);
    fireEvent.change(screen.getByLabelText('DBC file to import'), { target: { files: [Object.assign(new File([bytes], 'engine.dbc'), { arrayBuffer: () => Promise.resolve(bytes.buffer) })] } });
    await screen.findByText('engine.dbc');
    press('Continue');
    for (const select of screen.queryAllByRole('combobox', { name: /different named values/ })) fireEvent.change(select, { target: { value: 'apart' } });
    const table = () => screen.getByRole('table', { name: 'Receivers named by the file' });
    const box = within(table()).getAllByRole('checkbox')[0] as HTMLInputElement;
    expect(box.checked).toBe(true);
    const name = box.getAttribute('aria-label')!;
    fireEvent.click(box);
    expect((within(table()).getByRole('checkbox', { name }) as HTMLInputElement).checked).toBe(false);
    expect(within(table()).getByRole('checkbox', { name }).closest('tr')!.textContent).toContain('Not made a receiver');
    expect(within(table()).getAllByText('Cannot be a receiver').length).toBeGreaterThan(0);
  });

  it('can all be left out at once, and the button that applies says how many there are', async () => {
    act(() => navigate('buses'));
    render(<ProjectProvider initial={canProject()}><Shell /></ProjectProvider>);
    const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
    press('Import DBC');
    const bytes = new TextEncoder().encode(text);
    fireEvent.change(screen.getByLabelText('DBC file to import'), { target: { files: [Object.assign(new File([bytes], 'engine.dbc'), { arrayBuffer: () => Promise.resolve(bytes.buffer) })] } });
    await screen.findByText('engine.dbc');
    press('Continue');
    for (const select of screen.queryAllByRole('combobox', { name: /different named values/ })) fireEvent.change(select, { target: { value: 'apart' } });
    press('Continue to review');
    expect(screen.getByRole('button', { name: `Apply to working copy, with ${made.length} new receivers` })).toBeTruthy();
    press('Back');
    const table = () => within(screen.getByRole('table', { name: 'Receivers named by the file' }));
    expect(table().getAllByRole('row')[1].textContent).toContain('Cannot be a receiver');
    press('Take none');
    expect((table().getAllByRole('checkbox') as HTMLInputElement[]).filter((x) => x.checked)).toEqual([]);
    press('Continue to review');
    expect(screen.getByRole('button', { name: 'Apply to working copy' })).toBeTruthy();
    press('Back');
    press(`Take all ${made.length}`);
    expect((table().getAllByRole('checkbox') as HTMLInputElement[]).every((x) => x.checked)).toBe(true);
  });
});

describe('a node and the LRU it is', () => {
  const file = (nodes: string, receivers = nodes.replaceAll(' ', ',')) => parseDbc(`VERSION ""\nBU_: TX ${nodes}\nBO_ 256 M: 8 TX\n SG_ S : 0|8@1+ (1,0) [0|255] "kt" ${receivers}\nBA_DEF_ BO_ "GenMsgCycleTime" INT 0 10000;\nBA_ "GenMsgCycleTime" BO_ 256 20;\n`);
  const lrus = (...names: string[]) => names.reduce((p, name, i) => attachDevice(addDevice(p, name, '', undefined, { uid: `ICD-DEV-000${i + 1}` }), 'BUS', name, 'BUS'), canProject());
  const got = (p: ReturnType<typeof canProject>, dbc: ReturnType<typeof parseDbc>, choices: Partial<Choices> = {}) => planImport(p, 'BUS', dbc, { ...CHOICES, ...choices });
  const who = (x: ReturnType<typeof got>) => subscribersOf(x.project, x.project.messages[0]);

  it('is the one of that very name, and is asked about where two are as near', () => {
    expect(who(got(lrus('FCC-1', 'FCC_1'), file('FCC_1')))).toEqual(['FCC_1']);
    const two = got(lrus('FCC-1', 'FCC_1'), file('fcc_1'));
    expect(two.conflicts.map((c) => c.kind)).toEqual(['device']);
    expect(two.receivers.map((r) => [r.state, r.why])).toEqual([['no', 'The message waits for your decision.']]);
    const said = got(lrus('FCC-1', 'FCC_1'), file('fcc_1'), { answers: { 'device:fcc_1': 'FCC-1' } });
    expect(who(said)).toEqual(['FCC-1']);
    expect(said.receivers[0]).toMatchObject({ lru: 'FCC-1', node: 'fcc_1', state: 'add' });
  });

  it('is one receiver when two nodes are one LRU, and a second import changes nothing', () => {
    const p = lrus('FCC-1');
    const dbc = file('FCC_1 FCC_1_');
    const x = got(p, dbc);
    expect(x.receivers.map((r) => [r.lru, r.state])).toEqual([['FCC-1', 'add']]);
    expect(who(got(p, dbc, { without: [x.receivers[0].key] }))).toEqual([]);
    const again = got(x.project, dbc);
    expect(again.project).toBe(x.project);
    expect(again.receivers.map((r) => r.state)).toEqual(['has']);
  });

  it('says why the sender and an LRU that is not wired to the bus are no receivers', () => {
    const p = attachDevice(addDevice(canProject(), 'FCC', '', undefined, { uid: 'ICD-DEV-0001' }), 'BUS', 'FCC', 'CAN1');
    const bare = { ...p, devices: p.devices.map((d) => ({ ...d, ports: d.ports.map(({ bus: _bus, ...x }) => x) })) } as typeof p;
    const asked = got(bare, file('FCC', 'FCC,TX'));
    expect(asked.conflicts.map((c) => c.kind)).toEqual(['port']);
    const x = got(bare, file('FCC', 'FCC,TX'), { answers: { 'port:FCC': 'none' } });
    expect(who(x)).toEqual([]);
    expect(x.receivers.map((r) => [r.lru, r.state, !!r.why])).toEqual([['FCC', 'no', true], ['TX', 'no', true]]);
  });
});
