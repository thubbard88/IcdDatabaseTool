import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../src/webview/App';
import { REQUIREMENT_FORMULAS, formulaFor, projectRequirements, requirementsCsv, signalRequirements } from '../src/webview/lib/requirements';
import { setDeviceSampling } from '../src/webview/lib/sampling';
import { fillMappings } from '../src/webview/lib/suggestMappings';
import { sampleProject } from '../src/webview/model/sample';

const p = sampleProject();
const cas = signalRequirements(p, 'ICD-SIG-0611');
const byId = (id: string) => cas.find((r) => r.id === id)!;

describe('signal requirements', () => {
  it('writes logical-layer HLRs from the signal specification', () => {
    expect(byId('HLR-0611-010').text).toBe('ADC-1 shall provide [Calibrated Airspeed] to FCC-A, FCC-B and EICAS in logical message AirData_Status.');
    expect(byId('HLR-0611-030').text).toBe('ADC-1 shall provide [Calibrated Airspeed] over the functional range 0 to 512 kt.');
    expect(byId('HLR-0611-040').text).toBe('ADC-1 shall provide [Calibrated Airspeed] with a resolution of 0.0625 kt or finer.');
    expect(byId('HLR-0611-050').text).toBe('ADC-1 shall update [Calibrated Airspeed] at a rate of not less than 50 Hz.');
    expect(byId('HLR-0611-060')).toMatchObject({ text: '[Calibrated Airspeed] shall be available to each receiving LRU not later than 20 ms after ADC-1 determines its value.', verification: 'Analysis, Test' });
    expect(byId('HLR-0611-010').traces).toEqual(['SYS-REQ-2210', 'SYS-REQ-2214']);
  });

  it('writes LLRs per bus and per LRU, each traced to its HLRs', () => {
    expect(byId('LLR-0611-CAN-A-010')).toMatchObject({ allocatedTo: 'ADC-1', traces: ['HLR-0611-010', 'HLR-0611-050', 'HLR-0611-060'] });
    expect(byId('LLR-0611-CAN-A-010').text).toMatch(/^ADC-1 shall transmit \[Calibrated Airspeed\] on CAN-A in the AirData_Status frame \(.+\) at a rate of 50 Hz\.$/);
    expect(byId('LLR-0611-CAN-A-020').text).toMatch(/shall place \[Calibrated Airspeed\] in bits .+ occupying \d+ bits\.$/);
    expect(byId('LLR-0611-A429-TX3-010').text).toMatch(/ARINC 429 label \d+/);
    expect(byId('LLR-0611-FCC-A-020').text).toBe('FCC-A software shall store the received value of [Calibrated Airspeed] in software variable adc_in.cas_kt of type float32.');
    expect(byId('LLR-0611-FCC-A-020').traces).toEqual(['HLR-0611-010', 'SRS-FCC-0457']);
    const hlrIds = new Set(cas.filter((r) => r.level === 'HLR').map((r) => r.id));
    for (const r of cas.filter((x) => x.level === 'LLR')) expect(r.traces.some((t) => hlrIds.has(t))).toBe(true);
  });

  it('every requirement has one shall, a unique ID, and marks what the database lacks as TBD', () => {
    const all = projectRequirements(p);
    expect(new Set(all.map((r) => r.id)).size).toBe(all.length);
    for (const r of all) expect(r.text.match(/\bshall\b/g)).toHaveLength(1);
    expect(byId('LLR-0611-FCC-B-020')).toMatchObject({ tbd: true });
    expect(byId('LLR-0611-FCC-B-020').text).toContain('[TBD]');
    expect(byId('HLR-0611-050').tbd).toBe(false);
    expect(signalRequirements(p, 'ICD-SIG-0614')).toEqual([]);
  });

  it('TBDs close as the data is completed, and IDs do not change', () => {
    const q = setDeviceSampling(fillMappings(p), 'FCC-B', { method: 'foh', rateHz: 100 });
    const after = signalRequirements(q, 'ICD-SIG-0611');
    expect(after.map((r) => r.id)).toEqual(cas.map((r) => r.id));
    expect(after.find((r) => r.id === 'LLR-0611-FCC-B-020')!.tbd).toBe(false);
    expect(after.find((r) => r.id === 'LLR-0611-FCC-B-030')!.text).toBe('FCC-B software shall sample [Calibrated Airspeed] at a rate of 100 Hz using first-order hold.');
    expect(after.filter((r) => r.tbd).length).toBeLessThan(cas.filter((r) => r.tbd).length);
  });

  it('exports as CSV', () => {
    const lines = requirementsCsv(p, cas).trim().split('\n');
    expect(lines[0]).toBe('id,level,signal_id,signal,allocated_to,requirement,traces_to,verification,status');
    // A description can span lines inside its quoted cell, so count rows by their ID.
    expect(lines.filter((l) => /^(HLR|LLR)-0611-/.test(l))).toHaveLength(cas.length);
    expect(lines.find((l) => l.startsWith('HLR-0611-010'))).toContain('"ADC-1 shall provide [Calibrated Airspeed] to FCC-A, FCC-B and EICAS in logical message AirData_Status."');
  });

  it('every generated requirement follows the formula shown for its type', () => {
    const q = setDeviceSampling(fillMappings(p), 'FCC-B', { method: 'foh', rateHz: 100 });
    // The fixed words of the formula must appear in order. Clauses that drop out when their value does not apply are skipped.
    const optional = [' at port ', ', connector ', ' in ', ' of type '];
    const follows = (template: string, text: string) => {
      let at = 0;
      for (const part of template.split(/<[^>]+>/)) {
        const words = optional.reduce((x, o) => (x === o || x.endsWith(o) || x.startsWith(o) ? x.replace(o, ' ') : x), part).trim();
        if (!words) continue;
        const found = text.indexOf(words, at);
        if (found < 0) return false;
        at = found + words.length;
      }
      return true;
    };
    for (const project of [p, q]) {
      for (const r of projectRequirements(project)) {
        const f = formulaFor(r);
        expect(f, r.id).toBeDefined();
        expect(r.verification, r.id).toBe(f!.verification);
        expect(f!.template.split(' | ').some((t) => follows(t, r.text)), `${r.id}: ${r.text}`).toBe(true);
      }
    }
  });

  it('the page shows the formula for each type of requirement', () => {
    window.location.hash = '#/requirements';
    render(<App />);
    const panel = screen.getByRole('heading', { name: 'How each requirement is generated' }).closest('section')!;
    expect(within(panel).getByText('HLR-nnnn-050')).toBeTruthy();
    expect(within(panel).getByText('LLR-nnnn-BUS-020')).toBeTruthy();
    expect(within(panel).getAllByRole('row').length).toBe(REQUIREMENT_FORMULAS.length + 3);
    expect(panel.textContent).toContain('<publisher> shall update <signal> at a rate of not less than <rate> Hz.');
  });

  it('has its own page, reached from a signal, with filters', () => {
    window.location.hash = '#/signals/ICD-SIG-0611';
    render(<App />);
    fireEvent.click(screen.getByRole('link', { name: /generated requirements, \d+ incomplete/ }));
    expect(screen.getByRole('heading', { name: 'Generated requirements' })).toBeTruthy();
    expect((screen.getByLabelText('Signal') as HTMLSelectElement).value).toBe('ICD-SIG-0611');
    expect(screen.getByText('HLR-0611-050')).toBeTruthy();
    expect(screen.getByText('LLR-0611-CAN-A-010')).toBeTruthy();
    expect(screen.queryByText('HLR-0613-050')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'HLR, logical layer' }));
    expect(screen.queryByText('LLR-0611-CAN-A-010')).toBeNull();
    fireEvent.change(screen.getByLabelText('Signal'), { target: { value: 'all' } });
    expect(screen.getByText('HLR-0613-050')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'not less than 25 Hz' } });
    expect(screen.getByText('HLR-0613-050')).toBeTruthy();
    expect(screen.queryByText('HLR-0611-050')).toBeNull();
    expect(screen.getByRole('button', { name: 'Export 1 as CSV' })).toBeTruthy();
  });
});
