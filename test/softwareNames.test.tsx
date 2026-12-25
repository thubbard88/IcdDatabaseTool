import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { objectIndex } from '../src/webview/lib/objectIndex';
import { stored } from '../src/storage/names';
import { withDesign } from '../src/storage/records';
import { arrange, catalogueRows, DEFAULT_VIEW, whyFound } from '../src/webview/lib/signalCatalogue';
import { nameText, placeOfName, searchNames, softwareNames } from '../src/webview/lib/softwareNames';
import { subscriptionOf } from '../src/webview/lib/sources';
import { exampleProject, sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project, SoftwareMapping } from '../src/webview/model/types';
import { Signals } from '../src/webview/screens/Signals';
import { Software } from '../src/webview/screens/Software';
import { threeAdcs } from './instances/fixtures';

/* Issue #267: from the name in the code, the software requirement or the simulation to the signal. */

const CAS = '[Calibrated Airspeed]';
const base = withDesign(sampleProject(), threeAdcs().d);
const cas = base.signals.find((x) => x.name === CAS)!.id;
const sources = base.messages.filter((m) => m.signalIds.includes(cas) && subscriptionOf(base, m.id, 'FCC-2') !== undefined);
const map = (variable: string, more: Partial<SoftwareMapping> = {}): SoftwareMapping => ({ device: 'FCC-2', signalId: cas, variable, type: 'float32', requirement: '', ...more });
const several: Project = { ...base, mappings: sources.map((m, i) => map(`air_${i + 1}.cas_kt`, { subscriptionId: subscriptionOf(base, m.id, 'FCC-2') })) };
const plain = sampleProject();
const FCC = plain.mappings.find((m) => m.device === 'FCC-A' && m.variable)!;
const only = (mappings: SoftwareMapping[]): Project => ({ ...plain, mappings });
afterEach(cleanup);
beforeEach(() => { location.hash = ''; });

describe('names in software', () => {
  it('lead to the row on Software, and name the source where the LRU has several', () => {
    expect(sources.length).toBeGreaterThan(1);
    const [first] = searchNames(several, 'air_1.cas_kt');
    expect(first.source).toBeTruthy();
    expect(nameText(first)).toBe(`variable air_1.cas_kt in FCC-2 from ${first.source}`);
    expect(placeOfName(first)).toEqual({ screen: 'software', param: `FCC-2~${cas}`, target: { message: sources[0].id } });
    expect(new Set(searchNames(several, 'cas_kt').map((n) => n.source)).size).toBe(sources.length);
    expect(searchNames(several, `cas_kt ${first.source}`)).toEqual([first]);
  });
  it('without several sources name none', () => {
    const [n] = searchNames(only([{ ...FCC, variable: 'q.x' }]), 'q.x');
    expect([nameText(n), placeOfName(n)]).toEqual(['variable q.x in FCC-A', { screen: 'software', param: `FCC-A~${FCC.signalId}` }]);
  });
  it('are variables, software requirements and simulation signals, and nothing for an empty field or a signal that is gone', () => {
    const p = only([{ ...FCC, variable: 'v', requirement: 'SRS-9', simulation: 'sim/x' }, { ...FCC, device: 'DCU', variable: '', requirement: ' ', simulation: undefined }, { ...FCC, signalId: 'gone', variable: 'w' }]);
    expect(softwareNames(p).map((n) => [n.kind, n.text])).toEqual([['variable', 'v'], ['software requirement', 'SRS-9'], ['simulation signal', 'sim/x']]);
  });
  it('are one for a simulation signal that several LRUs share', () => {
    const p = only(['FCC-A', 'EICAS', 'DCU', 'ADC-1'].map((device) => ({ ...FCC, device, variable: `v_${device}`, simulation: 'sim/x' })));
    const found = searchNames(p, 'sim/x');
    expect(found.map(nameText)).toEqual(['simulation signal sim/x in FCC-A, EICAS and 2 more']);
    expect(searchNames(p, 'sim/x adc-1')).toEqual(found);
  });
  it('are one where the variable and the simulation signal have the same name', () => {
    expect(searchNames(only([{ ...FCC, variable: 'same.x', simulation: 'same.x' }]), 'same.x').map((n) => n.kind)).toEqual(['variable']);
  });
  it('of an LRU that does not handle the signal any more lead to the signal', () => {
    const p = { ...only([{ ...FCC, variable: 'old.x' }]), roles: {} };
    expect(placeOfName(searchNames(p, 'old.x')[0])).toEqual({ screen: 'signals', param: FCC.signalId });
  });
  it('come with the exact one first', () => {
    const p = only([{ ...FCC, variable: 'a.cas_kt', simulation: undefined }, { ...FCC, device: 'EICAS', variable: 'cas_kt', simulation: undefined }]);
    expect(searchNames(p, 'cas_kt').map((n) => n.text)).toEqual(['cas_kt', 'a.cas_kt']);
  });
});

describe('Find Object', () => {
  const index = objectIndex(stored(several));
  it('finds a variable, with what it is for, and opens its row', () => {
    const { shown, total } = index.search('cas_kt');
    expect(total).toBe(sources.length);
    expect(shown[0]).toMatchObject({ kind: 'Variable', name: 'air_1.cas_kt', parent: `Variable of FCC-2 from ${softwareNames(several)[0].source} for ${CAS}`, place: { screen: 'software', param: `FCC-2~${cas}`, target: { message: sources[0].id } } });
  });
  it('finds each again by its key', () => {
    for (const e of index.search('cas_kt').shown) expect(index.get(e.key)).toBe(e);
  });
  it('finds simulation signals and software requirements', () => {
    const x = objectIndex(stored(only([{ ...FCC, variable: 'v.v', requirement: 'SRS-9', simulation: 'sim/x' }])));
    expect(['sim/x', 'srs-9'].map((t) => x.search(t).shown.map((e) => [e.kind, e.name]))).toEqual([[['Simulation signal', 'sim/x']], [['Requirement', 'SRS-9']]]);
  });
  it('still puts a signal first when its name is typed', () => {
    expect(index.search('calibrated airspeed').shown[0]).toMatchObject({ kind: 'Signal', name: CAS });
  });
});

describe('the search on Signals', () => {
  const rows = catalogueRows(several);
  const found = (search: string) => arrange(rows, { ...DEFAULT_VIEW, group: 'none', search }).flatMap((g) => g.rows.map((r) => r.signal.name));
  it('finds a signal by its variable and says why', () => {
    expect(found('cas_kt')).toEqual([CAS]);
    render(<ProjectProvider initial={several}><Signals /></ProjectProvider>);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'air_1.cas_kt' } });
    expect(screen.getByRole('button', { name: CAS }).closest('tr')!.textContent).toContain(`variable air_1.cas_kt in FCC-2 from ${softwareNames(several)[0].source}`);
  });
  it('gives no reason for what the row shows itself', () => {
    const row = rows.find((r) => r.signal.id === cas)!;
    expect([whyFound(row, 'airspeed'), whyFound(row, ''), whyFound(row, 'airspeed cas_kt')]).toEqual([undefined, undefined, expect.stringContaining('air_1.cas_kt')]);
  });
  it('does not put words of two names together', () => {
    const p = only([{ ...FCC, variable: 'one.xa' }, { ...FCC, device: 'EICAS', variable: 'two.xb' }]);
    const at = (search: string) => arrange(catalogueRows(p), { ...DEFAULT_VIEW, group: 'none', search }).flatMap((g) => g.rows).length;
    expect([at('one.xa'), at('one.xa two.xb')]).toEqual([1, 0]);
  });
});

it('with the example open, cas_kt leads to the signal from both searches', () => {
  const p = exampleProject();
  const { shown } = objectIndex(stored(p)).search('cas_kt');
  expect(shown.map((e) => [e.kind, e.parent.includes(CAS)])).toContainEqual(['Variable', true]);
  expect(arrange(catalogueRows(p), { ...DEFAULT_VIEW, group: 'none', search: 'cas_kt' }).flatMap((g) => g.rows.map((r) => r.signal.name))).toEqual([CAS]);
});

describe('the search on Software', () => {
  it('looks in all LRUs and goes to the row of the one chosen', async () => {
    render(<ProjectProvider initial={only([{ ...FCC, variable: 'fcc.x' }])}><Software param="ADC-1" /></ProjectProvider>);
    const box = () => screen.getByRole('searchbox', { name: 'Find in all LRUs' });
    expect(screen.queryByRole('table', { name: 'Found in all LRUs' })).toBeNull();
    fireEvent.change(box(), { target: { value: 'fcc.x' } });
    const table = within(screen.getByRole('table', { name: 'Found in all LRUs' }));
    expect(table.getAllByRole('row')).toHaveLength(2);
    fireEvent.click(table.getByRole('button', { name: 'fcc.x' }));
    expect(decodeURIComponent(location.hash)).toBe(`#/software/FCC-A~${FCC.signalId}`);
  });
  it('says when nothing matches', () => {
    render(<ProjectProvider initial={plain}><Software /></ProjectProvider>);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find in all LRUs' }), { target: { value: 'nothing.like' } });
    expect(screen.getByText(/No software variable, requirement or simulation signal matches/)).toBeTruthy();
  });
});
