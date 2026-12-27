import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOfStored, kept } from '../../src/storage/records';
import { named } from '../../src/storage/names';
import { recordProblems } from '../../src/storage/validate';
import { Shell } from '../../src/webview/App';
import { deviceUses } from '../../src/webview/lib/deviceEdit';
import { reviewDelete } from '../../src/webview/lib/deleteLru';
import { removeDevice, setValue } from '../../src/webview/lib/instances/installations';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { currentRoute, navigate } from '../../src/webview/lib/router';
import { sampleProject } from '../../src/webview/model/sample';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import type { Project } from '../../src/webview/model/types';
import { copy, done, threeAdcs, withConfiguration } from './fixtures';
import { fromFiles, toFiles } from '../present';
import { projectOf } from './project';

/* Issue #244: an installed LRU goes with all that only it has, in one step. */

const design = (p: Project) => designOfStored(kept(p));
const review = (d: InstanceDesign, id: string) => { const p = projectOf(d); return reviewDelete(p, design(p), id); };
let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project, param?: string) => { act(() => navigate('devices', param)); return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** ADC-L with variables of its receivers and of its own, a connector, and an address set for it. */
function furnished() {
  const s = threeAdcs();
  const d = copy(s.d);
  const [cas, alt] = d.signals.map((x) => x.id);
  const from = (m: number, f: number) => d.subscriptions.find((x) => x.messageId === s.messages[m] && x.device === s.fccs[f])!.id;
  d.mappings = [
    { device: s.adcs[0], signalId: cas, variable: 'own_cas', type: 'float', requirement: '' },
    { device: s.fccs[0], signalId: cas, variable: 'cas', type: 'float', requirement: '' },
    { device: s.fccs[1], signalId: cas, variable: 'cas_l', type: 'float', requirement: '', subscriptionId: from(0, 1) },
    { device: s.fccs[1], signalId: cas, variable: 'cas_c', type: 'float', requirement: '', subscriptionId: from(1, 1) },
    { device: s.fccs[1], signalId: alt, variable: 'alt', type: 'float', requirement: '' },
  ];
  d.connectors = [{ dev: s.adcs[0], ref: 'J1', type: 'DE-9', gender: 'pin', pins: { 1: ['CAN_H', 'AWG 22', '', '', ''] } }] as unknown as InstanceDesign['connectors'];
  const set = done(setValue(d, d.realizations[0].frames[0].id, 'address', { address: '0x19F' }));
  return { ...s, d: set };
}

describe('the review', () => {
  it('names what goes, who loses which source, and what stays for whom', () => {
    const s = furnished();
    const r = review(s.d, s.adcs[0]);
    expect([r.needs, r.problems]).toEqual([[], []]);
    expect(r.goes).toEqual([
      'Its use of the description ADC-500 air data 1.2', 'Its place in the group ADC, channel L', 'Its wiring: CAN1 to CAN-A',
      expect.stringMatching(/^The message ADC-L\.AirData_Status, sent on CAN-A \(ICD-PHY-\d+\)$/), expect.stringMatching(/^1 software variable: own_cas for /),
      'Its connector J1 with 1 pin', 'Its identity, power and sampling',
    ]);
    expect(r.loses.map((x) => [x.text, x.screen, x.param])).toEqual([
      [expect.stringMatching(/^FCC-1 no longer gets ADC-L\.AirData_Status\. Nothing else brings it that data\. These variables stay without a source: cas for \[[^\]]*\]\. Clear them/), 'software', 'FCC-1'],
      [expect.stringMatching(/^FCC-2 no longer gets ADC-L\.AirData_Status\. It still has ADC-C\.AirData_Status\. These variables stay without a source: cas_l for \[[^\]]*\]\. Clear them/), 'software', 'FCC-2'],
    ]);
    expect(r.stays.map((x) => x.text)).toEqual(['The description ADC-500 air data stays for ADC-C and ADC-R.', 'The message definition AirData_Status stays for ADC-C and ADC-R.']);
  });

  it('says so when nothing uses the interface, the bus or the signals any more', () => {
    const s = threeAdcs();
    let d = copy(s.d);
    d.devices.find((x) => x.id === s.fccs[3])!.ports = [];
    d.subscriptions = d.subscriptions.filter((x) => x.device !== s.fccs[3] && x.device !== s.fccs[2]);
    d.devices.find((x) => x.id === s.fccs[2])!.ports = [];
    for (const id of s.adcs.slice(0, 2)) d = done(removeDevice(d, id));
    const { stays } = review(d, s.adcs[2]);
    expect(stays.map((x) => x.text)).toEqual([
      'The description ADC-500 air data stays, and nothing uses it any more.', 'The message definition AirData_Status stays, and nothing uses it any more.',
      'CAN-C stays, and no LRU is wired to it any more.', expect.stringMatching(/^\d signals stay in the catalogue, and no message carries them any more: /),
    ]);
  });

  it('names the input that is left empty', () => {
    const s = withConfiguration();
    const r = review(s.d, s.units[0]);
    expect(r.loses.map((x) => x.text)).toEqual(['ADC-L no longer gets CFG-1.Aircraft_Configuration at Configuration. Nothing else brings it that data.']);
    expect(r.project).toBeDefined();
  });

  it('takes a working definition along that only this LRU sends, and says so', () => {
    const s = threeAdcs({ released: false });
    const d = copy(s.d);
    const own = { ...copy(d.definitions[0]), id: 'ICD-DEF-9999' };
    own.revisions[0] = { ...own.revisions[0], id: 'ICD-DEF-9999-R1', name: 'Only_Mine', encodings: [] };
    d.definitions.push(own);
    d.messages.push({ id: 'ICD-MSG-9999', definition: 'ICD-DEF-9999-R1', publisher: s.fccs[0] });
    const r = review(d, s.fccs[0]);
    expect(r.goes).toContain('The definition of Only_Mine, which nothing else sends');
    expect(done(removeDevice(d, s.fccs[0])).definitions.map((x) => x.id)).toEqual([s.definition.replace(/-R\d+$/, '')]);
    d.definitions.at(-1)!.revisions[0].state = 'released';
    expect(done(removeDevice(d, s.fccs[0])).definitions).toHaveLength(2);
  });

  it('agrees with the edit about what stands in the way, for every LRU of the sample', () => {
    const p = projectOf(design(sampleProject()));
    const d = design(p);
    const seen = p.devices.map((x) => {
      const { needs, problems, project } = reviewDelete(p, d, x.uid!);
      expect(problems).toEqual([]);
      expect(needs.length > 0).toBe(removeDevice(d, x.uid!).problems.length > 0);
      if (project) { expect(deviceUses(project, x.id)).toEqual([]); expect(recordProblems(design(project))).toEqual(recordProblems(d)); }
      return needs.length > 0;
    });
    expect(new Set(seen)).toEqual(new Set([true, false]));
  });

  it('leaves a message that several LRUs publish, and says that it has to be settled', () => {
    const s = threeAdcs();
    const d = copy(s.d);
    const m = d.messages[0];
    delete m.publisher; delete m.output;
    m.publishersToSettle = s.adcs.slice(0, 2);
    const r = review(d, s.adcs[0]);
    expect(r.needs).toEqual([{ text: 'It publishes AirData_Status', screen: 'routing', param: m.id }]);
    expect(r.project).toBeUndefined();
  });
});

describe('Delete on the page of an LRU', () => {
  it('takes it out with all it has in one edit, says what is then open, and Undo brings all of it back', async () => {
    const s = furnished();
    const p = projectOf(s.d);
    const before = design(p);
    open(p, 'ADC-L');
    press('Delete ADC-L');
    const box = screen.getByRole('alertdialog', { name: 'Delete ADC-L?' });
    expect(document.activeElement).toBe(within(box).getByRole('button', { name: 'Keep it' }));
    expect(within(box).getByText(/The variable cas_l of FCC-2 is for a source that is gone/)).toBeTruthy();
    expect(within(box).getByText(/errors? open after this/)).toBeTruthy();
    expect(now.edits).toBe(0);
    fireEvent.click(within(box).getByRole('button', { name: 'Confirm delete' }));
    expect(now.edits).toBe(1);
    expect(screen.getByText(/Deleted ADC-L\. Undo brings it back/)).toBeTruthy();
    const d = design(now.project);
    expect(d.devices.map((x) => x.name)).not.toContain('ADC-L');
    expect([d.messages.length, d.realizations.length, d.subscriptions.length, d.connectors.length]).toEqual([2, 2, 4, 0]);
    expect(d.mappings.map((x) => x.variable)).toEqual(['cas', 'cas_l', 'cas_c', 'alt']);
    expect(d.interfaces).toEqual(before.interfaces);
    const again = named(fromFiles(toFiles(now.project)));
    expect(again.devices).toEqual(now.project.devices);
    expect(again.roles).toEqual(now.project.roles);
    act(() => now.undo());
    expect(design(now.project)).toEqual(before);
  });

  it('is where a message leads that cannot be deleted while its LRU sends it', async () => {
    const s = threeAdcs();
    act(() => navigate('messages', s.messages[0]));
    render(<ProjectProvider initial={projectOf(s.d)}><Grab /><Shell /></ProjectProvider>);
    press('Delete message of ADC-L');
    const box = screen.getByRole('alertdialog', { name: /cannot be deleted/ });
    fireEvent.click(within(box).getByRole('link', { name: 'delete ADC-L' }));
    await waitFor(() => expect(currentRoute()).toMatchObject({ screen: 'devices', param: s.adcs[0], target: { show: 'delete' } }));
    expect(await screen.findByRole('alertdialog', { name: 'Delete ADC-L?' })).toBeTruthy();
    expect(now.edits).toBe(0);
    press('Keep it');
    act(() => now.update((p) => ({ ...p, signals: [...p.signals] })));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
