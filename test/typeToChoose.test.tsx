// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TypeToChoose } from '../src/webview/components/TypeToChoose';
import { startingWith } from '../src/webview/lib/typed';

afterEach(cleanup);

const NAMES = ['[Baro Altitude]', '[Calibrated Airspeed]', '[Engine 1 Oil Pressure]', '[Engine 1 Oil Temperature]', '[Engine 2 Oil Pressure]', '[Air Data Valid]', '[Total Air Temp]', '[Vertical Speed]', '[Pitch Rate]'];
const found = (typed: string, names = NAMES) => startingWith(names, typed).map((i) => names[i]);

describe('what goes with the typed text', () => {
  it('goes by the start of the name, whatever its brackets and case', () => {
    expect(found('cal')).toEqual(['[Calibrated Airspeed]']);
    expect(found('[Cal')).toEqual(['[Calibrated Airspeed]']);
    expect(found('')).toEqual(NAMES);
  });
  it('puts names that start with it before names with a word that does', () => {
    expect(found('air')).toEqual(['[Air Data Valid]', '[Calibrated Airspeed]', '[Total Air Temp]']);
  });
  it('passes over the marks before a name in a long entry', () => {
    expect(found('p', ['[Baro Altitude] · float · ft', '[Pitch Angle] · float · deg'])).toEqual(['[Pitch Angle] · float · deg']);
    expect(found('pi', ['(“Roll”)', '… «Pitch»'])).toEqual(['… «Pitch»']);
  });
  it('starts with the name where every entry begins with one same word', () => {
    const ports = ['Port A429 to AHRS', 'Port AHRS 1'];
    expect(found('ah', ports)).toEqual(['Port AHRS 1', 'Port A429 to AHRS']);
    expect(found('port ah', ports)).toEqual(['Port AHRS 1', 'Port A429 to AHRS']);
    // A line that is not an entry does not break that.
    expect(startingWith(['Choose a port', ...ports], 'ah', (i) => i > 0)).toEqual([2, 1]);
  });
  it('takes the start of several words, and not the middle of one', () => {
    expect(found('eng 1 oil p')).toEqual(['[Engine 1 Oil Pressure]']);
    expect(found('ibrated')).toEqual([]);
  });
  it('finds IDs and the parts of names with underscores', () => {
    expect(found('0611', ['ICD-SIG-0611', 'ICD-SIG-0612'])).toEqual(['ICD-SIG-0611']);
    expect(found('fast', ['AirData_Fast', 'AirData_Slow'])).toEqual(['AirData_Fast']);
  });
});

function Form({ names = NAMES, told = () => {}, dialog = false, off = false }: { names?: string[]; told?: (v: string) => void; dialog?: boolean; off?: boolean }) {
  const [v, set] = useState(names[1]);
  const box = <label>Signal<select value={v} disabled={off} onChange={(e) => { told(e.target.value); set(e.target.value); }}>{names.map((n) => <option key={n} disabled={n === '[Pitch Rate]'}>{n}</option>)}</select></label>;
  return <>{dialog ? <dialog open>{box}</dialog> : box}<TypeToChoose /></>;
}
const box = () => screen.getByLabelText<HTMLSelectElement>('Signal');
const type = (text: string) => { for (const key of text) fireEvent.keyDown(box(), { key }); };
const shown = () => screen.queryAllByRole('option').filter((o) => o.tagName === 'LI').map((o) => o.textContent);
const marked = () => document.querySelector('.choose li[aria-selected="true"]')?.textContent;

describe('a drop-down box', () => {
  it('opens on a press with all names, at the one chosen, and closes on the next press', () => {
    render(<Form />);
    expect(fireEvent.mouseDown(box())).toBe(false);
    expect(document.activeElement).toBe(box());
    expect(shown()).toEqual(NAMES);
    expect(marked()).toBe('[Calibrated Airspeed]');
    fireEvent.mouseDown(box());
    expect(shown()).toEqual([]);
  });
  it('narrows while one types, and Enter takes the first', () => {
    const told = vi.fn();
    render(<Form told={told} />);
    box().focus();
    type('eng 1');
    expect(shown()).toEqual(['[Engine 1 Oil Pressure]', '[Engine 1 Oil Temperature]']);
    expect(told).not.toHaveBeenCalled();
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(told.mock.calls).toEqual([['[Engine 1 Oil Temperature]']]);
    expect(box().value).toBe('[Engine 1 Oil Temperature]');
    expect(shown()).toEqual([]);
  });
  it('takes the row that is pressed, and keeps the focus in the box', () => {
    render(<Form />);
    fireEvent.mouseDown(box());
    const row = screen.getAllByRole('option').find((o) => o.tagName === 'LI' && o.textContent === '[Vertical Speed]')!;
    expect(fireEvent.mouseDown(row)).toBe(false);
    fireEvent.click(row);
    expect(box().value).toBe('[Vertical Speed]');
    expect(document.activeElement).toBe(box());
  });
  it('changes nothing on Escape, on Tab, on a name that nothing starts with, or on the name it has', () => {
    const told = vi.fn();
    render(<Form told={told} />);
    box().focus();
    type('vert');
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(shown()).toEqual([]);
    type('vert');
    fireEvent.keyDown(box(), { key: 'Tab' });
    type('xyz');
    expect(screen.getByText('No name or word starts with “xyz”.')).toBeTruthy();
    fireEvent.keyDown(box(), { key: 'Enter' });
    for (let i = 0; i < 3; i++) fireEvent.keyDown(box(), { key: 'Backspace' });
    expect(shown()).toEqual(NAMES);
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(told).not.toHaveBeenCalled();
  });
  it('passes over what cannot be chosen, and does not open when switched off', () => {
    const told = vi.fn();
    const { rerender } = render(<Form told={told} />);
    box().focus();
    type('pitch');
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(told).not.toHaveBeenCalled();
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    fireEvent.keyDown(box(), { key: 'End' });
    expect(marked()).toBe('[Vertical Speed]');
    fireEvent.keyDown(box(), { key: 'Escape' });
    rerender(<Form off />);
    fireEvent.mouseDown(box());
    expect(shown()).toEqual([]);
  });
  it('leaves shortcuts to the page', () => {
    render(<Form />);
    box().focus();
    expect(fireEvent.keyDown(box(), { key: 'z', metaKey: true })).toBe(true);
    expect(shown()).toEqual([]);
  });
  it('lies inside the dialog that its box is in', () => {
    render(<Form dialog />);
    fireEvent.mouseDown(box());
    expect(document.querySelector('dialog .choose')).toBeTruthy();
  });
  it('says that one can type only where there is something to narrow', () => {
    const { unmount } = render(<Form />);
    fireEvent.mouseDown(box());
    expect(screen.getByText('Type the start of a name')).toBeTruthy();
    unmount();
    render(<Form names={['On', 'Off']} />);
    fireEvent.mouseDown(box());
    expect(screen.queryByText('Type the start of a name')).toBeNull();
    type('on');
    expect(shown()).toEqual(['On']);
  });
});
