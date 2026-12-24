import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Hint } from '../src/webview/components/Hint';
import { busBounds } from '../src/webview/lib/busBound';
import { BUS_PROTOCOLS, setBusDraft, setBusSetting, type BusProtocol } from '../src/webview/lib/busEdit';
import { busLoad } from '../src/webview/lib/busLoad';
import { runChecks } from '../src/webview/lib/checks';
import { generateHeader } from '../src/webview/lib/codegen';
import { boundsProblems } from '../src/webview/lib/encoding';
import { frameProblem } from '../src/webview/lib/frames';
import { BUS_SETTING_HINTS, HINTS, settingHint, type Affects } from '../src/webview/lib/hints';
import { busByName } from '../src/webview/lib/routing';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Frame, Project } from '../src/webview/model/types';
import { Buses } from '../src/webview/screens/Buses';

const protocols = Object.keys(BUS_PROTOCOLS) as BusProtocol[];
/** Every setting a bus can be made with, and those the example adds. */
const settings = protocols.flatMap((protocol) => {
  const labels = [...BUS_PROTOCOLS[protocol].settings, ...sampleProject().buses.filter((b) => b.protocol === protocol).flatMap((b) => b.settings)].map(([l]) => l);
  return [...new Set(labels)].map((label) => ({ protocol, label }));
});

/** Another value that can be read, for each setting. */
const OTHER: Record<BusProtocol, Record<string, string>> = {
  CAN: { 'Bit rate': '250 kbit/s', 'Identifier length': '29-bit', Variant: 'CAN FD', 'Sample point': '60%', Termination: 'None', 'Load limit': '0.001%' },
  'ARINC 429': { Speed: 'Low', Transmitter: 'DCU', Receivers: '9 of 20', Parity: 'Even', 'Minimum word gap': '40 bit times', 'Load limit': '0.001%' },
  Ethernet: { Speed: '10BASE-T', Duplex: 'Half', Transport: 'UDP over IPv6', VLAN: '802.1Q', MTU: '1400 bytes', 'Load limit': '0.000001%' },
  'RS-422': { 'Baud rate': '9600', 'Data bits': '7', Parity: 'Even', 'Stop bits': '2', Duplex: 'Half', 'Load limit': '0.001%' },
};

/** The example with one bus of the protocol that carries one frame, whose settings are the usual ones. */
function withTraffic(protocol: BusProtocol): { p: Project; bus: string } {
  const base = sampleProject();
  const bus = base.buses.find((b) => b.protocol === protocol)!;
  const r = base.realizations.find((x) => x.bus === bus.name && !x.example && x.frames.length) ?? base.realizations.find((x) => !x.example && x.frames.length)!;
  const frame: Frame = { id: 'F', rateHz: 10, address: protocol === 'ARINC 429' ? '0206' : '0x18F', ...(protocol === 'ARINC 429' ? { label: '206' } : {}), payloadBytes: protocol === 'ARINC 429' ? 4 : 8 };
  return { bus: bus.name, p: { ...base, realizations: [...base.realizations.filter((x) => x.bus !== bus.name && x.id !== r.id), { ...r, bus: bus.name, frames: [frame] }] } };
}

/** What the calculations say about a bus, by the part of the tool that says it. */
function answers(p: Project, name: string) {
  const bus = busByName(p, name)!;
  // Frames at the edge of what each protocol allows: one that has just stopped fitting is no longer generated.
  const probes = [0, 8, 9, 64, 1372, 1452, 1472].flatMap((payloadBytes) => ['0x18F', '0x900'].map((address): Frame => ({ id: 'x', rateHz: 1, payloadBytes, address })));
  return {
    load: busLoad(p, bus).pct,
    timing: JSON.stringify([...busBounds(p, bus)]),
    code: JSON.stringify(probes.map((f) => [!!frameProblem(bus, f), boundsProblems(bus, f).length > 0])),
    checks: JSON.stringify(runChecks(p)),
    header: JSON.stringify(generateHeader(p, name, 'c', 'values')),
  };
}

describe('bus settings', () => {
  it.each(settings)('$protocol: $label has a hint', ({ protocol, label }) => {
    const known = BUS_SETTING_HINTS[protocol][label];
    expect(known, `Add ${label} to BUS_SETTING_HINTS in lib/hints.ts`).toBeDefined();
    expect(known.text.length).toBeGreaterThan(20);
  });

  it('has no hint for a setting that does not exist', () => {
    const all = settings.map((x) => `${x.protocol}/${x.label}`);
    expect(Object.entries(BUS_SETTING_HINTS).flatMap(([p, x]) => Object.keys(x).map((l) => `${p}/${l}`)).filter((x) => !all.includes(x))).toEqual([]);
  });

  it.each(settings)('$protocol: what the hint says $label changes is what it changes', ({ protocol, label }) => {
    const { p, bus } = withTraffic(protocol);
    const before = answers(p, bus);
    const after = answers(setBusSetting(p, bus, label, OTHER[protocol][label]), bus);
    const { affects, changes } = BUS_SETTING_HINTS[protocol][label];
    const says = (x: Affects) => affects.includes(x);
    expect({ load: after.load !== before.load, timing: after.timing !== before.timing, code: after.code !== before.code })
      .toEqual({ load: says('load'), timing: says('timing'), code: says('code') });
    if (!affects.length) {
      expect(after).toEqual(before);
      expect(changes).toMatch(/^Nothing\./);
    } else expect(changes).not.toMatch(/^Nothing/);
    if (label === 'Load limit') expect(after.checks).not.toBe(before.checks);
  });

  it('Draft changes no figure, check or header, as its hint says', () => {
    const { p, bus } = withTraffic('CAN');
    expect(answers(setBusDraft(p, bus, true), bus)).toEqual(answers(setBusDraft(p, bus, false), bus));
  });

  it('answers for a setting that came with the data', () => {
    expect(settingHint('CAN', 'Cable colour')).toMatchObject({ title: 'Cable colour', changes: 'Load and timing do not use it.' });
  });

  it.each(sampleProject().buses.filter((b) => b.settings.length).map((b) => b.name))('shows a hint beside Draft and every setting of %s', (name) => {
    const bus = sampleProject().buses.find((b) => b.name === name)!;
    render(<ProjectProvider initial={sampleProject()}><Buses param={name} /></ProjectProvider>);
    for (const label of ['Draft', 'Bus loading', ...bus.settings.map(([l]) => l)]) expect(screen.getByRole('button', { name: `About ${label}` })).toBeTruthy();
  });
});

describe('the hint button', () => {
  const button = () => screen.getByRole('button', { name: 'About Draft' });
  const text = () => document.getElementById(button().getAttribute('aria-describedby')!)!;

  it('describes its button before it is opened', () => {
    render(<Hint of={HINTS.draft} />);
    expect(text().hidden).toBe(true);
    expect(text().textContent).toContain(HINTS.draft.text);
    expect(text().textContent).toContain(HINTS.draft.changes);
  });

  it('opens and closes with a press, and closes with Escape without closing what is behind it', () => {
    const behind = vi.fn();
    render(<div onKeyDown={behind}><Hint of={HINTS.draft} /></div>);
    button().focus();
    fireEvent.click(button());
    expect(button().getAttribute('aria-expanded')).toBe('true');
    expect(text().hidden).toBe(false);
    fireEvent.keyDown(button(), { key: 'Escape' });
    expect(text().hidden).toBe(true);
    expect(document.activeElement).toBe(button());
    expect(behind).not.toHaveBeenCalled();
    fireEvent.keyDown(button(), { key: 'Escape' });
    expect(behind).toHaveBeenCalledTimes(1);
    fireEvent.click(button());
    fireEvent.click(button());
    expect(text().hidden).toBe(true);
  });

  it('closes when something else is pressed or gets the focus', () => {
    render(<><Hint of={HINTS.draft} /><button type="button">Other</button></>);
    fireEvent.click(button());
    fireEvent.pointerDown(screen.getByText('Other'));
    expect(text().hidden).toBe(true);
    button().focus();
    fireEvent.click(button());
    act(() => screen.getByText('Other').focus());
    expect(text().hidden).toBe(true);
  });

  it('leaves the setting it is about alone', () => {
    render(<ProjectProvider initial={sampleProject()}><Buses param="CAN-A" /></ProjectProvider>);
    const box = screen.getByRole('checkbox', { name: 'Draft' }) as HTMLInputElement;
    fireEvent.click(button());
    expect(box.checked).toBe(false);
    expect(within(box.closest('label')!).queryByRole('button')).toBeNull();
  });
});
