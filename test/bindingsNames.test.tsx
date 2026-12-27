// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli/run';
import { designOf } from '../src/storage/migrate';
import { named, stored } from '../src/storage/names';
import { bindingsOf, valueOf } from '../src/webview/lib/bindings/bound';
import { integrationChecksum } from '../src/webview/lib/bindings/data';
import { addBinding, addTarget, changeBinding } from '../src/webview/lib/bindings/edit';
import { catalogueOf, importNames, readCatalogue, readChannels, resolveNames, type Looked } from '../src/webview/lib/bindings/names';
import { searchAll } from '../src/webview/lib/bindings/search';
import { valueRows } from '../src/webview/lib/bindings/rows';
import { approvalStates, approve } from '../src/webview/lib/approvals';
import { candidateOf } from '../src/webview/lib/baselines';
import { pendingChanges } from '../src/webview/lib/changes';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { Endpoints } from '../src/webview/screens/Endpoints';
import { Software } from '../src/webview/screens/Software';
import { loadReadOnly } from '../src/storage/readOnly';
import { opened } from '../src/storage/records';
import { folderOf, scratch } from './cliFolder';
import { made, seeded } from './integrationFixture';

const PRIMARY = 'ADC_L_CAS_KTS';
const [SECOND, THIRD] = ['ADAHRS_L_CAS_KT', 'ADC1_CAS'];
const CAS = '[Calibrated Airspeed]';

/** The sample with a recorder that has the three names of the issue for one value. */
function recorded(base: Project = sampleProject()): { p: Project; target: string; id: string } {
  const n = seeded();
  const rec = made(addTarget(named(base), { key: 'fti', name: 'FTI', kind: 'observer', names: 'target' }, n));
  const row = valueRows(rec.project, 'FCC-A').find((r) => r.signal.name === CAS)!;
  const bound = made(addBinding(rec.project, { target: rec.id, ...valueOf(rec.project, row), path: PRIMARY, type: 'float32', unit: 'kt', point: 'wire', sample: 'update', alternates: [SECOND, THIRD] }, n));
  return { p: bound.project, target: rec.id, id: bound.id };
}
const looked = (p: Project, target: string, list: string): Looked['found'] => resolveNames(catalogueOf(p, target).catalogue, readChannels(list))[0].found;

describe('the lookup of names', () => {
  const { p, target, id } = recorded();

  it('takes the primary name, then the alternates in their order, whatever the order of the list', () => {
    expect(looked(p, target, [THIRD, SECOND, PRIMARY].join('\n'))).toMatchObject({ status: 'resolved', name: PRIMARY, as: 'primary', checked: false });
    expect(looked(p, target, [THIRD, SECOND].join('\n'))).toMatchObject({ status: 'resolved', name: SECOND, as: 'alternate' });
    const earlier = catalogueOf(p, target).catalogue;
    const reordered = made(changeBinding(p, id, { alternates: [THIRD, SECOND] })).project;
    expect(looked(reordered, target, [SECOND, THIRD].join('\n'))).toMatchObject({ name: THIRD });
    // The catalogue that was exported before gives the result of before.
    expect(resolveNames(earlier, readChannels([SECOND, THIRD].join('\n')))[0].found).toMatchObject({ name: SECOND });
    expect(catalogueOf(reordered, target).catalogue.sha256).not.toBe(earlier.sha256);
  });

  it('says Missing with the names tried, Ambiguous and Incompatible, and never goes on from a name that is there', () => {
    expect(looked(p, target, 'adc_l_cas_kts\nADC_L_CAS\n ADC1_CAS_2')).toEqual({ status: 'missing', tried: [PRIMARY, SECOND, THIRD] });
    expect(looked(p, target, `name,unit\n${PRIMARY},kt\n${SECOND},kt\n${PRIMARY},kt`)).toMatchObject({ status: 'ambiguous', name: PRIMARY, candidates: [{ row: 2 }, { row: 4 }] });
    expect(looked(p, target, `name;unit;type\n${PRIMARY};m/s;float32\n${SECOND};kt;float32`)).toMatchObject({ status: 'incompatible', name: PRIMARY });
    expect(looked(p, target, `name,type\n${PRIMARY},float64\n${SECOND},float32`)).toMatchObject({ status: 'incompatible', name: PRIMARY });
    // Another spelling of the unit, and a type that the expected one holds, fit.
    expect(looked(p, target, `name,unit,type\n${PRIMARY},kts,int16`)).toMatchObject({ status: 'resolved', checked: true });
    const optional = made(changeBinding(p, id, { optional: true })).project;
    expect([p, optional].map((x) => resolveNames(catalogueOf(x, target).catalogue, [])[0].level)).toEqual(['error', 'warning']);
  });
});

describe('the rules of the names', () => {
  const { p, target, id } = recorded();
  const refused = (patch: Parameters<typeof changeBinding>[2]) => changeBinding(p, id, patch).refused;

  it('keeps the primary name, and every name apart from the others', () => {
    expect(refused({ path: '  ' })).toMatch(/primary name cannot be empty/);
    expect(refused({ alternates: [PRIMARY] })).toMatch(/is there already/);
    expect(refused({ alternates: ['X', 'X'] })).toMatch(/is there already/);
    expect(refused({ alternates: [' '] })).toMatch(/cannot be empty/);
    const row = valueRows(p, 'FCC-A').find((r) => r.signal.name !== CAS && r.role === 'Receives')!;
    const at = { target, ...valueOf(p, row), point: 'wire' as const, sample: 'update' as const };
    expect(addBinding(p, { ...at, path: THIRD }).refused).toBe(`Another binding of this recorder uses the name ${THIRD}.`);
    expect(addBinding(p, { ...at, path: 'NEW', alternates: [PRIMARY] }).refused).toMatch(/uses the name/);
  });

  it('changes neither the checksum of the design nor an approval when a channel is renamed', () => {
    // An approval needs a design with nothing uncommitted.
    const sample = sampleProject();
    const clean = recorded(stored({ ...sample, committed: designOf(stored(sample)), commitDraft: '' })).p;
    const approved = approve(clean, candidateOf(clean), clean.approvals[0], 'R. Viewer', '2026-05-06T07:00:00Z').project;
    const renamed = made(changeBinding(approved, approved.signalBindings![0].id, { path: 'ADC_L_CAS_NEW', alternates: [PRIMARY, SECOND, THIRD] })).project;
    expect(pendingChanges(renamed)).toEqual(pendingChanges(approved));
    expect(candidateOf(renamed).checksum).toBe(candidateOf(approved).checksum);
    expect(approvalStates(renamed)).toEqual(approvalStates(approved));
    expect(approvalStates(renamed)[0].current).toBeDefined();
    expect(integrationChecksum(renamed)).not.toBe(integrationChecksum(approved));
  });

  it('is found by the search under an earlier name', () => {
    expect(searchAll(p, THIRD).map((x) => [x.text, x.what])).toContainEqual([THIRD, 'FTI earlier name']);
  });
});

describe('the catalogue', () => {
  const { p, target, id } = recorded();

  it('brings names and their order back, and changes nothing else', () => {
    const { text, catalogue } = catalogueOf(p, target);
    expect(catalogue).toMatchObject({ format: 'icd-workbench-names', formatVersion: 1, target: { key: 'fti' } });
    expect(catalogue.names[id]).toMatchObject({ primary: PRIMARY, alternates: [SECOND, THIRD], unit: 'kt', type: 'float32', optional: false });
    expect(readCatalogue(text).edited).toBe(false);
    const lost = made(changeBinding(p, id, { path: 'OTHER', alternates: [], note: 'kept' })).project;
    const back = importNames(lost, target, text);
    expect(back.changes).toHaveLength(1);
    expect(back.project.signalBindings![0]).toMatchObject({ path: PRIMARY, alternates: [SECOND, THIRD], note: 'kept' });
    expect(catalogueOf(back.project, target).catalogue.names).toEqual(catalogue.names);
    expect(importNames(p, target, text).changes).toEqual([]);
  });

  it('lets two bindings exchange their names, refuses one that would break a rule, and says who is unknown', () => {
    const row = valueRows(p, 'FCC-A').find((r) => r.signal.name !== CAS && r.role === 'Receives')!;
    const two = made(addBinding(p, { target, ...valueOf(p, row), path: 'TWO', point: 'wire', sample: 'update' }));
    const c = JSON.parse(catalogueOf(two.project, target).text);
    c.names[id] = { ...c.names[id], primary: 'TWO', alternates: [] };
    c.names[two.id] = { ...c.names[two.id], primary: PRIMARY, alternates: [] };
    c.names['ICD-BND-999999'] = { ...c.names[id], primary: 'GONE' };
    const swapped = importNames(two.project, target, JSON.stringify(c));
    expect([swapped.changes.length, swapped.edited, swapped.refused.map((r) => r.why)]).toEqual([2, true, ['GONE: this recorder has no binding ICD-BND-999999.']]);
    c.names[id].primary = PRIMARY;
    expect(importNames(two.project, target, JSON.stringify(c)).refused[0].why).toMatch(/uses the name/);
    expect(() => importNames(p, 'ICD-TGT-000000', JSON.stringify(c))).toThrow('another recorder');
    expect(() => readCatalogue('{}')).toThrow('not a catalogue');
    expect(() => readCatalogue('x')).toThrow('not JSON');
  });
});

describe('icd-workbench names', () => {
  const dir = mkdtempSync(join(tmpdir(), 'icd-names-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name: string, text: string) => { writeFileSync(join(dir, name), text); return join(dir, name); };

  it('exports the catalogue of the page, and resolves a list with the same function', async () => {
    const { p, target } = recorded();
    const out = join(scratch(), 'names.json');
    const folder = await folderOf(p);
    const exported = await run(['names', 'export', folder, '--target', 'FTI', '--out', out]);
    expect(exported.code, exported.stderr).toBe(0);
    expect(readCatalogue(readFileSync(out, 'utf8')).catalogue.names).toEqual(catalogueOf(named(opened((await loadReadOnly(folder))!.project)), target).catalogue.names);

    const found = await run(['names', 'resolve', '--catalogue', out, '--channels', file('a.txt', `${THIRD}\n${SECOND}`), '--json']);
    expect(found.code).toBe(0);
    expect(JSON.parse(found.stdout)).toMatchObject({ names: [{ status: 'resolved', name: SECOND, as: 'alternate' }] });
    const none = await run(['names', 'resolve', '--catalogue', out, '--channels', file('b.txt', 'x')]);
    expect([none.code, none.stdout.includes(`Missing: none of ${PRIMARY}, ${SECOND}, ${THIRD} is in the list.`)]).toEqual([20, true]);
    expect((await run(['names', 'resolve', '--catalogue', file('c.json', readFileSync(out, 'utf8').replace(SECOND, 'Z')), '--channels', join(dir, 'a.txt')])).stderr).toContain('changed after it was made');
    expect((await run(['names', 'resolve', '--catalogue', out])).code).toBe(2);
    expect((await run(['names', 'resolve', 'folder', '--catalogue', out, '--channels', out])).code).toBe(2);
  });
});

describe('names on the page', () => {
  let now: Project;
  function Spy() {
    now = useProject().project;
    return null;
  }
  beforeEach(() => { window.location.hash = ''; });
  afterEach(cleanup);
  const FROM = `${CAS} from ADC-1`;
  const open = () => {
    const at = recorded();
    render(<ProjectProvider initial={at.p}><Spy /><Software param="FCC-A" /></ProjectProvider>);
    act(() => screen.getByLabelText(/^FTI for \[Calibrated Airspeed\] from ADC-1: /).focus());
    return at;
  };
  const names = () => bindingsOf(now, now.targets![0].id, valueRows(now, 'FCC-A').find((r) => r.signal.name === CAS)!).map((b) => [b.path, ...(b.alternates ?? [])])[0];
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const type = (label: string, value: string) => {
    const el = screen.getByLabelText(label) as HTMLInputElement;
    el.focus();
    fireEvent.change(el, { target: { value } });
    fireEvent.keyDown(el, { key: 'Enter' });
  };

  it('adds, moves, removes and makes primary, and offers the old name after a rename', () => {
    open();
    click(`Move up ${THIRD}`);
    expect(names()).toEqual([PRIMARY, THIRD, SECOND]);
    click(`Move down ${THIRD}`);
    click(`Make primary ${THIRD}`);
    expect(names()).toEqual([THIRD, PRIMARY, SECOND]);
    click(`Remove ${SECOND}`);
    fireEvent.change(screen.getByLabelText(`Another earlier name of ${FROM}`), { target: { value: 'OLDEST' } });
    click('Add');
    expect(names()).toEqual([THIRD, PRIMARY, 'OLDEST']);
    type(`Primary name of ${FROM}`, 'RENAMED');
    click(`Keep ${THIRD} as the first alternate name`);
    expect(names()).toEqual(['RENAMED', THIRD, PRIMARY, 'OLDEST']);
    fireEvent.change(screen.getByLabelText(`Another earlier name of ${FROM}`), { target: { value: 'RENAMED' } });
    click('Add');
    expect(screen.getByRole('alert').textContent).toContain('is there already');
  });

  it('tests against a channel list, and imports names after a preview', async () => {
    const { p, target, id } = open();
    // The names of its channels are under the Details of the recorder.
    cleanup();
    render(<ProjectProvider initial={now}><Spy /><Endpoints param={target} /></ProjectProvider>);
    fireEvent.click(screen.getByRole('button', { name: /^Details of / }));
    click('Names of channels…');
    const give = async (label: string, name: string, text: string) => {
      await act(async () => { fireEvent.change(screen.getByLabelText(label), { target: { files: [new File([text], name)] } }); });
    };
    await give('Channel list for FTI', 'flight.csv', `name,unit\n${SECOND},m/s`);
    const test = within(screen.getByRole('region', { name: 'Test of the names' }));
    expect(test.getByRole('status').textContent).toContain('1 name looked up, 1 unresolved');
    expect(test.getByRole('table').textContent).toContain(`Incompatible: ${SECOND} in row 2`);

    const c = JSON.parse(catalogueOf(p, target).text);
    c.names[id].primary = 'FROM_FILE';
    await give('Catalogue to import for FTI', 'names.json', JSON.stringify(c));
    expect(names()[0]).toBe(PRIMARY);
    click('Apply names');
    expect(names()).toEqual(['FROM_FILE', SECOND, THIRD]);
  });
});
