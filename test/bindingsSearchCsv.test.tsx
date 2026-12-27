import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { navigate } from '../src/webview/lib/router';
import { bindingsToCsv, BINDING_HEADER, readCsv } from '../src/webview/lib/bindings/csv';
import { addBinding, addTarget, changeTarget } from '../src/webview/lib/bindings/edit';
import { searchAll } from '../src/webview/lib/bindings/search';
import { valueRows } from '../src/webview/lib/bindings/rows';
import { valueOf } from '../src/webview/lib/bindings/bound';
import { toCsv, parseCsv } from '../src/webview/lib/csv';
import { applyCsv } from '../src/webview/lib/softwareCsv';
import { subscriptionOf } from '../src/webview/lib/sources';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import { withDesign } from '../src/storage/records';
import type { Project, SoftwareMapping } from '../src/webview/model/types';
import { Software } from '../src/webview/screens/Software';
import { Messages } from '../src/webview/screens/Messages';
import { threeAdcs } from './instances/fixtures';

/* Issues #279 (search over all LRUs), #290 (CSV) and #300 (one mark for a receiver). */

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
beforeEach(() => { location.hash = ''; localStorage.clear(); });

const base = withDesign(sampleProject(), threeAdcs().d);
const cas = base.signals.find((x) => x.name === '[Calibrated Airspeed]')!.id;
const sources = base.messages.filter((m) => m.signalIds.includes(cas) && subscriptionOf(base, m.id, 'FCC-2') !== undefined);
const map = (variable: string, more: Partial<SoftwareMapping> = {}): SoftwareMapping => ({ device: 'FCC-2', signalId: cas, variable, type: 'float32', requirement: 'SRS-7', ...more });
const several: Project = { ...base, mappings: sources.map((m, i) => map(`air_${i + 1}.cas_kt`, { subscriptionId: subscriptionOf(base, m.id, 'FCC-2') })) };

const hil = (p: Project) => {
  const made = addTarget(p, { key: 'hil', name: 'Bench HIL', kind: 'software', names: 'target' });
  return { p: made.project!, id: made.id! };
};
const rowsOf = (p: Project, device: string) => valueRows(p, device).filter((r) => r.signal.id === cas);
const bound = () => {
  const { p, id } = hil(several);
  const made = addBinding(p, { target: id, ...valueOf(p, rowsOf(p, 'FCC-2')[0]), path: 'BENCH_CAS', type: 'float32', unit: 'm/s', requirement: 'BR-1', alternates: ['OLD_CAS', 'OLDER_CAS'], note: 'kept' });
  return { p: made.project!, id };
};
/** A file with the given columns. */
const csv = (head: string[], ...rows: string[][]) => toCsv([head, ...rows]);

/** The whole app on the page of ADC-L, so that a link is followed. */
const show = (p: Project) => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  act(() => navigate('software', 'ADC-L'));
  render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
};

describe('the search over all LRUs', () => {
  it('finds cas_kt in another LRU than the one shown, names the source, and goes to the row', async () => {
    show(several);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find in all LRUs' }), { target: { value: 'cas_kt' } });
    const table = within(screen.getByRole('table', { name: 'Found in all LRUs' }));
    const wheres = table.getAllByRole('row').slice(1).map((r) => r.querySelectorAll('td')[1].textContent);
    expect(wheres).toEqual(['FCC-2 from ADC-L', 'FCC-2 from ADC-C']);
    fireEvent.click(table.getByRole('button', { name: 'air_2.cas_kt' }));
    await waitFor(() => expect(document.activeElement!.closest('tr')?.getAttribute('data-message')).toBe(sources[1].id));
    expect(document.activeElement!.getAttribute('data-col')).toBe('fsw');
  });

  it('finds by signal name, signal ID, path of any target and requirement ID', () => {
    const { p, id } = bound();
    const found = (s: string) => searchAll(p, s).map((h) => [h.what, h.where, h.col]);
    expect(found('bench_cas')).toEqual([['Bench HIL name', 'FCC-2 from ADC-L', id]]);
    expect(found('br-1')).toEqual([['Bench HIL requirement', 'FCC-2 from ADC-L', id]]);
    expect(found('srs-7')[0]).toEqual(['Requirement', 'FCC-2 from ADC-L', 'fsw']);
    // Also where nothing is bound yet: a row of every LRU that has the signal.
    const wheres = searchAll(base, cas).map((h) => h.where);
    expect(wheres).toEqual(expect.arrayContaining(['FCC-2 from ADC-L', 'FCC-2 from ADC-C', 'ADC-L']));
    expect(searchAll(base, 'calibrated airspeed').length).toBe(wheres.length);
    expect(searchAll(base, 'FCC-2')).toEqual([]);
  });

  it('goes to the column of a target, shown again where it was hidden', async () => {
    const { p, id } = bound();
    show(p);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find in all LRUs' }), { target: { value: 'bench_cas' } });
    fireEvent.click(screen.getByRole('button', { name: 'BENCH_CAS' }));
    await waitFor(() => expect(document.activeElement!.getAttribute('data-col')).toBe(id));
  });

  it('says what was searched when nothing is found, and clears search and filters', () => {
    render(<ProjectProvider initial={several}><Software param="FCC-2" /></ProjectProvider>);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Unbound only' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find in all LRUs' }), { target: { value: 'zzz' } });
    expect(screen.getByText(/Nothing matches “zzz” in any LRU\. Searched: signal names and IDs, names in every endpoint/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect((screen.getByRole('searchbox', { name: 'Find in all LRUs' }) as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('checkbox', { name: 'Unbound only' }) as HTMLInputElement).checked).toBe(false);
  });
});

describe('the CSV', () => {
  const fsw = (p: Project) => p.mappings.map((m) => [m.variable, m.type, m.requirement]);

  it('of an earlier version without type and requirement clears neither', () => {
    const text = csv(['signal_id', 'variable', 'subscription'], [cas, 'new.x', subscriptionOf(base, sources[0].id, 'FCC-2')!]);
    expect(fsw(readCsv(several, 'FCC-2', text).project)).toContainEqual(['new.x', 'float32', 'SRS-7']);
    expect(applyCsv(several, 'FCC-2', text).applied).toBe(1);
    // An empty cell of a column that is there still clears.
    const clearing = csv(['signal_id', 'type', 'subscription'], [cas, '', subscriptionOf(base, sources[0].id, 'FCC-2')!]);
    expect(fsw(readCsv(several, 'FCC-2', clearing).project)).toContainEqual(['air_1.cas_kt', '', 'SRS-7']);
  });

  it('round trip of all targets of an LRU changes nothing', () => {
    const { p } = bound();
    const text = bindingsToCsv(p, 'FCC-2');
    expect(text.split('\n')[0]).toBe(BINDING_HEADER.join(','));
    expect(parseCsv(text).filter((r) => r[7] === 'hil')).toEqual([['FCC-2', cas, '[Calibrated Airspeed]', 'ADC-L', expect.any(String), expect.any(String), 'P1', 'hil', 'value', 'BENCH_CAS', 'float32', 'm/s', 'BR-1', 'OLD_CAS; OLDER_CAS']]);
    const read = readCsv(p, 'FCC-2', text);
    expect([read.changes, read.refused]).toEqual([[], []]);
    expect(read.project).toBe(p);
    for (const d of p.devices) expect(readCsv(p, d.id, bindingsToCsv(p, d.id)).project).toBe(p);
  });

  it('changes what is different, keeps what the file has no column for, and removes by an empty path only', () => {
    const { p, id } = bound();
    const head = ['lru', 'signal_id', 'source', 'target', 'path'];
    const read = readCsv(p, 'ADC-1', csv(head, ['FCC-2', cas, 'ADC-L', 'HIL', 'B2'], ['FCC-2', cas, 'ADC-C', 'hil', 'B3'], ['FCC-2', cas, 'ADC-C', 'fsw', 'z.z']));
    expect(read.refused).toEqual([]);
    expect(read.changes.map((c) => [c.row, c.target])).toEqual([[2, 'Bench HIL'], [3, 'Bench HIL'], [4, 'Flight software']]);
    expect(read.project.signalBindings!.find((b) => b.path === 'B2')).toMatchObject({ target: id, unit: 'm/s', note: 'kept', alternates: ['OLD_CAS', 'OLDER_CAS'] });
    expect(read.project.signalBindings!.find((b) => b.path === 'B3')).toBeTruthy();
    expect(fsw(read.project)).toContainEqual(['z.z', 'float32', 'SRS-7']);
    // What the file does not name stays; an empty path takes away the one that is named.
    expect(readCsv(p, 'FCC-2', csv(head, ['FCC-2', cas, 'ADC-C', 'fsw', 'q'])).project.signalBindings).toEqual(p.signalBindings);
    expect(readCsv(p, 'FCC-2', csv(head, ['FCC-2', cas, 'ADC-L', 'hil', ''])).project.signalBindings ?? []).toEqual([]);
  });

  it('refuses with the row number what it cannot apply, and applies the rest', () => {
    const { p, id } = bound();
    const head = ['lru', 'signal_id', 'source', 'target', 'path', 'unit'];
    const text = csv(head,
      ['FCC-2', cas, '', 'hil', 'a', ''], // 2: which source
      ['FCC-2', cas, 'ADC-L', 'nope', 'a', ''], // 3: unknown target
      ['FCC-2', cas, 'ADC-L', 'hil', 'x', 'kg'], // 4: wrong unit
      ['FCC-2', cas, 'ADC-C', 'hil', 'c', 'furlongs'], // 5: unknown unit
      ['FCC-9', cas, '', 'hil', 'a', ''], // 6
      ['FCC-2', cas, 'ADC-C', 'fsw', 'ok', ''], // 7: applied
      [], // 8: an empty row counts, as in a spreadsheet
      ['FCC-2', cas, 'ADC-C', 'fsw', 'other', ''], // 9: a duplicate that differs from row 7
      ['FCC-2', cas, 'ADC-C', 'sim', 's', ''], // 10
      ['FCC-2', cas, 'ADC-C', 'sim', 's', ''], // 11: a duplicate
    );
    const read = readCsv(p, 'FCC-2', text);
    expect(read.refused.map((r) => r.row)).toEqual([2, 3, 4, 5, 6, 7, 9, 11]);
    const why = Object.fromEntries(read.refused.map((r) => [r.row, r.why]));
    expect(why[2]).toBe('Does not say which source it is for: ADC-L or ADC-C.');
    expect(why[3]).toBe('No endpoint has the key nope.');
    expect(why[4]).toContain('measure different things');
    expect(why[5]).toContain('does not know the unit furlongs');
    expect(why[7]).toContain('rows 7 and 9');
    expect(why[11]).toBe('A duplicate of row 10.');
    expect(read.changes.map((c) => c.row)).toEqual([10]);
    expect(read.project.signalBindings!.filter((b) => b.target === id)).toEqual(p.signalBindings);
    const retired = changeTarget(p, id, { retired: true }).project!;
    expect(readCsv(retired, 'FCC-2', csv(head, ['FCC-2', cas, 'ADC-L', 'hil', 'a', ''])).refused[0].why).toContain('retired');
  });

  it('refuses a new unit where a conversion is stated, and says so on the page', () => {
    const { p } = bound();
    const stated: Project = { ...p, signalBindings: p.signalBindings!.map((b) => ({ ...b, unit: 'angels', conversion: { scale: 100, offset: 5 } })) };
    const head = ['signal_id', 'source', 'target', 'path', 'unit'];
    const read = readCsv(stated, 'FCC-2', csv(head, [cas, 'ADC-L', 'hil', 'NEW', 'kt']));
    expect(read.refused).toEqual([{ row: 2, why: 'A conversion is stated for angels. Change the unit on the page, where the conversion can be changed with it.' }]);
    expect(read.project).toBe(stated);
    expect(readCsv(stated, 'FCC-2', csv(head, [cas, 'ADC-L', 'hil', 'NEW', 'angels'])).changes).toHaveLength(1);
    render(<ProjectProvider initial={stated}><Software param="FCC-2" /></ProjectProvider>);
    fireEvent.click(document.querySelector<HTMLElement>(`[data-col="${p.targets![0].id}"]`)!);
    expect(screen.getByText(/stays when the unit is changed: then state it again/)).toBeTruthy();
  });

  it('is read as a spreadsheet saves it: with a byte order mark, and ; or a tab between the cells', () => {
    const { p } = bound();
    const saved = (project: Project, separator: string) => '\uFEFF' + parseCsv(bindingsToCsv(project, 'FCC-2'))
      .map((r) => r.map((c) => (c.includes(separator) || c === 'lru' ? `"${c}"` : c)).join(separator)).join('\r\n');
    const none: Project = { ...p, signalBindings: p.signalBindings!.map(({ alternates, ...b }) => b) };
    for (const separator of [';', '\t', ',']) {
      for (const project of [p, none]) {
        const read = readCsv(project, 'FCC-2', saved(project, separator));
        expect([separator, read.changes, read.refused]).toEqual([separator, [], []]);
      }
      // What is in a file of the other project is taken over, the two names in one cell too.
      // A binding that is changed says its path from then on.
      expect(readCsv(none, 'FCC-2', saved(p, separator)).project.signalBindings).toEqual([{ ...p.signalBindings![0], frameId: expect.any(String), port: 'P1' }]);
      expect(readCsv(p, 'FCC-2', saved(none, separator)).project.signalBindings![0].alternates).toBeUndefined();
    }
    expect(applyCsv(several, 'FCC-2', `\uFEFF"signal_id";variable;subscription\n${cas};semi;${subscriptionOf(base, sources[0].id, 'FCC-2')}`).applied).toBe(1);
  });

  it('of an earlier version still imports, and names the rows it cannot', () => {
    const text = csv(['signal_id', 'signal', 'variable', 'type', 'requirement', 'simulation'], [cas, 'x', 'v', 't', '', ''], ['ICD-SIG-0000', 'y', 'w', '', '', '']);
    const p = sampleProject();
    const own = valueRows(p, 'FCC-A').find((r) => r.signal.id === cas) ? 'FCC-A' : 'ADC-1';
    const read = readCsv(p, own, text);
    expect(read.project.mappings).toContainEqual(expect.objectContaining({ device: own, signalId: cas, variable: 'v', type: 't', requirement: '', frameId: expect.any(String) }));
    expect(read.refused).toEqual([{ row: 3, why: `${own} neither sends nor receives ICD-SIG-0000.` }]);
  });

  it('is shown before anything changes, and applied only when confirmed', async () => {
    const { p } = bound();
    render(<ProjectProvider initial={p}><Software param="FCC-2" /></ProjectProvider>);
    const choose = () => fireEvent.change(screen.getByLabelText('CSV file to import'), {
      target: { files: [new File([csv(['signal_id', 'source', 'target', 'path'], [cas, 'ADC-L', 'hil', 'NEW_PATH'], [cas, 'ADC-L', 'xx', 'a'])], 'in.csv')] },
    });
    choose();
    const preview = await screen.findByRole('region', { name: 'CSV import preview' });
    expect(within(preview).getByRole('table', { name: 'Rows that cannot be applied' }).textContent).toContain('3No endpoint has the key xx.');
    expect(within(preview).getByRole('table', { name: 'Changes of the file' }).textContent).toContain('BENCH_CAS → NEW_PATH');
    expect(document.querySelector('table')!.ownerDocument.body.textContent).not.toContain('Applied');
    fireEvent.click(within(preview).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('region', { name: 'CSV import preview' })).toBeNull();
    expect(document.querySelector('[data-col="fsw"]')).toBeTruthy();
    expect(screen.queryByText('NEW_PATH')).toBeNull();
    choose();
    fireEvent.click(await screen.findByRole('button', { name: 'Apply 1 row' }));
    expect(screen.getByText('Applied 1 changed row of in.csv, 1 refused. Save to keep them.')).toBeTruthy();
    expect(screen.getByText('NEW_PATH')).toBeTruthy();
  });
});

describe('the mark of a receiver', () => {
  it('is R on Messages, and says receives', () => {
    render(<ProjectProvider initial={sampleProject()}><Messages param="ICD-MSG-0142" /></ProjectProvider>);
    const panel = screen.getByRole('heading', { name: 'Publishers and receivers' }).closest('section')!;
    const marks = [...panel.querySelectorAll('.msg-role.sub')];
    expect(marks.length).toBeGreaterThan(0);
    for (const m of marks) expect([m.querySelector('[aria-hidden]')!.textContent, m.querySelector('.sr-only')!.textContent]).toEqual(['R', 'receives']);
    expect(panel.textContent).not.toContain('SUB');
  });
});
