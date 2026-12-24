import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { analogDelays, analogPaths, columnTotals } from '../src/webview/lib/analogDelay';
import { basis, delayRows, summarize, verdict } from '../src/webview/lib/delayView';
import { formulaFor, projectRequirements, REQUIREMENT_FORMULAS, signalRequirements } from '../src/webview/lib/requirements';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { A, analogProject, B, editChannel, editReceiver, editSignal, editSource, surfaceSignal, trimSignal } from './analogFixture';

const p = analogProject();
const rowsOf = (q: Project) => delayRows(q, [], analogDelays(analogPaths(q)));
const rowA = (q: Project) => rowsOf(q).find((r) => r.frame === A)!;

describe('analog paths among the receiver delays', () => {
  it('has a row for each receiver, with the figures of the model', () => {
    expect(rowsOf(p).map((r) => [r.key, r.receiver, r.publishers[0]])).toEqual([[`ICD-PHY-0308/${A}/DCU`, 'DCU', 'SPT-L'], [`ICD-PHY-0309/${B}/PTA`, 'PTA', 'FCC-A']]);
    const [d] = analogDelays(analogPaths(p));
    expect(rowA(p)).toMatchObject({ delayMs: d.worstMs, marginMs: d.marginMs, status: 'estimated', estimated: true });
    expect([verdict(rowA(p)), basis(rowA(p))]).toEqual(['Within limit', 'Estimated']);
  });
  it('adds up by column to the whole delay', () => {
    for (const d of analogDelays(analogPaths(p))) expect(Object.values(columnTotals(d)).reduce((n: number, x) => n + x!, 0)).toBeCloseTo(d.worstMs!, 9);
  });
  it('shows a missing term, no finite delay when overloaded, and nothing without a limit', () => {
    const open = rowA(editReceiver(p, A, { convertMs: undefined }));
    expect([verdict(open), open.delayMs, open.marginMs]).toEqual(['Incomplete', undefined, undefined]);
    const over = rowA(editReceiver(p, A, { channelsInScan: 50 }));
    expect([verdict(over), basis(over), over.delayMs, over.knownDelayMs]).toEqual(['Overloaded', 'A converter cannot keep up', undefined, undefined]);
    expect(summarize([over]).overloaded).toBe(1);
    expect(rowA(editSignal(p, surfaceSignal.id, { latencyMs: undefined }))).toBeUndefined();
  });
});

describe('Timing screen', () => {
  beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  const open = (q: Project, hash = '#/timing') => { window.location.hash = hash; render(<ProjectProvider initial={q}><Shell /></ProjectProvider>); };
  it('lists analog links with the other paths and opens them on Analog I/O', () => {
    open(p);
    const table = within(screen.getByRole('region', { name: 'Signal paths' }));
    const row = table.getByRole('link', { name: surfaceSignal.name }).closest('tr')!;
    expect(row.textContent).toMatch(/ANA-SPL to DCU.*Conversion and conditioning.*DCUEstimated/);
    expect(table.getByRole('link', { name: surfaceSignal.name }).getAttribute('href')).toMatch(/^#\/analog\/ANA-SPL\?/);
    fireEvent.click(screen.getByRole('button', { name: 'Bus transfer only' }));
    expect(table.queryByRole('link', { name: surfaceSignal.name })).toBeNull();
    expect(screen.getByText(/Analog links have no bus time and are not listed here/)).toBeTruthy();
  });
  it('shows every term with its basis, a hold as 0, and the link', () => {
    open(p);
    fireEvent.click(screen.getByRole('button', { name: `Details of ${trimSignal.name} to PTA on ANA-TRIM, ${B}` }));
    const terms = within(screen.getByRole('region', { name: 'Delay terms to PTA' }));
    expect(terms.getByRole('row', { name: /^Zero-order hold/ }).textContent).toContain('0.000 ms0.000 ms');
    expect(terms.getByRole('row', { name: /^Response/ }).textContent).toContain('assumed');
    expect(screen.getByRole('link', { name: `Open ${B} on Analog I/O` })).toBeTruthy();
  });
});

describe('requirements for analog links', () => {
  const text = (q: Project, id: string, signal = surfaceSignal.id) => signalRequirements(q, signal).find((r) => r.id === id)?.text;
  it('writes accuracy, the source and each receiver', () => {
    expect(text(p, 'HLR-0670-045')).toBe('[Left Surface Sensor Position] shall be provided to each receiving LRU with an error not greater than 0.5 deg.');
    expect(text(p, 'LLR-0670-ANA-SPL-110')).toBe('SPT-L shall output [Left Surface Sensor Position] on ANA-SPL as a differential voltage such that 0.5 V represents −30 deg and 4.5 V represents 30 deg, linearly between them.');
    expect(text(p, 'LLR-0670-ANA-SPL-120')).toBeUndefined();
    expect(text(p, 'LLR-0670-ANA-SPL-DCU-110')).toBe('DCU shall convert [Left Surface Sensor Position] from ANA-SPL with a resolution of 12 bits over 0 to 5 V at a rate of not less than 1000 Hz.');
    expect(text(p, 'LLR-0670-ANA-SPL-DCU-120')).toMatch(/^DCU shall declare \[Left Surface Sensor Position\] invalid when the ANA-SPL input is below 0\.25 or above 4\.75 V, and then: /);
    expect(text(p, 'LLR-0671-ANA-TRIM-120', trimSignal.id)).toBe('FCC-A shall update the ANA-TRIM output for [Pitch Trim Rate Command] at a rate of not less than 100 Hz with a resolution of 12 bits over −10 to 10 V.');
  });
  it('marks what is not stated and finds the formula of each', () => {
    const { scaling: _s, ...rest } = p.realizations.find((r) => r.id === 'ICD-PHY-0308')!.channels![0];
    const q = editSource(editReceiver(editSignal(editChannel(p, A, () => rest), surfaceSignal.id, { accuracy: undefined }), A, { impedanceOhm: undefined, converter: undefined }), B, { updateRateHz: undefined });
    for (const id of ['HLR-0670-045', 'LLR-0670-ANA-SPL-110', 'LLR-0670-ANA-SPL-DCU-110', 'LLR-0670-ANA-SPL-DCU-130']) expect(text(q, id)).toContain('[TBD]');
    for (const x of [p, q]) for (const r of projectRequirements(x)) expect(formulaFor(r), r.id).toBeDefined();
    const kind = (id: string) => formulaFor(signalRequirements(p, surfaceSignal.id).find((r) => r.id === id)!)!.kind;
    expect([kind('LLR-0670-ANA-SPL-110'), kind('LLR-0670-ANA-SPL-DCU-110'), kind('LLR-0670-ANA-SPL-DCU-130')]).toEqual(['Analog output', 'Analog input', 'Input loading']);
  });
  it('writes no frame requirements for a channel, and no short name for a converter', () => {
    expect(signalRequirements(p, surfaceSignal.id).map((r) => r.text).join(' ')).not.toMatch(/shall (transmit|place|send)| frame /);
    expect(REQUIREMENT_FORMULAS.map((f) => `${f.kind} ${f.template} ${f.source}`).join(' ')).not.toMatch(/\b(ADC|DAC)\b/);
  });
});
