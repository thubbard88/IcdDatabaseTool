import { carriesFrames } from '../src/webview/lib/framing';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named, stored } from '../src/storage/names';
import { designOf } from '../src/storage/migrate';
import { busBounds } from '../src/webview/lib/busBound';
import { fieldOf, natureOf, pendingItems } from '../src/webview/lib/changes';
import { boundsProblems } from '../src/webview/lib/encoding';
import { draftOf, editFrame, effectOf, priorityMeaning } from '../src/webview/lib/frameSettings';
import { setFrameAddress } from '../src/webview/lib/frames';
import { busByName } from '../src/webview/lib/routing';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { Messages } from '../src/webview/screens/Messages';

const F = 'ICD-PHY-0303-F1';
const WITH_LAYOUT = 'ICD-PHY-0301-F1';
const start = (): Project => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)) }; };
const frame = (p: Project, id: string) => p.realizations.flatMap((r) => r.frames).find((f) => f.id === id)!;
const realization = (p: Project, id: string) => p.realizations.find((r) => r.frames.some((f) => f.id === id))!;
const edit = (p: Project, id: string, change: object) => editFrame(p, id, { ...draftOf(frame(p, id)), ...change });
const ms = (p: Project, id: string) => { const b = busBounds(p, busByName(p, realization(p, id).bus)!).get(id)!; return b.status === 'overload' ? undefined : b.ms; };
/** Every frame on CAN-A has a place, by an ID or by a priority that stands in for one, so its delays are estimated by that order. */
function ranked(): Project {
  let p = start();
  ['ICD-PHY-0303-F1', 'ICD-PHY-0304-F1', 'ICD-PHY-0305-F1', 'ICD-PHY-0306-F1'].forEach((id, i) => { p = edit(p, id, { priority: String(i + 1) }).project; });
  return { ...p, committed: designOf(stored(p)) };
}

let now: ReturnType<typeof useProject>;
function Spy() {
  now = useProject();
  return null;
}
const open = (p: Project, id: string) => {
  const r = realization(p, id);
  render(<ProjectProvider initial={p}><Spy /><Messages param={r.messageId} target={{ realization: r.id, frame: id }} /></ProjectProvider>);
};
const settings = () => within(screen.getByRole('form', { name: 'Frame settings' }));
const type = (label: string, value: string) => fireEvent.change(settings().getByLabelText(label), { target: { value } });

describe('frame settings on the screen', () => {
  it('sets name, priority, jitter and payload as one step, keeps them through a save, and lists them as changes', () => {
    open(ranked(), F);
    type('Short name', 'Rates');
    type('Priority', '0x20');
    type('Jitter, ms', '1.5');
    type('Payload, bytes', '6');
    expect(now.edits).toBe(0);
    expect(now.dirty).toBe(false);
    fireEvent.click(settings().getByRole('button', { name: 'Apply' }));
    expect(now.edits).toBe(1);
    expect(settings().getByText('Applied.')).toBeTruthy();
    const p = named(fromFiles(toFiles(now.project)));
    expect(frame(p, F)).toMatchObject({ label: 'Rates', priority: 32, jitterMs: 1.5, payloadBytes: 6 });
    const [item] = pendingItems(p);
    expect(item.changes.map((c) => fieldOf(c).split(' › ').at(-1)).sort()).toEqual(['jitterMs', 'label', 'payloadBytes', 'priority']);
    expect(item.changes.filter((c) => /jitterMs|priority/.test(c.path.at(-1)!)).map(natureOf)).toEqual(['Rate and timing', 'Rate and timing']);
    act(() => now.undo());
    expect((settings().getByLabelText('Priority') as HTMLInputElement).value).toBe('1');
    expect(settings().queryByText('Applied.')).toBeNull();
  });

  it('shows what the change does to the delays before it is applied', () => {
    const p = ranked();
    open(p, F);
    type('Priority', '9');
    const after = edit(p, F, { priority: '9' }).project;
    const effect = within(settings().getByRole('group', { name: 'Effect of the change' }));
    const row = effect.getByRole('rowheader', { name: /AirData_Rates/ }).closest('tr')!;
    expect(row.textContent).toContain(`${ms(p, F)!.toFixed(2)} ms`);
    expect(row.textContent).toContain(`${ms(after, F)!.toFixed(2)} ms, estimated, longer`);
    // The frames it used to go before are quicker now.
    expect(effect.getByRole('rowheader', { name: /FCC_ModeCmd/ }).closest('tr')!.textContent).toContain('shorter');
    expect(now.project).toBe(p);
  });

  it('does not offer a priority where the frame ID or the protocol decides', () => {
    open(start(), WITH_LAYOUT);
    expect(settings().queryByLabelText('Priority')).toBeNull();
    expect(settings().getByText('Set by frame ID 0x18F')).toBeTruthy();
  });

  it('offers only jitter for an ARINC 429 word', () => {
    open(start(), 'ICD-PHY-0302-F2');
    expect(settings().getAllByRole('textbox').map((x) => x.getAttribute('aria-describedby')!.replace(/^.*(jitter)$/, '$1'))).toEqual(['jitter']);
    expect(settings().getByText(/ARINC 429 has no priority/)).toBeTruthy();
    type('Jitter, ms', '2');
    expect(settings().getByText(/no proven figure.*does not count jitter/)).toBeTruthy();
  });

  it('refuses a payload the layout does not fit in', () => {
    open(start(), WITH_LAYOUT);
    type('Payload, bytes', '4');
    expect(settings().getByText(/past the 32 bits of the layout/)).toBeTruthy();
    expect((settings().getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('the rules', () => {
  it('hold the payload to what the bus carries', () => {
    expect(edit(start(), F, { payload: '9' }).problems.payload).toMatch(/Classic CAN carries at most 8/);
    expect(edit(start(), 'ICD-PHY-0307-F1', { payload: '1473' }).problems.payload).toMatch(/at most 1472/);
    for (const bad of ['', '-1', '2.5', 'x']) expect(edit(start(), F, { payload: bad }).problems.payload).toMatch(/whole number/);
  });

  it('take the limit from the bus settings, and say when they cannot be read', () => {
    const set = (label: string, value: string, protocol: string): Project => { const p = start(); return { ...p, buses: p.buses.map((b) => (b.protocol === protocol ? { ...b, settings: [...b.settings.filter(([k]) => k !== label), [label, value]] } : b)) }; };
    expect(edit(set('Transport', 'UDP over IPv6', 'Ethernet'), 'ICD-PHY-0307-F1', { payload: '1453' }).problems.payload).toMatch(/at most 1452/);
    expect(edit(set('Variant', 'CAN FD', 'CAN'), F, { payload: '16' }).problems).toEqual({});
    open(set('Variant', 'something', 'CAN'), F);
    expect(settings().getByText(/largest payload on CAN-A is not known, because Variant cannot be read/)).toBeTruthy();
  });

  it('keep layout, payload and generated code in agreement', () => {
    const p = start();
    const eth = realization(p, 'EXAMPLE-ETH-F1');
    const e = edit(p, 'EXAMPLE-ETH-F1', { payload: '32' });
    const f = frame(e.project, 'EXAMPLE-ETH-F1');
    expect([f.payloadBytes, f.layout!.total, f.code!.bytes, e.layout]).toEqual([32, 32, 32, { from: 192, to: 256 }]);
    expect(f.layout!.fields).toEqual(eth.frames[0].layout!.fields);
    expect(boundsProblems(busByName(p, eth.bus)!, f)).toEqual([]);
  });

  it('hold priority to one whole number in range, and never let it contradict the ID', () => {
    expect(edit(start(), F, { priority: '2048' }).problems.priority).toMatch(/0 to 2047/);
    expect(edit(start(), F, { priority: 'high' }).problems.priority).toMatch(/whole number/);
    expect(edit(start(), WITH_LAYOUT, { priority: '3' }).problems.priority).toMatch(/frame ID already sets/);
    const p = edit(start(), F, { priority: '3' }).project;
    expect(frame(setFrameAddress(p, F, '0x120'), F)).toMatchObject({ address: '0x120' });
    expect(frame(setFrameAddress(p, F, '0x120'), F).priority).toBeUndefined();
  });

  it('refuse a negative jitter and clear a blank one', () => {
    expect(edit(start(), F, { jitter: '-1' }).problems.jitter).toBeTruthy();
    const p = edit(start(), F, { jitter: '.5' }).project;
    expect(frame(p, F).jitterMs).toBe(0.5);
    expect('jitterMs' in frame(edit(p, F, { jitter: '' }).project, F)).toBe(false);
  });

  it('say which signals go over their limit, and which no longer do', () => {
    const p = ranked();
    const next = edit(p, WITH_LAYOUT, { jitter: '200' }).project;
    const r = realization(p, WITH_LAYOUT);
    const there = effectOf(p, next, r, WITH_LAYOUT)!;
    expect(there.late.length).toBeGreaterThan(0);
    expect(effectOf(next, p, r, WITH_LAYOUT)!.cured).toEqual(there.late);
  });

  it('explain priority on every protocol', () => {
    const p = start();
    const words = p.buses.filter(carriesFrames).map((b) => priorityMeaning(b, { id: 'x', rateHz: 1 }));
    expect(new Set(words).size).toBe(4);
  });
});
