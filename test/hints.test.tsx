import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Hint } from '../src/webview/components/Hint';
import { busBounds } from '../src/webview/lib/busBound';
import { addBus, setBusDraft, setBusSetting } from '../src/webview/lib/busEdit';
import { busLoad } from '../src/webview/lib/busLoad';
import { runChecks } from '../src/webview/lib/checks';
import { generateHeader } from '../src/webview/lib/codegen';
import { boundsProblems } from '../src/webview/lib/encoding';
import { frameProblem } from '../src/webview/lib/frames';
import { HINTS, settingHint } from '../src/webview/lib/hints';
import { defaultsOf, protocolNames, settingHelp, valueOf, withBusTypes, type Affects } from '../src/webview/lib/protocols';
import { saveBusType } from '../src/webview/lib/busTypes';
import { busByName } from '../src/webview/lib/routing';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { BusType, Frame, Project } from '../src/webview/model/types';
import { Connections } from '../src/webview/screens/Connections';

/** Every setting that any protocol declares, and those the example adds. */
const settings = protocolNames().flatMap((protocol) => {
  const d = valueOf(defaultsOf(protocol));
  const labels = [...(d?.settings ?? []), ...(d?.alsoKept ?? [])].map((x) => x.label);
  const inExample = sampleProject().buses.filter((b) => b.protocol === protocol).flatMap((b) => b.settings.map(([l]) => l));
  return [...new Set([...labels, ...inExample])].map((label) => ({ protocol, label }));
});

/** Another value that can be read, for each setting. */
const OTHER: Record<string, Record<string, string>> = {
  CAN: { 'Bit rate': '250 kbit/s', 'Identifier length': '29-bit', Variant: 'Other', 'Sample point': '60%', Termination: 'None', 'Load limit': '0.001%' },
  'CAN FD': { 'Bit rate': '250 kbit/s', 'Data bit rate': '4 Mbit/s', 'Identifier length': '29-bit', 'Frame format': 'Bosch', 'Sample point': '60%', 'Data sample point': '60%', Termination: 'None', 'Load limit': '0.001%' },
  FlexRay: { 'Bit rate': '5 Mbit/s', 'Cycle time': '10 ms', 'Static slots': '11', 'Static slot length': '60 µs', 'Payload length': '8 words', Channels: 'B', 'Load limit': '0.001%' },
  'ARINC 429': { Speed: 'Low', Transmitter: 'DCU', Receivers: '9 of 20', Parity: 'Even', 'Minimum word gap': '40 bit times', 'Load limit': '0.001%' },
  Ethernet: { Speed: '10BASE-T', Duplex: 'Half', Transport: 'UDP over IPv6', VLAN: '802.1Q', MTU: '1400 bytes', 'Load limit': '0.000001%' },
  'RS-422': { 'Baud rate': '9600', 'Data bits': '7', Parity: 'Even', 'Stop bits': '2', Duplex: 'Half', 'Load limit': '0.001%' },
};

/** The ID of the frame on the bus, and those tried for the edge of what is allowed. */
const ADDRESSES: Record<string, string[]> = { 'ARINC 429': ['0206'], FlexRay: ['12, 0/1, A', '12, 0/1, B'] };
const addressesOn = (protocol: string) => ADDRESSES[protocol] ?? ['0x18F', '0x900'];

/** The example with one bus of the protocol that carries one frame, whose settings are the usual ones. */
function withTraffic(protocol: string, sample = sampleProject()): { p: Project; bus: string } {
  const base = sample.buses.some((b) => b.protocol === protocol) ? sample : addBus(sample, 'NEW-1', protocol);
  const bus = base.buses.find((b) => b.protocol === protocol)!;
  const r = base.realizations.find((x) => x.bus === bus.name && !x.example && x.frames.length) ?? base.realizations.find((x) => !x.example && x.frames.length)!;
  const word = protocol === 'ARINC 429';
  const frame: Frame = { id: 'F', rateHz: 10, address: addressesOn(protocol)[0], ...(word ? { label: '206' } : {}), payloadBytes: word ? 4 : 8 };
  return { bus: bus.name, p: { ...base, realizations: [...base.realizations.filter((x) => x.bus !== bus.name && x.id !== r.id), { ...r, bus: bus.name, frames: [frame] }] } };
}

/** What the calculations say about a bus, by the part of the tool that says it. */
function answers(p: Project, name: string) {
  const bus = busByName(p, name)!;
  // Frames at the edge of what each protocol allows: one that has just stopped fitting is no longer generated.
  const probes = [0, 8, 9, 24, 64, 1372, 1452, 1472].flatMap((payloadBytes) => addressesOn(bus.protocol).map((address): Frame => ({ id: 'x', rateHz: 1, payloadBytes, address })));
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
    const help = settingHelp(protocol, label);
    expect(help, `Add help to ${label} in lib/protocols`).toBeDefined();
    expect(help!.text.length).toBeGreaterThan(20);
    expect(help!.changes.length).toBeGreaterThan(5);
  });

  it('covers every protocol a bus can be made with, and the two whose links have no settings of their own', () => {
    expect(protocolNames().filter((x) => !settings.some((s) => s.protocol === x))).toEqual(['Discrete', 'Analog']);
  });

  it.each(settings)('$protocol: what the hint says $label changes is what it changes', ({ protocol, label }) => {
    const { p, bus } = withTraffic(protocol);
    const before = answers(p, bus);
    const other = OTHER[protocol]?.[label];
    expect(other, `Add another value of ${label} to OTHER`).toBeDefined();
    const after = answers(setBusSetting(p, bus, label, other), bus);
    const { affects, changes } = settingHelp(protocol, label)!;
    const says = (x: Affects) => affects.includes(x);
    expect({ load: after.load !== before.load, timing: after.timing !== before.timing, code: after.code !== before.code })
      .toEqual({ load: says('load'), timing: says('timing'), code: says('code') });
    if (!affects.length) {
      expect(after).toEqual(before);
      expect(changes).toMatch(/^Nothing\./);
    } else expect(changes).not.toMatch(/^Nothing/);
    if (label === 'Load limit') expect(after.checks).not.toBe(before.checks);
  });

  it('FlexRay load counts slots, and its bit rate matters only when a frame no longer fits, as the hints say', () => {
    const { p, bus } = withTraffic('FlexRay');
    const load = (...changes: [string, string][]) => {
      const q = changes.reduce((x, [l, v]) => setBusSetting(x, bus, l, v), p);
      return busLoad(q, busByName(q, bus)!);
    };
    expect(load(['Static slots', '30']).pct).toBeCloseTo(2 * load().pct);
    expect(load(['Bit rate', '5 Mbit/s']).unassessed).toMatch(/too short/);
    const slower = load(['Payload length', '4 words'], ['Bit rate', '5 Mbit/s']);
    expect([slower.unassessed, slower.pct]).toEqual([undefined, load().pct]);
  });

  it('Draft changes no figure, check or header, as its hint says', () => {
    const { p, bus } = withTraffic('CAN');
    expect(answers(setBusDraft(p, bus, true), bus)).toEqual(answers(setBusDraft(p, bus, false), bus));
  });

  it('answers for a setting that came with the data', () => {
    expect(settingHint('CAN', 'Cable colour')).toMatchObject({ title: 'Cable colour', changes: 'Load and timing do not use it.' });
  });

  it.each(protocolNames().filter((x) => valueOf(defaultsOf(x))))('shows a hint beside Draft and every setting of a %s bus', (protocol) => {
    const { p, bus } = withTraffic(protocol);
    render(<ProjectProvider initial={p}><Connections param={bus} /></ProjectProvider>);
    for (const label of ['Provisional', 'Bus loading', ...busByName(p, bus)!.settings.map(([l]) => l)]) expect(screen.getByRole('button', { name: `About ${label}` })).toBeTruthy();
  });
});

describe('settings of a bus type the project defines', () => {
  const full: BusType = {
    name: 'House bus', base: 'shared', settings: [{ name: 'Bit rate', value: '1 Mbit/s' }, { name: 'Load limit', value: '40%' }, { name: 'Round', unit: 'ms', value: '5' }],
    overheadBits: 72, bitsPerByte: 8, maxPayloadBytes: 64, address: { kind: 'number' }, color: '#c792ea', fill: '#3a3044',
  };
  const { overheadBits: _o, ...gap } = full;
  const types: [string, BusType][] = [['shared', full], ['with something left open', gap], ['time-triggered', { ...full, base: 'time-triggered' }], ['that follows CAN', { ...full, base: 'CAN' }]];
  const other: Record<string, string> = { ...OTHER.CAN, 'Bit rate': '500 kbit/s', Round: '9 ms' };
  it.each(types)('change what their hints say, for a type %s', (_what, t) => {
    const sample = saveBusType(sampleProject(), t);
    withBusTypes(sample.busTypes, () => {
      const { p, bus } = withTraffic(t.name, sample);
      const before = answers(p, bus);
      for (const [label] of busByName(p, bus)!.settings) {
        const help = settingHelp(t.name, label)!;
        const after = answers(setBusSetting(p, bus, label, other[label]), bus);
        expect({ label, load: after.load !== before.load, timing: after.timing !== before.timing, code: after.code !== before.code })
          .toEqual({ label, load: help.affects.includes('load'), timing: help.affects.includes('timing'), code: help.affects.includes('code') });
        if (!help.affects.length) expect(help.changes).toMatch(/^Nothing\./);
      }
    });
  });
  it('are said to have no description when the type gives none', () => {
    withBusTypes([full], () => expect(settingHint('House bus', 'Round').text).toBe('The bus type House bus does not describe this setting.'));
  });
});

describe('the limit under the load bar', () => {
  it.each([[1, true, false], [50, false, false], [80, false, false], [100, false, true]])('is written under its mark at %i%%', (limit, hidesStart, hidesEnd) => {
    render(<ProjectProvider initial={setBusSetting(sampleProject(), 'CAN-A', 'Load limit', `${limit}%`)}><Connections param="CAN-A" /></ProjectProvider>);
    const label = screen.getByText(`limit ${limit}%`);
    const mark = screen.getByRole('img', { name: /^Bus load/ }).lastElementChild as HTMLElement;
    expect(mark.style.left).toBe(`${limit}%`);
    expect(label.style.left).toBe(`clamp(2.7em, ${limit}%, 100% - 2.7em)`);
    const [start, , end] = [...label.parentElement!.children] as HTMLElement[];
    expect([start.style.visibility === 'hidden', end.style.visibility === 'hidden']).toEqual([hidesStart, hidesEnd]);
  });
});

describe('the hint button', () => {
  const button = () => screen.getByRole('button', { name: 'About Provisional' });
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
    render(<ProjectProvider initial={sampleProject()}><Connections param="CAN-A" /></ProjectProvider>);
    const box = screen.getByRole('checkbox', { name: 'Provisional' }) as HTMLInputElement;
    fireEvent.click(button());
    expect(box.checked).toBe(false);
    expect(within(box.closest('label')!).queryByRole('button')).toBeNull();
  });
});
