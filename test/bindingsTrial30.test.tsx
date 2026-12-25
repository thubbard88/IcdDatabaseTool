// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { bindingEffect, changedNames, variablesAside } from '../src/webview/lib/bindings/follow';
import { pathsOfLru } from '../src/webview/lib/bindings/paths';
import { pendingItems } from '../src/webview/lib/changes';
import { subscribe } from '../src/webview/lib/designEdits';
import { impactOf } from '../src/webview/lib/impact';
import { CsvPreview } from '../src/webview/components/bindings/CsvPreview';
import { SetAside } from '../src/webview/components/bindings/SetAside';
import { InventoryPanel } from '../src/webview/components/replaceLru/ReplacementStep';
import { pathText } from '../src/webview/lib/bindings/pathText';
import { bindingsToCsv } from '../src/webview/lib/bindings/csv';
import { FILES } from '../src/webview/lib/files';
import { saveType } from '../src/webview/lib/interfaces';
import {
  checkedText, connectionsOf, leftOpen, LEAVE, newReplacement, replaced, reviewReplacement, TAKE_OFF, withSuggestions, withType, type ReplaceDraft,
} from '../src/webview/lib/replaceLru';
import { navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { DeviceType, PortType, Project, SoftwareMapping } from '../src/webview/model/types';
import { hardware } from './addSignalFixture';
import { fromFiles, toFiles } from './present';

/* Faults that a trial of 0.0.29 found before its release. */

const can = (id: string): PortType => ({ id, protocol: 'CAN', variant: 'CAN 2.0B', direction: 'Bidirectional', rates: [250_000, 500_000] });
const NEXT: DeviceType = { id: 'ICD-LRU-0090', name: 'ADC mark two', ports: [can('X1'), can('X2'), { id: 'OUT-7', protocol: 'ARINC 429', direction: 'Transmit', rates: [100_000] }] };

describe('a variable that Replace LRU sets aside', () => {
  /** ADC-1 reads what CAN-A brings it, with a variable there. */
  function start(withPath: boolean): Project {
    const sending = named(fromFiles(toFiles(saveType(hardware(), NEXT))));
    const reads = sending.realizations.filter((r) => ['CAN-A', 'CAN-B'].includes(r.bus) && !r.example && !sending.roles[r.messageId]?.['ADC-1']).map((r) => ({ messageId: r.messageId, device: 'ADC-1' }));
    const p = subscribe(sending, reads);
    const x = pathsOfLru(p, 'ADC-1').flatMap((v) => v.paths).find((v) => v.port !== undefined && v.bus === 'CAN-A')!;
    const at = withPath ? { frameId: x.frameId, port: x.port } : {};
    return { ...p, mappings: [{ device: 'ADC-1', signalId: x.signalId, subscriptionId: x.subscriptionId, ...at, variable: 'adc429.cas', type: '', requirement: '' }] };
  }
  /** Another LRU in the place of ADC-1, with its CAN-A connection taken off. */
  function draft(p: Project): ReplaceDraft {
    const old = p.devices.find((d) => d.id === 'ADC-1')!;
    const fresh = newReplacement(p, { device: old.uid });
    const s = withSuggestions(p, { ...withType(fresh, NEXT.id), identity: 'new', device: { name: 'ADC-9', title: '' } });
    const to = Object.fromEntries(connectionsOf(p, old).map((c) => [c.key, c.bus === 'CAN-A' ? TAKE_OFF : c.bus === 'CAN-B' ? 'X2' : s.map[c.key] ?? LEAVE]));
    const m = { ...s, map: to };
    const o = { ...m, openOk: leftOpen(p, m) };
    return { ...o, checkedFor: checkedText(p, o) };
  }

  it.each([['with its path', true], ['without a path', false]])('is named in the review and after the edit, %s', (_, withPath) => {
    const p = start(withPath);
    expect(variablesAside(p)).toEqual([]);
    const d = draft(p);
    const q = replaced(p, d);
    expect(q.devices.some((x) => x.id === 'ADC-9')).toBe(true);
    const line = '1 software variable will be set aside: adc429.cas of ADC-9. It is kept.';
    expect(reviewReplacement(p, d).bindings).toContain(line);
    expect(bindingEffect(p, q, true)).toContain('1 software variable was set aside: adc429.cas of ADC-9. It is kept.');
    expect(changedNames(p, q).variables.map((x) => x.record.variable)).toEqual(['adc429.cas']);
  });
});

describe('the impact of a change to the variable of one path', () => {
  /** ADC-1 sends the airspeed on A429-TX3 and on CAN-A. */
  const p = named(fromFiles(toFiles(sampleProject())));
  const [tx3, can] = ['A429-TX3', 'CAN-A'].map((bus) => pathsOfLru(p, 'ADC-1').flatMap((v) => v.paths).find((x) => x.bus === bus && p.signals.find((y) => y.id === x.signalId)!.name === '[Calibrated Airspeed]')!);
  const at = (x: typeof tx3, variable: string) => ({ device: 'ADC-1', signalId: x.signalId, frameId: x.frameId, variable, type: 'float32', requirement: '' });
  const A = (name: string) => at(tx3, name);
  const B = (name: string) => at(can, name);
  const rows = (was: SoftwareMapping[], is: SoftwareMapping[]) => {
    const committed = { ...p, mappings: was };
    const now = { ...committed, committed: committed as unknown as Project['committed'], mappings: is };
    const all = impactOf(now, pendingItems(now)).rows.filter((r) => r.device === 'ADC-1' && r.signalId === tx3.signalId);
    return Object.fromEntries(all.map((r) => [r.bus, [r.action, r.natures.join()]]));
  };

  it('marks that path, and no other', () => {
    const was = [A('a'), B('b')];
    expect(rows(was, [A('a'), B('renamed')])).toEqual({ 'A429-TX3': ['None', ''], 'CAN-A': ['Update', 'Software'] });
    // Also what does not show in the name.
    expect(rows(was, [{ ...A('a'), type: 'float64' }, B('b')])).toEqual({ 'A429-TX3': ['Update', 'Software'], 'CAN-A': ['None', ''] });
  });

  it('marks a path that got a variable or lost one', () => {
    const got = rows([A('a')], [A('a'), B('b')]);
    expect(got['CAN-A']).toEqual(['Update', 'Software']);
    expect(got['A429-TX3']).toEqual(['None', '']);
    // One name for the value became the name of one path, so the other has none any more.
    const { frameId: _f, ...bare } = A('a');
    expect(rows([bare], [A('a')])['CAN-A']).toEqual(['Unknown', 'Software']);
  });
});

describe('Import and export', () => {
  it('says that the software CSV is shown before it changes anything', () => {
    act(() => navigate('baselines', FILES));
    render(<ProjectProvider initial={sampleProject()}><Shell /></ProjectProvider>);
    expect(document.body.textContent).toContain('CSV file. You choose it on Signal bindings, and see every change before it is applied.');
    expect(document.body.textContent).not.toContain('without a preview');
    cleanup();
  });
});

describe('where the path is named', () => {
  const p = named(fromFiles(toFiles(sampleProject())));
  const [tx3, can] = ['A429-TX3', 'CAN-A'].map((bus) => pathsOfLru(p, 'ADC-1').flatMap((v) => v.paths).find((x) => x.bus === bus && p.signals.find((y) => y.id === x.signalId)!.name === '[Calibrated Airspeed]')!);
  const variable = (x: typeof tx3, name: string) => ({ device: 'ADC-1', signalId: x.signalId, frameId: x.frameId, variable: name, type: 'float32', requirement: '' });
  const project: Project = { ...p, mappings: [variable(tx3, 'adc429.cas'), variable(can, 'adc_l.cas')] };
  const show = (element: ReactNode, of: Project = project) => render(<ProjectProvider initial={of}>{element}</ProjectProvider>);

  it('in step 1 of Replace LRU', () => {
    show(<InventoryPanel base={project} device={project.devices.find((d) => d.id === 'ADC-1')!} />);
    expect(document.body.textContent).toContain(`[Calibrated Airspeed] as adc429.cas on ${pathText(project, tx3)}, [Calibrated Airspeed] as adc_l.cas on ${pathText(project, can)}`);
    cleanup();
  });

  it('in the preview of a CSV file', () => {
    const file = bindingsToCsv(project, 'ADC-1').replaceAll('adc429.cas', 'renamed');
    show(<CsvPreview device="ADC-1" name="a.csv" text={file} onDone={() => {}} />);
    const table = screen.getByRole('table', { name: 'Changes of the file' });
    expect(within(table).getAllByRole('columnheader').map((x) => x.textContent)).toContain('Path');
    expect(table.textContent).toContain(pathText(project, tx3));
    cleanup();
  });

  it('in Set aside, also when the frame is gone', () => {
    const gone = { ...project, mappings: [{ ...variable(tx3, 'lost'), frameId: 'ICD-PHY-9999-F1' }] };
    show(<SetAside />, gone);
    expect(document.body.textContent).toContain('Was on frame ICD-PHY-9999-F1, which is not in the design');
    cleanup();
    // The frame is there and no longer carries it, as far as this LRU sends.
    show(<SetAside />, { ...project, mappings: [{ ...variable(tx3, 'other'), device: 'FCC-A' }] });
    expect(document.body.textContent).toContain(`Was on ${tx3.bus} · `);
    cleanup();
  });
});
