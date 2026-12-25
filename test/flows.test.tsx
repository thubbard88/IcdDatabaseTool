import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { editRecords } from '../src/webview/lib/editRecords';
import { edit } from '../src/webview/lib/instances/edit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { kept, opened } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { boundsWith, flowLines, flowsOf, isOpen, whyOpen } from '../src/webview/lib/flows';
import { navigate } from '../src/webview/lib/router';
import { publishersOf, receiversOn, busScreen } from '../src/webview/lib/routing';
import { topology } from '../src/webview/lib/topology';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

afterEach(cleanup);
let project: Project;
let edits = 0;
function Watch() {
  const s = useProject();
  project = s.project;
  edits = s.edits;
  return null;
}
const open = (hash: string, p: Project = sampleProject()) => {
  window.location.hash = hash;
  return render(<ProjectProvider initial={p}><Watch /><Shell /></ProjectProvider>);
};
const lines = (c: HTMLElement) => [...c.querySelectorAll('path[data-flow]')].map((x) => x.getAttribute('data-flow'));

/** The project of the report: DCU has a port on CAN-A only, and EICAS none there. */
const STATUS = 'ICD-MSG-0142';
const withDcu = (): Project => { const p = sampleProject(); return { ...p, roles: { ...p.roles, [STATUS]: { ...p.roles[STATUS], DCU: 'P' } } }; };

describe('flows', () => {
  it('agree with what the rest of the tool says is received', () => {
    const p = withDcu();
    for (const f of flowsOf(p)) if (!isOpen(f)) for (const bus of f.buses) expect(receiversOn(p, f.message, bus)).toContain(f.receiver);
    const p0 = sampleProject();
    for (const f of flowsOf(p0)) {
      if (publishersOf(p0, f.message).length !== 1) continue;
      expect(isOpen(f), `${f.message.name} to ${f.receiver}`).toBe(!p0.realizations.some((r) => r.messageId === f.message.id && !r.example && receiversOn(p0, f.message, r.bus).includes(f.receiver)));
    }
  });

  it('judge each publisher by itself', () => {
    const p = withDcu();
    const own = flowsOf(p).filter((f) => f.message.id === STATUS && f.receiver === 'EICAS');
    expect(own.map((f) => [f.publisher, isOpen(f)])).toEqual([['ADC-1', false], ['DCU', true]]);
    const why = whyOpen(p, own[1]);
    expect(why.status).not.toBe('Realized');
    expect(why.text).toBeTruthy();
  });

  it('name the fault on the bus the message is assigned to, not one of an unrelated port', () => {
    const p = sampleProject();
    const fcc = p.devices.find((d) => d.id === 'FCC-A')!;
    p.deviceTypes = [
      { id: 'T1', name: 'Sender', ports: [{ id: 'CAN1', protocol: 'CAN', variant: 'CAN 2.0', rates: [500000], direction: 'Bidirectional' }] },
      { id: 'T2', name: 'Computer', ports: [{ id: 'OUT', protocol: 'Discrete', direction: 'Transmit' }, { id: 'CAN1', protocol: 'CAN', variant: 'CAN 2.0', rates: [500000], direction: 'Bidirectional' }] },
    ];
    p.devices = p.devices.map((d) => (d.id === 'ADC-1' ? { ...d, typeId: 'T1', ports: [{ name: 'CAN1', portId: 'CAN1', bus: 'CAN-A' }] }
      : d.id === fcc.id ? { ...d, typeId: 'T2', ports: [{ name: 'OUT', portId: 'OUT', bus: 'DISC-J4' }, { name: 'CAN1', portId: 'CAN1', bus: 'CAN-A' }] } : d));
    const can = p.buses.find((b) => b.name === 'CAN-A')!;
    can.settings = can.settings.map(([k, v]) => [k, k === 'Variant' ? 'CAN FD' : v]);
    const f = flowsOf(p).find((x) => x.message.id === STATUS && x.receiver === 'FCC-A')!;
    expect(whyOpen(p, f)).toMatchObject({ status: 'Incompatible', text: expect.stringContaining('but CAN-A is CAN FD') });
  });

  it('are drawn one line to a pair of LRUs, inside the canvas and clear of the cards', () => {
    const p = { ...withDcu(), realizations: [] };
    const g = topology(p);
    const drawn = flowLines(g, flowsOf(p));
    expect(new Set(drawn.map((l) => `${l.from}/${l.to}`)).size).toBe(drawn.length);
    expect(drawn.flatMap((l) => l.flows)).toHaveLength(flowsOf(p).length);
    const b = boundsWith(g.bounds, drawn);
    for (const { label: l } of drawn) {
      expect(l.x).toBeGreaterThanOrEqual(b.x);
      expect(l.y).toBeGreaterThanOrEqual(b.y);
      expect(l.x + l.w).toBeLessThanOrEqual(b.x + b.w);
      expect(l.y + l.h).toBeLessThanOrEqual(b.y + b.h);
    }
    expect(boundsWith(g.bounds, [])).toEqual(g.bounds);
  });
});

describe('a role set on Routing', () => {
  // What is remembered between visits must not leak from one test to the next.
  beforeEach(() => navigate('topology'));

  it('shows on Topology without wiring anything', () => {
    // As the workbench opens it, with its records. A publisher is what the matrix sets (issue 307), so AirData_Status has none.
    const { project: unsent } = editRecords(named(opened(kept(sampleProject()))), (d) => edit(d, (next) => {
      const at = next.messages.findIndex((x) => x.id === 'ICD-MSG-0142');
      const { publisher: _p, output: _o, ...other } = next.messages[at];
      next.messages[at] = other;
      return [];
    }));
    const { container } = open('#/topology', unsent);
    const wiring = container.querySelectorAll('path[data-bus]').length;
    fireEvent.click(screen.getByRole('link', { name: 'Set roles on Routing' }));
    const before = project;
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: /^DCU no role AirData_Status/ }));
    expect(edits).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(edits).toBe(1);
    expect(project.devices).toBe(before.devices);
    expect(project.realizations).toBe(before.realizations);
    expect(screen.getByText(/DCU now publishes .*AirData_Status\./)).toBeTruthy();
    fireEvent.click(within(screen.getAllByRole('status').find((x) => /DCU now publishes/.test(x.textContent!))!).getByRole('link', { name: 'Show on Topology' }));

    // A receiver is made only where the wiring already delivers (#311), so the wiring is as it was.
    expect(container.querySelectorAll('path[data-bus]').length).toBe(wiring);
    const routes = within(screen.getByRole('region', { name: 'Routes of AirData_Status' }));
    const row = routes.getAllByRole('row').find((r) => /DCU\s*FCC-A/.test(r.textContent!))!;
    expect(row.className).toContain('selected');
    // And back to the very cell.
    fireEvent.click(within(row).getByRole('link', { name: 'AirData_Status at FCC-A on Routing' }));
    expect(screen.getByRole('heading', { name: 'AirData_Status at FCC-A' })).toBeTruthy();
    expect(edits).toBe(1);
  });

  it('is listed for the LRU even with the lines switched off', () => {
    const { container } = open('#/topology', withDcu());
    const roles = within(screen.getByRole('region', { name: 'Publishers and receivers by LRU' }));
    const row = roles.getAllByRole('row').find((r) => r.textContent!.startsWith('DCU'))!;
    expect(row.textContent).toMatch(/AirData_Status \(not delivered[^)]*EICAS\)/);
    expect(lines(container)).toContain('DCU to EICAS');
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    const box = screen.getByRole('checkbox', { name: /^Show messages that no wiring delivers yet/ });
    fireEvent.click(box);
    expect(lines(container)).toEqual([]);
    expect(row.textContent).toContain('AirData_Status');
    fireEvent.click(box);
    expect(lines(container)).toContain('DCU to EICAS');
  });

  it('is listed for one line when that is chosen', () => {
    open('#/topology', withDcu());
    fireEvent.click(screen.getByRole('button', { name: 'DCU to EICAS: AirData_Status not delivered' }));
    const heading = screen.getByRole('heading', { name: 'Not delivered from DCU to EICAS' });
    expect(heading.contains(document.activeElement)).toBe(true);
    expect(within(screen.getByRole('region', { name: 'Not delivered from DCU to EICAS' })).getAllByRole('row')).toHaveLength(2);
    expect(screen.getByText('EICAS already gets it from ADC-1.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'List every route not delivered' }));
    expect(screen.getByRole('heading', { name: 'On Routing, not delivered yet' })).toBeTruthy();
  });

  it('says so when a link names something that is not there', () => {
    open('#/topology/ICD-MSG-9999');
    expect(screen.getByRole('alert').textContent).toMatch(/^ICD-MSG-9999 is not an LRU, bus or message/);
  });
});

it('opens discrete and analog links on their own screens, not the first bus', () => {
  const p = sampleProject();
  expect(['DISC-J4', 'ANA-SPL', 'CAN-A'].map((b) => busScreen(p, b))).toEqual(['discretes', 'analog', 'buses']);
  open('#/topology');
  expect(screen.getAllByRole('link', { name: 'DISC-J4' })[0].getAttribute('href')).toBe('#/discretes/DISC-J4');
  expect(screen.getAllByRole('link', { name: 'ANA-SPL' })[0].getAttribute('href')).toBe('#/analog/ANA-SPL');
});
