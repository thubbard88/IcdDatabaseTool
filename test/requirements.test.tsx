import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../src/webview/App';
import { applyAssignment, proposeAssignment } from '../src/webview/lib/autoAssign';
import { generateHeader } from '../src/webview/lib/codegen';
import { REQUIREMENT_FORMULAS, formulaFor, projectRequirements, repeatedIds, requirementsCsv, signalRequirements } from '../src/webview/lib/requirements';
import { setDeviceSampling } from '../src/webview/lib/sampling';
import { fillMappings } from '../src/webview/lib/suggestMappings';
import { signalTrace } from '../src/webview/lib/signalCatalogue';
import { ProjectProvider } from '../src/webview/model/store';
import { Requirements } from '../src/webview/screens/Requirements';
import { sampleProject } from '../src/webview/model/sample';
import type { CodeField, LayoutField, Project, Signal } from '../src/webview/model/types';

const p = sampleProject();
const cas = signalRequirements(p, 'ICD-SIG-0611');
const byId = (id: string) => cas.find((r) => r.id === id)!;

const CAS = 'ICD-SIG-0611';
/** The sample with airspeed in a second message that is also on CAN-A. */
const twice = (from: Project = sampleProject()): Project => ({
  ...from, messages: from.messages.map((m) => (m.id === 'ICD-MSG-0143' ? { ...m, signalIds: [...m.signalIds, CAS] } : m)),
});
const textById = (q: Project) => new Map(projectRequirements(q).map((r) => [r.id, r.text]));
/** Every list reversed, which says nothing new about the design. */
const reversed = (q: Project): Project => ({
  ...q, signals: [...q.signals].reverse(), messages: [...q.messages].reverse(), realizations: [...q.realizations].reverse(), buses: [...q.buses].reverse(), devices: [...q.devices].reverse(),
});
/** Renames a bus or an LRU wherever the project refers to it. */
const renamed = (q: Project, from: string, to: string): Project => JSON.parse(JSON.stringify(q).replaceAll(`"${from}"`, `"${to}"`));
const expectUnique = (q: Project) => {
  const ids = projectRequirements(q).map((r) => r.id);
  expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
};

describe('requirement IDs', () => {
  it('are unique when a signal is in two messages on one bus, and the ones in use before keep their meaning', () => {
    const q = twice();
    expectUnique(q);
    const [before, after] = [textById(p), textById(q)];
    for (const [id, text] of before) expect(after.get(id), id).toBe(text);
    expect(after.get('LLR-0611-CAN-A.MSG-0143-010')).toContain('AirData_Rates frame (ICD-PHY-0303) at a rate of 100 Hz');
    expect(after.get('LLR-0611-CAN-A.MSG-0143-FCC-A-010')).toContain('from the AirData_Rates frame');
  });

  it('are unique when one message is on the same bus twice', () => {
    const q = sampleProject();
    const r = q.realizations.find((x) => x.id === 'ICD-PHY-0301')!;
    q.realizations.push({ ...r, id: 'ICD-PHY-0309', frames: r.frames.map((f) => ({ ...f, id: 'ICD-PHY-0309-F1' })) });
    expectUnique(q);
    expect(textById(q).get('LLR-0611-CAN-A-010')).toContain('ICD-PHY-0301');
    // A third realization, of another message, does not disturb either.
    const ids = textById(q);
    for (const [id, text] of ids) expect(textById(twice(q)).get(id), id).toBe(text);
  });

  it('do not depend on the order of any list', () => {
    for (const q of [p, twice()]) {
      const flipped = textById(reversed(q));
      const ids = [...textById(q).keys()].sort();
      expect([...flipped.keys()].sort()).toEqual(ids);
      for (const id of ids.filter((x) => /-01\d$/.test(x))) expect(flipped.get(id)!.match(/ICD-PHY-\d+|message \w+/)?.[0], id).toBe(textById(q).get(id)!.match(/ICD-PHY-\d+|message \w+/)?.[0]);
    }
  });

  it('are unique for names that differ only in punctuation or case', () => {
    expectUnique(renamed(p, 'A429-TX3', 'CAN_A'));
    expectUnique(renamed(p, 'A429-TX3', 'can a'));
    expectUnique(renamed(p, 'FCC-B', 'FCC_A'));
    expectUnique(renamed(twice(), 'FCC-B', 'fcc-a'));
  });

  it('are unique when a bus and an LRU share a name, or a bus is named like a bus and an LRU', () => {
    const q = renamed(p, 'A429-TX3', 'ADC-1');
    expectUnique(q);
    expect(textById(q).get('LLR-0611-ADC-1-010')).toContain('shall transmit');
    expect(textById(q).get('LLR-0611-LRU.ADC-1-010')).toContain('software shall source');
    expectUnique(renamed(p, 'A429-TX3', 'CAN-A-FCC-A'));
    expectUnique(renamed(p, 'ADC-1', 'CAN-A-FCC-A'));
  });

  it('are the same on every run, and an unrelated record does not change them', () => {
    expect(projectRequirements(sampleProject())).toEqual(projectRequirements(p));
    const q = sampleProject();
    q.buses.push({ ...q.buses[0], name: 'CAN_A', id: 'ICD-BUS-9999' });
    q.devices.push({ ...q.devices[0], id: 'CAN-A', ports: [] });
    expect(projectRequirements(q).map((r) => r.id)).toEqual(projectRequirements(p).map((r) => r.id));
  });

  it('still match a formula when they are qualified', () => {
    for (const r of projectRequirements(twice())) expect(formulaFor(r)?.verification, r.id).toBe(r.verification);
  });

  it('repeated by signals with the same number are found', () => {
    expect(repeatedIds(projectRequirements(p))).toEqual([]);
    const q = sampleProject();
    q.signals.push({ ...q.signals[0], id: '0611', name: '[Other]' });
    expect(repeatedIds(projectRequirements(q))).toContain('HLR-0611-020');
  });
});

describe('requirement text agrees with the data', () => {
  /** The sample with one CAN-A field changed. */
  const withField = (signalId: string, change: Partial<LayoutField>) => {
    const q = sampleProject();
    const layout = q.realizations.find((r) => r.id === 'ICD-PHY-0301')!.frames[0].layout!;
    layout.fields = layout.fields.map((f) => (f.signalId === signalId ? { ...f, ...change } : f));
    return q;
  };
  const text = (q: Project, signal: string, id: string) => signalRequirements(q, signal).find((r) => r.id === id)!;

  it('gives the bits the generated header reads, sign bit included', () => {
    expect(byId('LLR-0611-A429-TX3-020').text).toBe('ADC-1 shall place [Calibrated Airspeed] in bits 11–29 of ARINC 429 label 206, occupying 19 bits.');
    // Every field in every header of the sample, plus a serial frame that packs two signals in one byte.
    const q = sampleProject();
    q.realizations = q.realizations.map((r) => (r.id === 'EXAMPLE-SER' ? { ...r, example: false } : r));
    let compared = 0;
    for (const bus of ['CAN-A', 'A429-TX3', 'RS422-M1']) {
      for (const m of generateHeader(q, bus, 'c', 'raw').context.messages) {
        for (const f of m.fields) {
          const signal = q.signals.find((s) => !s.retiredBy && s.name.replace(/\W+/g, '_').replace(/^_|_$/g, '').toLowerCase() === f.name);
          if (!signal) continue;
          const [a, b] = [f.start_bit, f.start_bit + f.bit_length - 1];
          expect(text(q, signal.id, `LLR-${signal.id.slice(-4)}-${bus}-020`).text, `${bus} ${f.name}`)
            .toContain(` in ${a === b ? `bit ${a}` : `bits ${a}–${b}`} of `);
          expect(text(q, signal.id, `LLR-${signal.id.slice(-4)}-${bus}-020`).text).toContain(`occupying ${f.bit_length} bits.`);
          compared += 1;
        }
      }
    }
    expect(compared).toBe(13);
  });

  it('marks the position [TBD] when no layout places the signal, naming the label once', () => {
    expect(byId('LLR-0611-A429-TX3-020').tbd).toBe(false);
    expect(text(p, 'ICD-SIG-0612', 'LLR-0612-A429-TX3-020')).toMatchObject({ tbd: true, text: 'ADC-1 shall place [Baro Altitude] in [TBD] of ARINC 429 label 203, occupying [TBD] bits.' });
  });

  it('does not permit reserved values', () => {
    expect(text(p, 'ICD-SIG-0616', 'HLR-0616-030').text).toBe('ADC-1 shall set [Source Select] to exactly one of the following values: 0 = ADC1, 1 = ADC2, 2 = STBY.');
    const q = sampleProject();
    q.signals = q.signals.map((s) => (s.id === 'ICD-SIG-0616' ? { ...s, enumValues: s.enumValues!.map((v) => ({ ...v, reserved: true })) } : s));
    expect(text(q, 'ICD-SIG-0616', 'HLR-0616-030').tbd).toBe(true);
  });

  describe('a code entry with no scale', () => {
    const encoding = (q: Project) => text(q, 'ICD-SIG-0613', 'LLR-0613-CAN-A-030');
    /** The sample's Mach field with this code entry, and these changes to the signal. */
    const mach = (code: Partial<CodeField> | undefined, change: Partial<Signal> = {}) => {
      const q = withField('ICD-SIG-0613', { code: code && { name: 'mach', value: 'float', raw: 'u16', ...code } });
      q.signals = q.signals.map((s) => (s.id === 'ICD-SIG-0613' ? { ...s, ...change } : s));
      return encoding(q);
    };

    it.each<[string, Partial<CodeField>, Partial<Signal>]>([
      ['its value is an integer', { value: 'u16' }, {}],
      ['1 per count holds the range and resolution', {}, { min: 0, max: 1000, resolution: '1' }],
      ['its raw value is a float', { raw: 'float' }, { min: undefined, max: undefined, resolution: undefined }],
    ])('is 1 per count when %s', (_, code, change) => {
      expect(mach(code, change)).toMatchObject({ tbd: false, text: expect.stringMatching(/ where the scaling is 1 per count\.$/) });
    });

    it.each<[string, Partial<CodeField> | undefined, Partial<Signal>]>([
      ['the signal has no range', {}, { min: undefined, max: undefined }],
      ['the signal has no resolution', {}, { min: 0, max: 1000, resolution: undefined }],
      ['1 per count is too coarse', {}, {}],
      ['there is no code entry at all', undefined, {}],
    ])('is [TBD] when %s', (_, code, change) => {
      expect(mach(code, change)).toMatchObject({ tbd: true, text: expect.stringMatching(/ where the scaling is \[TBD\]\.$/) });
    });

    it('follows what auto-assign meant', () => {
      const assigned = (change: Partial<Signal>) => {
        const q = sampleProject();
        q.signals = q.signals.map((s) => (s.id === 'ICD-SIG-0612' ? { ...s, ...change } : s));
        const done = applyAssignment(q, proposeAssignment(q, 'ICD-MSG-0142', { replace: true }));
        const field = signalTrace(done, 'ICD-SIG-0612')!.implementations.find((i) => i.bus.name === 'A429-TX3')!.field!;
        return { detail: field.detail, requirement: text(done, 'ICD-SIG-0612', 'LLR-0612-A429-TX3-030') };
      };
      const open = assigned({ range: undefined, min: undefined, max: undefined });
      expect(open.detail).toContain('scale not set');
      expect(open.requirement.tbd).toBe(true);
      const known = assigned({ min: 0, max: 60000, resolution: '1' });
      expect(known.detail).toContain('1 ft/LSB');
      expect(known.requirement).toMatchObject({ tbd: false, text: expect.stringContaining('the scaling is 1 ft per count.') });
    });
  });
});

describe('signal requirements', () => {
  it('writes logical-layer HLRs from the signal specification', () => {
    expect(byId('HLR-0611-010').text).toBe('ADC-1 shall provide [Calibrated Airspeed] to FCC-A, FCC-B and EICAS in logical message AirData_Status.');
    expect(byId('HLR-0611-030').text).toBe('ADC-1 shall provide [Calibrated Airspeed] over the functional range 0 to 512 kt.');
    expect(byId('HLR-0611-040').text).toBe('ADC-1 shall provide [Calibrated Airspeed] with a resolution of 0.0625 kt or finer.');
    expect(byId('HLR-0611-050').text).toBe('ADC-1 shall update [Calibrated Airspeed] at a rate of not less than 50 Hz.');
    expect(byId('HLR-0611-060')).toMatchObject({ text: 'ADC-1 shall have each new value of [Calibrated Airspeed] ready to transmit not later than 20 ms after it determines that value.', verification: 'Analysis, Test' });
    expect(byId('HLR-0611-065')).toMatchObject({ text: '[Calibrated Airspeed] shall be available to each receiving LRU not later than 40 ms after ADC-1 determines its value.', verification: 'Analysis, Test' });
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
    for (const project of [p, q, twice(q)]) {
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
    expect(within(panel).getByText('LLR-nnnn-BUS_Ppppp-Ff-020')).toBeTruthy();
    expect(within(panel).getAllByRole('row').length).toBe(REQUIREMENT_FORMULAS.length + 3);
    expect(panel.textContent).toContain('<publisher> shall update <signal> at a rate of not less than <rate> Hz.');
  });

  it('the page says when two requirements share an ID', () => {
    const q = sampleProject();
    q.signals.push({ ...q.signals[0], id: '0611', name: '[Other]' });
    window.location.hash = '#/requirements';
    const { unmount } = render(<ProjectProvider initial={q}><Requirements /></ProjectProvider>);
    expect(screen.getByRole('alert').textContent).toMatch(/^\d+ IDs are used by more than one requirement, for example HLR-0611-010\./);
    unmount();
    render(<App />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('has its own page, reached from a signal, with filters', () => {
    window.location.hash = '#/signals/ICD-SIG-0611';
    render(<App />);
    fireEvent.click(screen.getByRole('link', { name: /generated requirements, \d+ incomplete/ }));
    expect(screen.getByRole('heading', { name: 'Generated requirements' })).toBeTruthy();
    expect((screen.getByLabelText('Signal') as HTMLSelectElement).value).toBe('ICD-SIG-0611');
    expect(screen.getByText('HLR-0611-050')).toBeTruthy();
    expect(screen.getByText('LLR-0611-CAN-A_P0301-F1-010')).toBeTruthy();
    expect(screen.queryByText('HLR-0613-050')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'HLR, logical layer' }));
    expect(screen.queryByText('LLR-0611-CAN-A_P0301-F1-010')).toBeNull();
    fireEvent.change(screen.getByLabelText('Signal'), { target: { value: 'all' } });
    expect(screen.getByText('HLR-0613-050')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'not less than 25 Hz' } });
    expect(screen.getByText('HLR-0613-050')).toBeTruthy();
    expect(screen.queryByText('HLR-0611-050')).toBeNull();
    expect(screen.getByRole('button', { name: 'Export 1 as CSV' })).toBeTruthy();
  });
});
