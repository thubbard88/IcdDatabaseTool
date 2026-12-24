import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flowsOf, isOpen } from '../../src/webview/lib/flows';
import { membersOf } from '../../src/webview/lib/instances/families';
import { toInstances } from '../../src/webview/lib/instances/form';
import { wire } from '../../src/webview/lib/instances/installations';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { effective } from '../../src/webview/lib/instances/values';
import { sideBySide } from '../../src/webview/lib/redundancyFrames';
import { arrangeMessages, matrixRows, withFamilies } from '../../src/webview/lib/routingMatrix';
import { CARD_H, CARD_W, topology } from '../../src/webview/lib/topology';
import { Buses } from '../../src/webview/screens/Buses';
import { Routing } from '../../src/webview/screens/Routing';
import { Topology } from '../../src/webview/screens/Topology';
import { copy, done, sampleDesign, threeAdcs, view } from './fixtures';
import { WithView } from './withView';

beforeEach(() => { window.scrollTo = () => {}; });
afterEach(cleanup);

const cut = () => { const s = threeAdcs(); return { ...s, d: done(wire(s.d, s.adcs[1], 'P1', '')) }; };

describe('a redundancy group on Topology', () => {
  it('stands side by side in one frame, clear of everything else', () => {
    const { d } = threeAdcs();
    const { project, frames } = sideBySide(view(d), d);
    expect(frames).toMatchObject([{ group: 'ADC', members: ['ADC-L', 'ADC-C', 'ADC-R'] }]);
    const cards = topology(project).cards;
    const own = frames[0].members.map((id) => cards.find((c) => c.id === id)!);
    expect(new Set(own.map((c) => c.y)).size).toBe(1);
    for (const [i, c] of own.slice(1).entries()) expect(c.x).toBeGreaterThanOrEqual(own[i].x + CARD_W);
    const [f] = frames;
    for (const c of cards.filter((x) => !f.members.includes(x.id))) expect(c.x < f.x + f.w && f.x < c.x + CARD_W && c.y < f.y + f.h && f.y < c.y + CARD_H).toBe(false);
  });
  it('moves nothing that is stored, and makes no route', () => {
    const { d } = threeAdcs();
    const plain = copy(d);
    for (const x of plain.devices) delete x.redundancy;
    const before = view(d);
    const { project } = sideBySide(before, d);
    expect(before).toEqual(view(d));
    const said = (p: typeof project) => flowsOf(p).map((f) => [f.message.id, f.publisher, f.receiver, f.buses]);
    expect(said(project)).toEqual(said(view(plain)));
    expect(sideBySide(before, plain).project).toBe(before);
  });
  it('shows each source of a selected LRU, also the one that is cut off', () => {
    const { d } = cut();
    render(<WithView design={d}>{(v) => <Topology instances={v} param="FCC-2" />}</WithView>);
    expect(screen.getByText(/^FCC-2 reads/).textContent).toBe('FCC-2 reads AirData_Status from ADC-L (on CAN-A) and ADC-C (not delivered).');
    const wide = [...document.querySelectorAll('path[data-bus]')].filter((x) => x.getAttribute('stroke-width') === '5').map((x) => x.getAttribute('data-bus'));
    expect(wide).toEqual(['CAN-A', 'CAN-A']);
    expect(document.querySelector<SVGPathElement>('[data-flow="ADC-C to FCC-2"]')!.style.strokeWidth).toBe('4');
    expect(document.querySelector<SVGPathElement>('[data-flow="ADC-C to FCC-3"]')!.style.strokeWidth).toBe('2');
    expect(flowsOf(view(d)).filter(isOpen)).toHaveLength(2);
    const roles = within(screen.getByRole('region', { name: 'Published and subscribed by device' }));
    expect(roles.getAllByRole('link', { name: /at FCC-2 on Routing$/ }).map((x) => x.textContent)).toEqual(['ADC-L.AirData_Status', 'ADC-C.AirData_Status']);
  });
});

describe('Buses with several instances of a definition', () => {
  const s = threeAdcs({ shared: true });
  let now: InstanceDesign;
  const open = (d: InstanceDesign) => render(<WithView design={d} seen={(x) => { now = x; }}>{(v) => <Buses instances={v} param="CAN-A" />}</WithView>);
  it('has a row for each, with its publisher and ID', () => {
    open(s.d);
    const rows = s.messages.map((id) => screen.getByText(id).closest('tr')!.textContent);
    expect(rows.map((x) => x!.includes('AirData_Status'))).toEqual([true, true, true]);
    expect(['L', 'C', 'R'].map((x, i) => rows[i]!.includes(`ADC-${x}`))).toEqual([true, true, true]);
  });
  it('offers addresses of their own, and sets them in one edit', () => {
    open(s.d);
    fireEvent.click(screen.getByRole('button', { name: /^Set 2 / }));
    expect(now.realizations.map((r) => effective(now, r, r.frames[0], 'address').value)).toEqual(['0x18F', '0x190', '0x191']);
    expect(screen.queryByRole('table', { name: /^Messages with one/ })).toBeNull();
    expect(screen.getByText(/^ADC-C\.AirData_Status and ADC-R\.AirData_Status have a/)).toBeTruthy();
  });
  it('only explains it where the interface does not permit it', () => {
    open(threeAdcs({ shared: true, configurable: [] }).d);
    expect(screen.getAllByText(/does not let an LRU set its own/)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /^Set \d/ })).toBeNull();
  });
});

describe('a project without a second instance', () => {
  it('looks the same with its records as without', () => {
    const d = toInstances(sampleDesign());
    const html = (Screen: typeof Topology | typeof Buses | typeof Routing, given: boolean) => {
      const { container } = render(<WithView design={d}>{(v) => <Screen {...(given ? { instances: v } : {})} />}</WithView>);
      const text = container.innerHTML.replace(/_r_\w+_|r\w+-(arrow|flow|show|alt)/g, '');
      cleanup();
      return text;
    };
    for (const Screen of [Topology, Buses, Routing]) expect(html(Screen, true)).toBe(html(Screen, false));
    const p = view(d);
    const groups = arrangeMessages(matrixRows(p), '', 'none');
    expect(withFamilies(groups, membersOf(d), []).flatMap((g) => g.entries)).toEqual(p.messages.map((message) => ({ message })));
  });
});
