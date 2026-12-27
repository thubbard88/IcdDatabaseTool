import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { groupOf, kindWords, NO_SUBSYSTEM, overviewOf, pairId, sentWords, shortNames, startsWithOverview } from '../src/webview/lib/overview';
import { BOX_W, namesIn, overviewDrawing } from '../src/webview/lib/overviewDrawing';
import { currentRoute, navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project, Role } from '../src/webview/model/types';
import { Topology } from '../src/webview/screens/Topology';
import { useRoute } from '../src/webview/lib/router';
import { manyDevices } from './largeProject';

afterEach(cleanup);
const ODD = 'Fl/ight "&" <controls>?';

/**
 * Air: A1, A2. Flight, with an odd ID and name: F1. Crew: C1. No subsystem: L1.
 * CAN-1 joins A1, A2, F1 and C1, CAN-2 F1 and C1, CAN-3 A1 and A2, CAN-4 A2 and L1, and DISC-1 is a link from F1 to C1.
 */
function madeUp(extra: Partial<Project> = {}): Project {
  const s = sampleProject();
  const can = s.buses.find((b) => b.name === 'CAN-A')!;
  const real = s.realizations.find((r) => r.id === 'ICD-PHY-0303')!;
  const device = (id: string, subsystemId: string | undefined, buses: string[]) => ({
    id, uid: `ICD-DEV-${id}`, title: id, subsystemId, ports: buses.map((bus, i) => ({ name: `P${i + 1}`, bus })), diagram: { x: 0, y: 0 },
  });
  const flows: [string, string, string[], string | undefined][] = [
    ['M1', 'A1', ['F1'], 'CAN-1'], ['M2', 'A1', ['F1', 'C1'], 'CAN-1'], ['M3', 'F1', ['C1'], 'CAN-2'],
    ['M4', 'A1', ['A2'], 'CAN-3'], ['M5', 'C1', ['L1'], undefined], ['M6', 'F1', ['A1'], 'CAN-1'],
  ];
  const link = s.discreteLinks[0];
  return {
    ...s, deviceTypes: [], connectors: [], history: [], baselines: [], mappings: [],
    subsystems: [{ id: 'air', name: 'Air data' }, { id: 'fl/&?', name: ODD }, { id: 'crew', name: 'Crew' }, { id: 'empty', name: 'Nobody' }],
    devices: [device('A1', 'air', ['CAN-1', 'CAN-3']), device('A2', 'air', ['CAN-1', 'CAN-3', 'CAN-4']), device('F1', 'fl/&?', ['CAN-1', 'CAN-2', 'DISC-1']), device('C1', 'crew', ['CAN-1', 'CAN-2', 'DISC-1']), device('L1', 'gone', ['CAN-4'])],
    buses: [...['CAN-1', 'CAN-2', 'CAN-3', 'CAN-4'].map((name) => ({ ...can, id: `ICD-BUS-${name}`, name })), { ...s.buses.find((b) => b.name === 'DISC-J4')!, id: 'ICD-BUS-D', name: 'DISC-1' }],
    messages: flows.map(([id]) => ({ id: `ICD-MSG-${id}`, name: id, subsystemId: 'air', signalIds: [], requirements: [] })),
    roles: Object.fromEntries(flows.map(([id, from, to]) => [`ICD-MSG-${id}`, { [from]: 'P', ...Object.fromEntries(to.map((x) => [x, 'S'])) } as Record<string, Role>])),
    realizations: flows.flatMap(([id, , , bus]) => (bus ? [{ ...real, id: `ICD-PHY-${id}`, messageId: `ICD-MSG-${id}`, bus }] : [])),
    discreteLinks: [{ ...link, bus: 'DISC-1', from: 'F1', to: 'C1', discretes: link.discretes.slice(0, 2) }],
    ...extra,
  };
}

const FL = 'fl/&?';
describe('overviewOf', () => {
  const o = overviewOf(madeUp());
  const way = (from: string, to: string) => o.ways.find((w) => w.from === from && w.to === to);
  const pair = (a: string, b: string) => o.pairs.find((x) => x.id === pairId(a, b));

  it('groups the LRUs, and one of an unknown subsystem is in none', () => {
    expect(Object.fromEntries(o.groups.map((g) => [g.name, g.lrus.map((d) => d.id)]))).toEqual({ 'Air data': ['A1', 'A2'], [ODD]: ['F1'], Crew: ['C1'], 'No subsystem': ['L1'] });
    expect(groupOf(madeUp(), madeUp().devices[4])).toBe(NO_SUBSYSTEM);
  });

  it('counts messages, buses and discretes for each direction', () => {
    const said = (from: string, to: string) => { const w = way(from, to); return w && `${sentWords(w)}; ${kindWords([w])}`; };
    expect(said('air', FL)).toBe('2 messages; CAN × 1');
    expect(said(FL, 'air')).toBe('1 message; CAN × 1');
    expect(said('air', 'crew')).toBe('1 message; CAN × 1');
    expect(said(FL, 'crew')).toBe('1 message and 2 discretes; CAN × 1, Discrete × 1');
    expect(said('air', 'air')).toBe('1 message; CAN × 1');
    expect(o.ways).toHaveLength(5);
  });

  it('knows the direction of a pair', () => {
    expect(pair('air', FL)).toMatchObject({ a: 'air', b: FL, forth: true, back: true, state: 'sent' });
    expect(pair('air', 'crew')).toMatchObject({ a: 'air', b: 'crew', forth: true, back: false });
  });

  it('keeps what is not delivered, and a bus without a message, apart from traffic', () => {
    expect(pair('crew', NO_SUBSYSTEM)).toMatchObject({ state: 'missing', kinds: [], a: 'crew', forth: true, back: false });
    expect(way('crew', NO_SUBSYSTEM)).toBeUndefined();
    expect(pair('air', NO_SUBSYSTEM)).toMatchObject({ state: 'wired', kinds: [], forth: false, back: false, drawn: false });
    // An LRU that has nothing else shows at least what it is wired to.
    const { messages } = madeUp();
    expect(overviewOf(madeUp({ messages: messages.filter((m) => m.name !== 'M5') })).pairs.find((x) => x.id === pairId('air', NO_SUBSYSTEM))).toMatchObject({ state: 'wired', drawn: true });
  });

  it('does not call a discrete delivered while an end of its link is not wired', () => {
    const p = madeUp();
    const loose = overviewOf({ ...p, devices: p.devices.map((d) => (d.id === 'C1' ? { ...d, ports: d.ports.filter((x) => x.bus !== 'DISC-1') } : d)) });
    expect(loose.ways.find((w) => w.from === FL && w.to === 'crew')).toMatchObject({ messages: 1, discretes: 0 });
    expect(loose.missing.find((m) => m.from === FL && m.to === 'crew')).toMatchObject({ messages: [], links: ['DISC-1'] });
  });

  it('draws no line for a bus with one group on it', () => {
    const p = madeUp();
    const alone = overviewOf({ ...p, messages: p.messages.filter((m) => m.name === 'M4'), discreteLinks: [], devices: p.devices.map((d) => ({ ...d, ports: d.ports.filter((x) => x.bus === 'CAN-3') })) });
    expect(alone.pairs).toEqual([]);
    expect(overviewDrawing(alone, 900).lines).toEqual([]);
    expect(alone.ways).toHaveLength(1);
  });

  it('is fast with 200 LRUs', () => {
    const p = manyDevices(200, 60, 1500);
    const subsystems = Array.from({ length: 20 }, (_, i) => ({ id: `s${i}`, name: `Subsystem ${i}` }));
    const big = { ...p, subsystems, devices: p.devices.map((d, i) => ({ ...d, subsystemId: `s${i % 20}` })) };
    overviewDrawing(overviewOf(big), 900);
    const again = [0, 1, 2].map(() => { const t = performance.now(); overviewDrawing(overviewOf({ ...big }), 900); return performance.now() - t; });
    console.info('overview of 200 LRUs, ms', again.map(Math.round));
    // The computers of CI are several times slower.
    expect(Math.min(...again)).toBeLessThan(process.env.CI ? 500 : 100);
  });
});

describe('shortNames', () => {
  it('joins three or more consecutive numbers', () => {
    expect(shortNames(['FCC-1', 'FCC-2', 'FCC-3', 'FCC-4', 'RA-1', 'RA-2', 'ACE-LA'])).toEqual(['FCC-1 to FCC-4', 'RA-1', 'RA-2', 'ACE-LA']);
  });
  it('counts what does not fit in a box', () => {
    const lines = namesIn(Array.from({ length: 40 }, (_, i) => `UNIT-${i * 2}`));
    expect(lines.length).toBeLessThanOrEqual(4);
    const text = lines.join(' ').replace(/\u00a0/g, ' ');
    const named = text.match(/UNIT-/g)!.length;
    expect(text).toContain(`and ${40 - named} more`);
  });
});

describe('overviewDrawing', () => {
  const p = manyDevices(120, 40, 300);
  const subsystems = Array.from({ length: 18 }, (_, i) => ({ id: `s${i}`, name: `Subsystem number ${i}` }));
  const o = overviewOf({ ...p, subsystems, devices: p.devices.map((d, i) => ({ ...d, subsystemId: `s${(i * 7) % 18}` })) });
  for (const room of [600, 912, 1300]) it(`puts no box on another and no line behind one, in ${room} px`, () => {
    const d = overviewDrawing(o, room);
    expect(d.boxes).toHaveLength(18);
    for (const a of d.boxes) for (const b of d.boxes) if (a !== b && a.x === b.x) expect(a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    for (const l of d.lines) {
      // Through a column a line runs level: the parts "L x y" and their beginnings.
      for (const [, , y, x] of l.d.matchAll(/ ([-\d.]+) ([-\d.]+)L([-\d.]+) [-\d.]+/g)) {
        for (const b of d.boxes.filter((k) => Math.abs(k.x + BOX_W - Number(x)) < 1)) expect(Number(y) <= b.y || Number(y) >= b.y + b.h).toBe(true);
      }
    }
    for (const b of d.boxes) for (const port of b.ports) expect(port.y > b.y && port.y < b.y + b.h).toBe(true);
  });
});

function Shown() { const r = useRoute(); return <div id="content"><Topology param={r.param} target={r.target} /></div>; }
describe('Topology with subsystems', () => {
  beforeEach(() => { navigate('messages'); navigate('topology'); });
  const big = () => { const p = madeUp(); return { ...p, devices: [...p.devices, ...Array.from({ length: 6 }, (_, i) => ({ ...p.devices[4], id: `X${i}`, uid: `ICD-DEV-X${i}`, ports: [] }))] }; };
  const show = (p: Project) => render(<ProjectProvider initial={p}><Shown /></ProjectProvider>);
  const box = (name: string | RegExp) => within(screen.getByTestId('overview-canvas')).getByRole('button', { name });

  it('starts with the drawing of every LRU in a small project, and offers the overview', () => {
    expect(startsWithOverview(madeUp())).toBe(false);
    show(madeUp());
    expect(screen.getByTestId('topology-canvas')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Whole aircraft by subsystem' }));
    expect(screen.getByTestId('overview-canvas')).toBeTruthy();
  });

  it('starts with the overview in a larger one, and an address that names an LRU still opens the drawing', () => {
    show(big());
    expect(screen.getByTestId('overview-canvas')).toBeTruthy();
    cleanup(); navigate('topology', 'F1'); show(big());
    expect(screen.getByTestId('topology-canvas')).toBeTruthy();
  });

  it('says for a subsystem to whom it sends and from whom it receives, and opens it', () => {
    show(big());
    fireEvent.click(box(/^Fl/));
    const side = screen.getByRole('complementary');
    expect(box(/^Fl/).getAttribute('aria-pressed')).toBe('true');
    expect(side.textContent).toContain('Sends toAir data 1 messageCAN × 1: CAN-1Crew 1 message and 2 discretes');
    expect(side.textContent).toContain('Receives fromAir data 2 messages');
    expect(within(side).getAllByRole('link', { name: 'CAN-1' })[0].getAttribute('href')).toBe('#/buses/CAN-1');
    fireEvent.click(within(side).getByRole('button', { name: `Open ${ODD}` }));
    expect(currentRoute()).toMatchObject({ screen: 'topology', target: { subsystem: FL } });
    // The button is gone with its page, so the keyboard goes on at the title of the new one.
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    fireEvent.click(screen.getByRole('link', { name: 'Whole aircraft by subsystem' }));
    expect(screen.getByTestId('overview-canvas')).toBeTruthy();
  });

  it('shows the buses and messages of a pair, from the table as well', () => {
    show(big());
    fireEvent.click(screen.getByRole('button', { name: `Air data to ${ODD}: 2 messages on CAN × 1` }));
    const side = screen.getByRole('complementary');
    expect(within(side).getByRole('heading', { level: 2 }).textContent).toBe(`Air data and ${ODD}`);
    expect(within(side).getAllByRole('listitem').map((x) => x.textContent)).toEqual(expect.arrayContaining(['M1', 'M2', 'M6']));
    fireEvent.keyDown(box('Crew, 1 LRU'), { key: 'Escape' });
    expect(within(side).getByRole('heading', { level: 2 }).textContent).toBe('Whole aircraft');
  });

  it('says in words what is not delivered', () => {
    show(big());
    expect(box(/^No subsystem/).textContent).toContain('! 1 message not delivered');
    expect(within(screen.getByRole('complementary')).getByText(/^Crew to No subsystem: 1 message/)).toBeTruthy();
  });

  it('keeps the drawing of a subsystem open when something in it is chosen', () => {
    navigate('topology', undefined, { subsystem: 'air' });
    show(big());
    fireEvent.click(within(screen.getByTestId('topology-canvas')).getByRole('group', { name: 'A1' }));
    expect(currentRoute().target).toMatchObject({ subsystem: 'air', device: 'ICD-DEV-A1' });
  });
});
