import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { navigate, parseHash } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

const AIR = 'ICD-MSG-0142';
let now: Project;
function Spy() { now = useProject().project; return null; }
const show = (p: Project, ...to: Parameters<typeof navigate>) => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); act(() => navigate(...to)); render(<ProjectProvider initial={p}><Shell /><Spy /></ProjectProvider>); };
const loading = () => within(screen.getByRole('heading', { name: 'Bus loading' }).closest('section')!);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const total = () => loading().getByLabelText('Total').textContent;
const cells = () => loading().getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
const words = () => within(loading().getByRole('region', { name: 'Word schedule of A429-TX3' }));
const detail = () => within(screen.getByRole('region', { name: /^Word \d/ }));
const pressed = () => words().getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);
const withPort = (p: Project): Project => ({ ...p, devices: p.devices.map((d) => (d.id === 'DCU' ? { ...d, ports: [...d.ports, { name: 'A429 TX1', bus: 'A429-TX3', role: 'Transmitter' }] } : d)), roles: { ...p.roles, [AIR]: { ...p.roles[AIR], DCU: 'P' } } });
const frames = (p: Project, change: (label: string) => object): Project => ({ ...p, realizations: p.realizations.map((r) => (r.id === 'ICD-PHY-0302' ? { ...r, frames: r.frames.map((f) => ({ ...f, ...change(f.label!) })) } : r)) });
afterEach(cleanup);

describe('the word schedule of an ARINC 429 bus', () => {
  it('names each label with its signal, rate, period and load, and who sends it to whom', () => {
    show(sampleProject(), 'buses', 'A429-TX3');
    expect(loading().getByText(/^ADC-1/).parentElement!.textContent).toMatch(/ADC-1 →to EICAS · 100 kbit\/s · 32 bits\/word · 4 bit times minimum gap · odd parity · load limit 80%/);
    expect(words().getAllByRole('columnheader').map((x) => x.textContent)).toEqual(['Label (octal)', 'Signal', 'Rate', 'Period', 'Bus load']);
    expect(words().getAllByRole('rowheader').map((x) => x.textContent)).toEqual(['203', '205', '206SDI 01, ADC-1', '213']);
    expect(cells()).toEqual([['[Baro Altitude]', '50 Hz', '20 ms', '1.80%'], ['[Mach]', '25 Hz', '40 ms', '0.90%'], ['[Calibrated Airspeed]', '50 Hz', '20 ms', '1.80%'], ['[Static Air Temp]', '5 Hz', '200 ms', '0.18%']]);
    expect(total()).toBe('Configured words4Unique labels4MessageAirData_StatusSent130 words/sBus load4.68%');
  });

  it('lists the same words by message, with the same total', () => {
    show(sampleProject(), 'buses', 'A429-TX3');
    const was = total();
    press('By message');
    expect(loading().getByRole('row', { name: /AirData_Status/ }).textContent).toContain('4 words, 32 bits each');
    expect(total()).toBe(was);
    press('By word');
    expect(cells()).toHaveLength(4);
  });

  it('opens the exact word with the keys, and Back brings the choice back', () => {
    show(sampleProject(), 'buses', 'A429-TX3');
    const first = words().getByRole('button', { name: /203/ });
    first.focus();
    fireEvent.click(first);
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement!.textContent).toBe('206');
    expect(pressed()).toEqual(['206']);
    expect(parseHash(window.location.hash)).toEqual({ screen: 'buses', param: 'A429-TX3', target: { realization: 'ICD-PHY-0302', frame: 'ICD-PHY-0302-F1' } });
    fireEvent.click(detail().getByRole('link', { name: 'Open in Messages' }));
    expect(parseHash(window.location.hash)).toEqual({ screen: 'messages', param: AIR, target: { realization: 'ICD-PHY-0302', frame: 'ICD-PHY-0302-F1' } });
    expect(screen.getByLabelText('Frame').textContent).toContain('Label206');
    press(/^Go back|^Back/);
    expect(pressed()).toEqual(['206']);
    expect(detail().getByText('Logical message')).toBeTruthy();
  });

  it('shows the bits of a word as they are laid out', () => {
    show(sampleProject(), 'buses', 'A429-TX3', { realization: 'ICD-PHY-0302', frame: 'ICD-PHY-0302-F1' });
    const rows = detail().getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(rows.map((r) => /^bits? [\d–]+/.exec(r!)![0])).toEqual(['bits 1–8Label', 'bits 9–10S', 'bits 11–28[', 'bit 29S', 'bits 30–31S', 'bit 32P'].map((x) => /^bits? [\d–]+/.exec(x)![0]));
    expect(rows[2]).toMatch(/Calibrated Airspeed.*i32.*0\.0625 kt/);
    expect(rows[4]).toContain('11 = normal operation');
    expect(rows[5]).toContain('odd');
    expect(detail().getByRole('link', { name: 'Requirements' }).getAttribute('href')).toContain('requirements/ICD-SIG-0611');
    fireEvent.click(detail().getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Word 206' })).toBeNull();
    expect(document.activeElement!.textContent).toBe('206');
  });

  it('says what is not defined, and never fills in the usual', () => {
    show(sampleProject(), 'buses', 'A429-TX3', { realization: 'ICD-PHY-0302', frame: 'ICD-PHY-0302-F2' });
    expect(detail().getByText(/No bit layout is defined for this word/).textContent).toContain('not taken from this ICD');
    expect(detail().getAllByRole('row').slice(1).map((r) => r.textContent!.replace(/Not defined/g, '?'))).toEqual([
      'bits 1–8Label?——Label 203', 'bits 9–10Source / destination (SDI)?——?', expect.stringMatching(/^bits 11–29Data.*\[Baro Altitude\], not placed$/), 'bits 30–31Sign / status matrix (SSM)?——?', 'bit 32Parity?——?',
    ]);
    cleanup();
    const p = sampleProject();
    const gap: Project = { ...p, realizations: p.realizations.map((r) => (r.id === 'ICD-PHY-0302' ? { ...r, frames: r.frames.map((f) => (f.layout ? { ...f, layout: { ...f.layout, fields: f.layout.fields.filter((x) => x.tag !== 'SSM') } } : f)) } : r)) };
    show(gap, 'buses', 'A429-TX3', { realization: 'ICD-PHY-0302', frame: 'ICD-PHY-0302-F1' });
    expect(detail().getByRole('row', { name: /bits 30–31/ }).textContent).toMatch(/Not defined.*Usually sign \/ status matrix/);
  });

  it('flags a label that is not one, and a word without a rate, and keeps both', () => {
    show(frames(sampleProject(), (l) => (l === '203' ? { label: '208', address: undefined } : l === '205' ? { label: '400', address: undefined } : l === '213' ? { rateHz: 0 } : {})), 'buses', 'A429-TX3');
    expect(words().getAllByRole('rowheader').map((x) => [x.textContent!.slice(0, 3), x.querySelector('.error')?.textContent])).toEqual([
      ['206', undefined], ['213', undefined], ['208', '208 is not a label. Labels are octal, from 0 to 377, such as 206.'], ['400', '400 is not a label. Labels are octal, from 0 to 377, such as 206.'],
    ]);
    expect(words().getByRole('row', { name: /213/ }).textContent).toMatch(/No valid rate.*Not known.*Not counted/);
    expect(total()).toMatch(/Unique labels2 and 2 not usable.*, and more$/);
  });

  it('names two transmitters on one channel, links to both, and does not call the load verified', () => {
    show(withPort(sampleProject()), 'buses', 'A429-TX3');
    const told = loading().getByText(/transmit on A429-TX3, which takes one transmitter/).closest('.callout')!;
    expect(told.textContent).toMatch(/ADC-1.*DCU/);
    expect(told.textContent).toContain('the load is not verified');
    expect(within(told as HTMLElement).getAllByRole('link').map((a) => a.textContent)).toEqual(['Ports of ADC-1', 'Ports of DCU']);
    expect(loading().getByText(/Not verified/)).toBeTruthy();
    expect(loading().getByLabelText('Total').querySelector('.ok')).toBeNull();
    expect(within(screen.getByRole('group', { name: 'Buses' })).getByRole('button', { name: /^A429-TX3/ }).querySelector('.warn')).toBeTruthy();
  });

  it('names the bus of a word that was chosen on the bus shown first', () => {
    const p = sampleProject();
    show({ ...p, buses: [...p.buses].sort((a, b) => Number(b.name === 'A429-TX3') - Number(a.name === 'A429-TX3')) }, 'buses');
    fireEvent.click(words().getByRole('button', { name: /205/ }));
    expect(parseHash(window.location.hash)).toEqual({ screen: 'buses', param: 'A429-TX3', target: { realization: 'ICD-PHY-0302', frame: 'ICD-PHY-0302-F3' } });
  });

  it('says so when the word that a link names is gone', () => {
    show(sampleProject(), 'buses', 'A429-TX3', { realization: 'ICD-PHY-0302', frame: 'ICD-PHY-0302-F9' });
    expect(loading().getByRole('status').textContent).toBe('That word is no longer on A429-TX3. Choose one in the list.');
    expect(pressed()).toEqual([]);
  });

  it('takes one more word, for the message that is chosen, and opens it', () => {
    show(sampleProject(), 'buses', 'A429-TX3');
    expect(screen.queryByRole('button', { name: 'Add message on this bus' })).toBeNull();
    press('Add ARINC 429 word');
    const form = within(screen.getByRole('form', { name: 'Add ARINC 429 word' }));
    expect((form.getByRole('combobox') as HTMLSelectElement).value).toBe(AIR);
    fireEvent.click(form.getByRole('button', { name: 'Add word' }));
    expect(form.getAllByRole('alert')).toHaveLength(3);
    expect(document.activeElement).toBe(form.getByLabelText(/^Label \(octal\)/));
    fireEvent.change(form.getByLabelText(/^Label \(octal\)/), { target: { value: '208' } });
    expect(form.getByText(/208 is not a label/)).toBeTruthy();
    fireEvent.change(form.getByLabelText(/^Label \(octal\)/), { target: { value: '0210' } });
    fireEvent.click(form.getByRole('checkbox', { name: /Mach/ }));
    expect((form.getByLabelText(/^Rate/) as HTMLInputElement).value).toBe('25');
    fireEvent.click(form.getByRole('button', { name: 'Add word' }));
    expect(now.realizations.find((r) => r.id === 'ICD-PHY-0302')!.frames).toHaveLength(5);
    expect(screen.queryByRole('form', { name: 'Add ARINC 429 word' })).toBeNull();
    expect(pressed()).toEqual(['210']);
    expect(total()).toContain('155 words/s');
  });
});

describe('a bus of another protocol', () => {
  it.each(['CAN-A', 'ETH-AV1'])('keeps its list by message: %s', (name) => {
    show(sampleProject(), 'buses', name);
    expect(loading().getAllByRole('columnheader').map((x) => x.textContent)).toEqual(['Message', 'Publisher', 'Rate', 'On the wire', 'Load']);
    expect(loading().queryByRole('button', { name: 'By word' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add message on this bus' })).toBeTruthy();
  });
});
