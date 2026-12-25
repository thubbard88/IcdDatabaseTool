import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SaveBar } from '../src/webview/components/SaveBar';
import { resolve } from '../src/webview/lib/bindings/resolve';
import { valueRows, withMapping, type ValueRow } from '../src/webview/lib/bindings/rows';
import { named } from '../src/storage/names';
import { designOfStored, kept } from '../src/storage/records';
import { reviewDelete } from '../src/webview/lib/deleteLru';
import { projectRequirements } from '../src/webview/lib/requirements';
import { catalogueRows, softwareFor, userOf } from '../src/webview/lib/signalCatalogue';
import { applyCsv, mappingsToCsv } from '../src/webview/lib/softwareCsv';
import { searchNames, whereOf } from '../src/webview/lib/softwareNames';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project, SoftwareMapping } from '../src/webview/model/types';
import { Software } from '../src/webview/screens/Software';
import { airData, CAS, FCCA, FSW } from './bindingsResolverFixture';
import { fromFiles, toFiles } from './present';

/** FCC-A reads the airspeed from several ADAHRS, each in a message of its own definition (issue #298). */
const SOURCES = ['ADAHRS-L', 'ADAHRS-C', 'ADAHRS-R'];
const ONE: SoftwareMapping = { device: 'FCC-A', signalId: CAS, variable: 'adc.cas', type: 'float32', requirement: '' };
const two = () => airData({ sources: 2, mappings: [ONE] });
const three = () => airData({ sources: 3, mappings: [ONE] });

const row = (p: Project, from: string): ValueRow => valueRows(p, 'FCC-A').find((r) => r.signal.id === CAS && r.from === from)!;
const name = (p: Project, from: string, value: string) => withMapping(p, row(p, from), 'variable', value);
const shown = (p: Project) => Object.fromEntries(valueRows(p, 'FCC-A').filter((r) => r.signal.id === CAS).map((r) => [r.from!, r.mapping?.variable ?? '']));
const twice = (p: Project) => resolve(p, { configurations: [{ id: 'ICD-CFG-9', name: 'x', default: 'hardware', lrus: { [FCCA]: FSW } }] }, 'ICD-CFG-9').diagnostics.filter((d) => ['written-twice', 'path-not-assigned'].includes(d.code) && d.signal === CAS);
const uses = (p: Project) => softwareFor(p, CAS).filter((u) => u.device === 'FCC-A').map((u) => [userOf(u), u.mapping?.variable ?? '']);
const software = (p: Project) => projectRequirements(p).filter((r) => r.signalId === CAS && r.allocatedTo === 'FCC-A' && r.text.includes('software'));
const problems = (p: Project) => catalogueRows(p).find((r) => r.signal.id === CAS)!.problems.filter((x) => x.includes('FCC-A'));
/** With the identifiers of every version up to 0.0.21. */
const older = ({ requirementIds: _ids, ...p }: Project): Project => p as Project;
/** Of three sources, in every order. */
const orders = SOURCES.flatMap((a) => SOURCES.filter((b) => b !== a).map((b) => [a, b, SOURCES.find((c) => c !== a && c !== b)!]));

describe('one variable for both sources, before anybody edits it', () => {
  it('is shown, checked and written into requirements as it was', () => {
    const p = two();
    expect(shown(p)).toEqual({ 'ADAHRS-L': 'adc.cas', 'ADAHRS-C': 'adc.cas' });
    expect(uses(p)).toEqual([['FCC-A', 'adc.cas']]);
    // One set of identifiers for each message, as before, and nothing about who sends.
    expect(software(p).map((r) => r.id)).toEqual(['1', '2'].flatMap((m) => ['020', '030', '040'].map((n) => `LLR-0611-FCC-A_M000${m}-${n}`)));
    // Identifiers from before 0.0.22 have one set for both.
    expect(software(older(p)).map((r) => r.id)).toEqual(['LLR-0611-FCC-A-020', 'LLR-0611-FCC-A-030', 'LLR-0611-FCC-A-040']);
    expect(software(p)[0].text).toBe('FCC-A software shall store the received value of [Calibrated Airspeed] in logical message AirData_1 in software variable adc.cas of type float32.');
    expect(mappingsToCsv(p, 'FCC-A').split('\n')[0]).toBe('signal_id,signal,variable,type,requirement,simulation');
    expect(softwareFor(airData({ sources: 2 }), CAS).filter((u) => u.device === 'FCC-A')).toHaveLength(1);
    expect(problems(airData({ sources: 2 }))).toEqual([]);
    expect(twice(p)).toHaveLength(2);
  });
  it('is not changed by typing what a row already shows', () => {
    const p = two();
    expect(name(p, 'ADAHRS-C', 'adc.cas')).toBe(p);
  });
});

describe('a variable for each source', () => {
  it.each(SOURCES.slice(0, 2))('is given to the row of %s alone, and leaves nothing to assign', (from) => {
    const p = two();
    const q = name(p, from, 'own');
    const other = SOURCES.slice(0, 2).find((x) => x !== from)!;
    expect(shown(q)).toEqual({ [from]: 'own', [other]: 'adc.cas' });
    expect(q.mappings.every((m) => m.subscriptionId !== undefined)).toBe(true);
    expect(twice(q)).toEqual([]);
  });

  it.each(orders)('of three: %s, then %s, then %s', (...order) => {
    let p = three();
    const want: Record<string, string> = Object.fromEntries(SOURCES.map((x) => [x, 'adc.cas']));
    for (const from of order) {
      p = name(p, from, `in.${from}`);
      want[from] = `in.${from}`;
      expect(shown(p)).toEqual(want);
    }
    expect(p.mappings).toHaveLength(3);
    expect(twice(p)).toEqual([]);
  });

  it.each(orders)('of three with no variable yet: %s, then %s, then %s', (...order) => {
    let p = airData({ sources: 3 });
    const want: Record<string, string> = Object.fromEntries(SOURCES.map((x) => [x, '']));
    for (const from of order) {
      p = name(p, from, `in.${from}`);
      want[from] = `in.${from}`;
      expect(shown(p)).toEqual(want);
    }
  });

  it.each([['ADAHRS-L', 'ADAHRS-C'], ['ADAHRS-C', 'ADAHRS-L']])('cleared for %s leaves that of %s', (from, other) => {
    const named = name(two(), from, 'own');
    for (const [cleared, left, value] of [[from, other, 'adc.cas'], [other, from, 'own']]) {
      const q = withMapping(name(named, cleared, ''), row(name(named, cleared, ''), cleared), 'type', '');
      expect(shown(q)).toEqual({ [cleared]: '', [left]: value });
      expect(q.mappings).toEqual([expect.objectContaining({ variable: value, subscriptionId: expect.any(String) })]);
    }
  });

  it('is kept through the files', () => {
    const q = name(two(), 'ADAHRS-C', 'own');
    expect(shown(named(fromFiles(toFiles(q))))).toEqual({ 'ADAHRS-L': 'adc.cas', 'ADAHRS-C': 'own' });
  });

  it('is named with its source by the signal, its checks, the requirements and the search', () => {
    const q = name(two(), 'ADAHRS-C', 'own');
    expect(uses(q).sort()).toEqual([['FCC-A from ADAHRS-C', 'own'], ['FCC-A from ADAHRS-L', 'adc.cas']]);
    const texts = software(q).map((r) => r.text);
    expect(texts).toContain('FCC-A software shall store the value of [Calibrated Airspeed] received from ADAHRS-L in software variable adc.cas of type float32.');
    expect(texts).toContain('FCC-A software shall store the value of [Calibrated Airspeed] received from ADAHRS-C in software variable own of type float32.');
    const ids = projectRequirements(q).map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(software(older(q)).filter((r) => r.id.endsWith('020')).map((r) => r.id)).toEqual(['LLR-0611-FCC-A-020', 'LLR-0611-LRU.FCC-A-020']);
    expect(software(older(q)).map((r) => r.text)).toContain(texts.find((t) => t.includes('variable own') && t.includes('store')));
    const old = projectRequirements(older(q)).map((r) => r.id);
    expect(new Set(old).size).toBe(old.length);
    expect(searchNames(q, 'own').map(whereOf)).toEqual(['FCC-A from ADAHRS-C']);

    const none = name(airData({ sources: 2 }), 'ADAHRS-L', 'own');
    expect(problems(none)).toEqual(['Not mapped to software in FCC-A from ADAHRS-C.']);
    expect(software(none).map((r) => r.text)).toContain('FCC-A software shall store the value of [Calibrated Airspeed] received from ADAHRS-C in software variable [TBD].');
  });

  it('keeps the other when an LRU that sends it is removed', () => {
    const q = name(two(), 'ADAHRS-C', 'own');
    const after = reviewDelete(q, designOfStored(kept(q)), 'ICD-DEV-0004').project!;
    expect(shown(after)).toEqual({ 'ADAHRS-L': 'adc.cas' });
    expect(uses(after)).toEqual([['FCC-A', 'adc.cas']]);
  });
});

describe('the CSV', () => {
  const split = () => name(two(), 'ADAHRS-C', 'own');
  const lines = (p: Project) => mappingsToCsv(p, 'FCC-A').split('\n').filter((x) => x.startsWith(CAS));

  it('goes out with both, and comes back into the project as it was or as it is now', () => {
    const csv = mappingsToCsv(split(), 'FCC-A');
    expect(lines(split()).map((x) => x.split(',')[2]).sort()).toEqual(['adc.cas', 'own']);
    for (const into of [two(), split(), airData({ sources: 2 })]) {
      const { mappings, skipped } = applyCsv(into, 'FCC-A', csv);
      expect(skipped).toBe(0);
      expect(shown({ ...into, mappings })).toEqual({ 'ADAHRS-L': 'adc.cas', 'ADAHRS-C': 'own' });
    }
  });
  it('with a row for one source leaves the other its variable', () => {
    const [head] = mappingsToCsv(split(), 'FCC-A').split('\n');
    const own = lines(split()).find((x) => x.includes(',own,'))!;
    const into = two();
    expect(shown({ ...into, mappings: applyCsv(into, 'FCC-A', `${head}\n${own}\n`).mappings })).toEqual({ 'ADAHRS-L': 'adc.cas', 'ADAHRS-C': 'own' });
  });
  it('from before, without sources, is read as it was', () => {
    const into = two();
    const { mappings, applied } = applyCsv(into, 'FCC-A', mappingsToCsv(into, 'FCC-A').replace(/adc\.cas/g, 'new'));
    expect(applied).toBeGreaterThan(0);
    expect(mappings.filter((m) => m.signalId === CAS)).toEqual([{ ...ONE, variable: 'new' }]);
  });
});

/** ADAHRS-L and ADAHRS-C send instances of one definition, ADAHRS-R a message of its own. */
function mixed(mappings: SoftwareMapping[]): Project {
  const p = airData({ sources: 3, mappings });
  const messages = p.records!.messages;
  return { ...p, records: { ...p.records!, messages: messages.map((m) => (m.id === 'ICD-MSG-0002' ? { ...m, definition: messages[0].definition } : m)) } };
}

describe('two instances of one definition beside another message', () => {
  it.each(orders)('each get their own: %s, then %s, then %s', (...order) => {
    let p = mixed([ONE]);
    for (const from of order) p = name(p, from, `in.${from}`);
    expect(shown(p)).toEqual(Object.fromEntries(SOURCES.map((x) => [x, `in.${x}`])));
    expect(twice(p)).toEqual([]);
  });
});

let now: Project;
function Spy() {
  now = useProject().project;
  return null;
}
afterEach(cleanup);

describe('on Signal bindings', () => {
  it('names one row, leaves the other, and Undo takes back exactly that', () => {
    const start = two();
    render(<ProjectProvider initial={start}><Spy /><SaveBar /><Software param="FCC-A" /></ProjectProvider>);
    const cell = (from: string) => screen.getByLabelText(new RegExp(`^Flight software for \\[Calibrated Airspeed\\] from ${from}: `));
    fireEvent.keyDown(cell('ADAHRS-C'), { key: 'Enter' });
    const box = screen.getByLabelText(/^Software variable for /) as HTMLInputElement;
    box.focus();
    fireEvent.change(box, { target: { value: 'own' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(cell('ADAHRS-C').textContent).toContain('own');
    // The one variable of both waits: it never goes to the path that is left by itself.
    expect(cell('ADAHRS-L').textContent).toBe('+ Bind');
    expect(screen.getAllByText('adc.cas')).not.toHaveLength(0);
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Undo' })); });
    expect(now.mappings).toEqual(start.mappings);
    expect(cell('ADAHRS-C').textContent).toBe('+ Bind');
    expect(screen.getByRole('button', { name: /^Assign adc\.cas to .* from ADAHRS-C$/ })).toBeTruthy();
  });
});
