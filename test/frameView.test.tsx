import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { navigate, parseHash } from '../src/webview/lib/router';
import type { Target } from '../src/core/places';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Layout, Project } from '../src/core/model/types';

const AIR = 'ICD-MSG-0142';
let now: Project;
let depth: { dirty: boolean; edits: number };
function Spy() {
  const { project, dirty, edits } = useProject();
  now = project;
  depth = { dirty, edits };
  return null;
}
const open = (target?: Target, change: (p: Project) => Project = (p) => p, param: string | undefined = AIR) => {
  navigate('messages', param, target);
  const start = change(sampleProject());
  render(<ProjectProvider initial={start}><Spy /><Shell /></ProjectProvider>);
  return start;
};
const editLayout = (change: (l: Layout) => Layout) => (p: Project): Project => ({
  ...p, realizations: p.realizations.map((r) => (r.id === 'ICD-PHY-0301' ? { ...r, frames: r.frames.map((f) => ({ ...f, layout: change(f.layout!) })) } : r)),
});

const map = () => screen.getByRole('group', { name: 'Payload map' });
const seg = (name: RegExp) => within(map()).getByRole('button', { name });
const row = (name: RegExp) => within(screen.getByRole('group', { name: 'Fields' })).getByRole('button', { name });
const inspector = () => screen.getByRole('region', { name: 'Field inspector' });
const fact = (label: string) => within(inspector()).getByText(label, { selector: 'dt' }).nextElementSibling!.textContent;
const pressed = () => within(map()).queryAllByRole('button', { pressed: true }).map((b) => b.getAttribute('aria-label'));
const bus = (name: string) => fireEvent.click(within(screen.getByRole('group', { name: 'Frames by bus' })).getByRole('button', { name }));
const compare = () => within(inspector()).getByRole('button', { name: 'Compare timing' }) as HTMLButtonElement;

afterEach(() => navigate('messages'));

describe('frame layout: one selection', () => {
  it('SAT from B5, from B6 and from the table is the same bits 42–51, with nothing to save or undo', () => {
    const start = open();
    const check = () => {
      expect(fact('Position')).toBe('bits 42–51');
      expect(pressed()).toHaveLength(2);
      expect(row(/Static Air Temp/).getAttribute('aria-pressed')).toBe('true');
    };
    fireEvent.click(seg(/Static Air Temp\], bits 42–47 of bits 42–51/));
    check();
    fireEvent.click(row(/\[Mach\]/));
    expect(fact('Position')).toBe('bits 32–41');
    fireEvent.click(seg(/Static Air Temp\], bits 48–51 of/));
    check();
    fireEvent.click(row(/\[Mach\]/));
    fireEvent.click(row(/Static Air Temp/));
    check();
    fireEvent.click(screen.getByRole('button', { name: 'LSB first' }));
    check();
    expect(within(map()).getAllByRole('button').map((b) => b.getAttribute('data-cell')).slice(-2)).toEqual(['7:56', '7:60']);
    fireEvent.click(screen.getByRole('button', { name: 'MSB first' }));
    check();
    expect(now).toBe(start);
    expect(depth).toEqual({ dirty: false, edits: 0 });
  });

  it('shows the encoding beside what the signal needs', () => {
    open();
    fireEvent.click(row(/Static Air Temp/));
    expect(fact('Width')).toBe('10 bits');
    expect(fact('Raw type')).toBe('u16');
    expect(fact('Signedness')).toBe('Unsigned');
    expect(fact('Scale')).toBe('0.25 °C/count');
    expect(fact('Offset')).toBe('−100 °C');
    expect(fact('Can hold')).toBe('−100 to 155.75 °C');
    expect(fact('Required range')).toBe('−100 to 60 °C');
    expect(fact('Required resolution')).toBe('0.25 °C');
    expect(fact('Required rate')).toBe('5 Hz');
    expect(fact('Actual rate')).toBe('50 Hz');
    expect([fact('Specified delay'), fact('End-to-end limit')]).toEqual(['200 ms', '400 ms']);
    expect(fact('Used when invalid or lost')).toBe('Unknown');
  });

  it('selects nothing until asked, and heads the map with the frame facts', () => {
    open();
    expect(pressed()).toEqual([]);
    expect(within(inspector()).getByText(/Nothing selected/)).toBeTruthy();
    expect(screen.getByLabelText('Frame', { selector: 'dl' }).textContent).toBe('MessageAirData_StatusBusCAN-AFrame ID0x18FRate50 HzPayload8 bytesEncodingBits counted from 0. Byte order: Unknown');
    expect(screen.getByText('59 of 64 bits assigned · 5 spare')).toBeTruthy();
  });

  it('lists fields and the spare run in order of position', () => {
    open();
    const names = [...screen.getByRole('group', { name: 'Fields' }).querySelectorAll('tbody tr')].map((r) => [...r.children].slice(0, 3).map((c) => c.textContent));
    expect(names.slice(-4)).toEqual([['[Air Data Valid]', '52', '1'], ['[Source Select]', '53', '2'], ['Spare', '55', '5'], ['RollingCounter (protocol)', '60', '4']]);
  });

  it('a one-bit flag', () => {
    open();
    fireEvent.click(seg(/Air Data Valid\], bit 52$/));
    expect(fact('Position')).toBe('bit 52');
    expect(fact('Width')).toBe('1 bit');
    expect(fact('Scale')).toBe('Boolean');
  });

  it('a spare run crossing bytes is one selection, with no timing to compare', () => {
    open();
    fireEvent.click(seg(/Spare, bit 55 of bits 55–59/));
    expect(pressed()).toEqual(['Spare, bit 55 of bits 55–59', 'Spare, bits 56–59 of bits 55–59']);
    expect(fact('Position')).toBe('bits 55–59');
    expect(row(/Spare/).getAttribute('aria-pressed')).toBe('true');
    expect(compare().disabled).toBe(true);
    expect(within(inspector()).getByText(/Spare bits carry no signal/)).toBeTruthy();
  });

  it('enum values include the reserved one and its handling', () => {
    open();
    fireEvent.click(row(/Source Select/));
    const items = within(within(inspector()).getByRole('list', { name: /Values of/ })).getAllByRole('listitem').map((x) => x.textContent);
    expect(items).toHaveLength(4);
    expect(items[0]).toMatch(/^0 ADC1/);
    expect(items[3]).toBe('3 Reserved Receiver treats it as invalid');
  });

  it('numbers an ARINC 429 word from one', () => {
    open();
    bus('A429-TX3');
    fireEvent.click(row(/Calibrated Airspeed/));
    expect(fact('Position')).toBe('bits 11–28');
    expect(fact('Bits read by software')).toBe('bits 11–29');
    fireEvent.click(seg(/^Label/));
    expect(fact('Position')).toBe('bits 1–8');
    expect(within(inspector()).getByText(/belongs to the protocol/)).toBeTruthy();
  });

  it('each signal packed in one field can be inspected', () => {
    open();
    bus('RS422-M1 (example)');
    expect(screen.queryByRole('group', { name: 'Bit display order' })).toBeNull();
    fireEvent.click(seg(/Air Data Valid\] \+/));
    expect(within(inspector()).getByText(/several signals. Choose one first/)).toBeTruthy();
    fireEvent.click(within(inspector()).getByRole('button', { name: '[Source Select]' }));
    expect(fact('Bits read by software')).toBe('bits 97–98');
    expect(within(inspector()).getByText(/only an example/)).toBeTruthy();
  });

  it('marks overlap and overflow in words, and reaches both overlapping fields from the map', () => {
    open(undefined, editLayout((l) => ({ ...l, fields: l.fields.map((f) => (f.tag === 'VLD' ? { ...f, start: 51 } : f.tag === 'CTR' ? { ...f, len: 6 } : f)) })));
    expect(screen.getByText('58 of 64 bits assigned · 6 spare')).toBeTruthy();
    expect(screen.getByText('1 bit overlapping')).toBeTruthy();
    expect(screen.getByText('2 bits outside the frame')).toBeTruthy();
    const both = seg(/^Overlap of/);
    fireEvent.click(both);
    expect(within(inspector()).getByRole('heading').textContent).toBe('[Static Air Temp]');
    fireEvent.click(seg(/^Overlap of/));
    expect(within(inspector()).getByRole('heading').textContent).toBe('[Air Data Valid]');
    expect(screen.getByText('Overlaps [Static Air Temp]')).toBeTruthy();
    expect(screen.getByText('Outside the frame')).toBeTruthy();
  });

  it('works from the keyboard, with one Tab stop in the map', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'LSB first' }));
    const stops = () => within(map()).getAllByRole('button').filter((b) => b.tabIndex === 0);
    expect(stops()).toHaveLength(1);
    const focus = () => document.activeElement!.getAttribute('aria-label') ?? '';
    seg(/Mach\], bits 40–41 of/).focus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(focus()).toMatch(/Static Air Temp\], bits 42–47/);
    expect(fact('Position')).toBe('bits 42–51');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(focus()).toMatch(/Source Select/);
    expect(stops()).toEqual([document.activeElement]);
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(fact('Position')).toBe('bits 60–63');
    row(/RollingCounter/).focus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(row(/Spare/));
    expect(fact('Position')).toBe('bits 55–59');
  });
});

describe('frame layout: links in and out', () => {
  const sat = { realization: 'ICD-PHY-0301', frame: 'ICD-PHY-0301-F1', field: 'SAT', signal: 'ICD-SIG-0618' };

  it('opens and focuses the field a link names', () => {
    open(sat);
    expect(fact('Position')).toBe('bits 42–51');
    expect(document.activeElement!.getAttribute('aria-label')).toMatch(/Static Air Temp/);
  });

  it('says a deleted field is gone, selects nothing, and offers those that remain', () => {
    open(sat, editLayout((l) => ({ ...l, fields: l.fields.filter((f) => f.tag !== 'SAT') })));
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(/^Field SAT is no longer in ICD-PHY-0301-F1\./);
    expect(document.activeElement).toBe(alert);
    expect(pressed()).toEqual([]);
    fireEvent.click(within(alert).getByRole('button', { name: '[Mach], bits 32–41' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(fact('Position')).toBe('bits 32–41');
    expect(document.activeElement!.getAttribute('aria-label')).toMatch(/Mach/);
  });

  it('says a deleted realization or message is gone instead of opening the first', () => {
    open({ realization: 'ICD-PHY-0999' });
    expect(screen.getByRole('alert').textContent).toMatch(/no longer on a bus as ICD-PHY-0999/);
    expect(screen.queryByRole('group', { name: 'Payload map' })).toBeNull();
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'AirData_Status on A429-TX3 (ICD-PHY-0302)' }));
    expect(screen.getByText('Bits 32–1')).toBeTruthy();
  });

  it('says a deleted message is gone', () => {
    open(undefined, undefined, 'ICD-MSG-0999');
    expect(screen.getByRole('alert').textContent).toMatch(/ICD-MSG-0999 is no longer in this project/);
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  });

  it('takes the signal and the chosen receiver to timing, keeping the finding', () => {
    open({ ...sat, finding: 'late:x' });
    expect(compare().disabled).toBe(true);
    expect(within(inspector()).getByText('Choose which receiver to compare.')).toBeTruthy();
    fireEvent.change(within(inspector()).getByRole('combobox', { name: 'Receiver' }), { target: { value: 'FCC-B' } });
    fireEvent.click(compare());
    expect(parseHash(window.location.hash)).toEqual({
      screen: 'timing', param: 'ICD-SIG-0618',
      target: { realization: 'ICD-PHY-0301', frame: 'ICD-PHY-0301-F1', signal: 'ICD-SIG-0618', receiver: 'FCC-B', finding: 'late:x' },
    });
  });

  it('a frame without a layout still offers its signal', () => {
    open({ realization: 'ICD-PHY-0302', frame: 'ICD-PHY-0302-F2' });
    expect(screen.getByText('No bit layout defined for this frame yet.')).toBeTruthy();
    fireEvent.click(row(/Baro Altitude/));
    expect(fact('Position')).toBe('Not placed in a layout');
    expect(fact('Raw type')).toBe('Unknown');
  });
});
