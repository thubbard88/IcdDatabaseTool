import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exampleProject } from '../src/webview/model/sample';
import { named, stored } from '../src/storage/names';
import { kept, opened } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { WayBack } from '../src/webview/components/combine/WayBack';
import { combine, newCombination, withPairs, withPorts, withSetting } from '../src/webview/lib/combine';
import { designIn, planFor, reviewCombination } from '../src/webview/lib/combineReview';
import { COMBINE_LRUS, combineGuide } from '../src/webview/lib/combineSession';
import { parseCsv } from '../src/webview/lib/csv';
import { keptText, restoreDrafts } from '../src/webview/lib/guided';
import { toInstances, toMessages } from '../src/webview/lib/instances/form';
import { navigate } from '../src/webview/lib/router';
import * as files from '../src/webview/lib/saveFile';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Design, Project } from '../src/webview/model/types';
import { checksum } from '../src/model/keys';
import { done, giver } from './instances/fixtures';
import { useLocalView } from './instances/localView';
import { ADC1, ADC2, ADC3, results, STATUS, threeCopies } from './instances/threeCopies';

/* "I have ADC-1, ADC-2 and ADC-3, entered one by one. Make them three installations of one interface", through the whole app. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const project = (change: (d: Design) => void = () => {}): Project => {
  const d = threeCopies();
  change(d);
  const { records: _r, ...rest } = stored(exampleProject());
  return named({ ...rest, ...d, committed: d, history: [], baselines: [] } as Project);
};
const open = (p: Project, param?: string) => { act(() => navigate('devices', param)); return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const tick = (name: RegExp) => fireEvent.click(screen.getByRole('checkbox', { name }));
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const next = () => press('Continue');
const applyButton = () => screen.getByRole('button', { name: 'Apply to working copy' }) as HTMLButtonElement;
const accept = () => { const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box) fireEvent.click(box); };

const toMessagesStep = () => { press('Combine ADC-1 with others'); tick(/^ADC-2/); tick(/^ADC-3/); next(); type('Name of the type', 'ADC-500'); next(); };
const toReview = () => { toMessagesStep(); next(); press('Let each LRU set its frame ID'); next(); next(); press('Continue to review'); };

beforeEach(() => { combineGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); combineGuide.end(); vi.restoreAllMocks(); });

describe('combining three LRUs', () => {
  it('goes from the first LRU to one edit that calculates as before, and Undo takes all of it back', () => {
    const p = project();
    open(p, ADC1);
    toReview();
    expect(title()).toBe('Review and apply');
    expect(now.project).toBe(p);
    const { names } = planFor(p, combineGuide.current()!.draft);
    accept();
    fireEvent.click(applyButton());
    expect(title()).toBe('ADC-1, ADC-2 and ADC-3 have one description in the working copy');
    expect(now.edits).toBe(1);
    const [before, after] = [designIn(p), designIn(now.project)];
    expect(new Set(after.devices.filter((x) => [ADC1, ADC2, ADC3].includes(x.id)).map((x) => x.interfaceRevision)).size).toBe(1);
    expect(names.length).toBe(4);
    expect(results(after, names)).toEqual(results(before, names));
    press('Undo all of it');
    expect(now.project).toBe(p);
    expect(title()).toBe('Review and apply');
  });
  it('is kept as it was applied through saving and opening', () => {
    open(project(), ADC1);
    toReview(); accept();
    fireEvent.click(applyButton());
    const again = named(opened(kept(now.project)));
    expect(checksum(designIn(again))).toBe(checksum(designIn(now.project)));
  });
  it('does not go on while something is in the way, and takes the focus to what settles it', async () => {
    open(project(), ADC1);
    toMessagesStep(); next();
    expect(title()).toBe('Settle the differences');
    expect(screen.getByText('1 difference in the way. Say for each what becomes of it.')).toBeTruthy();
    next();
    expect(title()).toBe('Settle the differences');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Let each LRU set its frame ID' })));
    press('Let each LRU set its frame ID');
    expect(within(screen.getByRole('table', { name: 'Differences of AirData_Status' })).getByText('Set for this LRU')).toBeTruthy();
    press('Take back: frame ID of AirData_Status');
    press('Keep the encoding of ADC-2 on CAN-A');
    expect(screen.getByText('Encoding added')).toBeTruthy();
    next();
    expect(title()).toBe('Define the description');
  });
  it('leads to the message whose requirements differ', () => {
    open(project((d) => { d.messages.find((m) => m.id === STATUS[2])!.requirements = []; }), ADC1);
    toMessagesStep(); next();
    press('Open the message of ADC-3');
    expect(window.location.hash).toContain(STATUS[2]);
    expect(screen.getByRole('region', { name: 'Combination draft' })).toBeTruthy();
    press('Back to the draft');
    press('Do not share it');
    type('Message of ADC-3 that is AirData_Status', '+none');
    next(); press('Let each LRU set its frame ID'); next();
    expect((screen.getByRole('checkbox', { name: 'Every LRU needs AirData_Status' }) as HTMLInputElement).disabled).toBe(true);
  });
  it('refuses hardware that cannot send what they send', () => {
    const with1 = (direction: 'Transmit' | 'Receive') => {
      const p = project((d) => {
        d.deviceTypes = [...(d.deviceTypes ?? []), { id: 'ICD-LRU-0900', name: 'ADC-500', ports: [{ id: 'CAN1', protocol: 'CAN', direction, dataRates: [500000] }, { id: 'A429 TX3', protocol: 'ARINC 429', direction: 'Transmit' }] } as never];
        const adc = d.devices.find((x) => x.id === ADC2)!;
        adc.typeId = 'ICD-LRU-0900';
      });
      const d = designIn(p);
      const x = withSetting(withPairs(d, withPorts(d, { ...newCombination({ model: ADC1 }), others: [ADC2, ADC3], name: 'Air data' })), STATUS[0], 'address', true);
      return reviewCombination(p, x).blocking.map((b) => [b.step, b.problem.text]);
    };
    expect(with1('Transmit')).toEqual([]);
    expect(with1('Receive')).toEqual([[2, expect.stringMatching(/^With this hardware .* would be delivered another way: .*Choose other ports or another LRU type\.$/)]]);
  });
  it('keeps the focus on what is left to do when a decision takes its button away', () => {
    open(project(), ADC1);
    toMessagesStep(); next(); press('Let each LRU set its frame ID');
    expect(document.activeElement?.textContent).toBe('Nothing stands in the way.');
    press(/^Take back: frame ID/);
    expect(document.activeElement?.textContent).toMatch(/^1 difference in the way/);
  });
  it('says the chosen message in full, which a closed list may cut off', () => {
    open(project(), ADC1);
    toMessagesStep();
    expect((screen.getByLabelText('Message of ADC-2 that is AirData_Status') as HTMLSelectElement)).toHaveProperty('value', STATUS[1]);
    expect(document.getElementById(screen.getByLabelText('Message of ADC-2 that is AirData_Status').getAttribute('aria-describedby')!)?.textContent).toBe('AirData_Status_2 (ICD-MSG-1422) has the same 6 signals and layout.');
  });
  it('exports the names as CSV', () => {
    const save = vi.spyOn(files, 'saveFile').mockImplementation(() => {});
    open(project(), ADC1);
    toMessagesStep(); next(); press('Let each LRU set its frame ID'); next(); next();
    expect(title()).toBe('Look at the names');
    press('Export CSV');
    const rows = parseCsv(save.mock.calls[0][1]);
    expect(rows).toHaveLength(5);
    expect(rows).toContainEqual(['ADC-2', 'In code', 'CAN-A', 'ICD-PHY-03012-F1', 'AirData_Status_2', 'AirData_Status_ADC_2']);
  });
  it('survives a reload, and is checked again when the project changes', () => {
    const p = project();
    open(p, ADC1);
    toReview();
    const text = keptText(p)!;
    const was = combineGuide.current()!.draft;
    combineGuide.end();
    expect(restoreDrafts(text, p, { opening: {} })).toEqual([]);
    expect(combineGuide.current()).toMatchObject({ draft: was, step: 7 });
  });
  it('starts from the catalogue and from the command', async () => {
    open(project());
    press('Combine LRUs');
    expect(title()).toBe('Choose the LRUs');
    next();
    expect(screen.getAllByText('Choose the LRU to start from.').length).toBeGreaterThan(0);
    act(() => navigate('devices', COMBINE_LRUS, { show: 'new', device: ADC2 }));
    await waitFor(() => expect((screen.getByLabelText('LRU that the others are to be like') as HTMLSelectElement).value).toBe(ADC2));
  });
});

describe('the way back for one LRU', () => {
  const start = toInstances(threeCopies());
  const x = { model: ADC1, others: [ADC2, ADC3], typeId: '+', typeName: 'ADC-500', protocols: {}, reads: {}, encodings: {}, name: 'Air data', label: '1', optional: [],
    ports: Object.fromEntries([ADC2, ADC3].flatMap((id) => [[`${id} P1`, 'CAN1'], [`${id} P2`, 'A429 TX3']])),
    messages: { [`${ADC2} ${STATUS[0]}`]: STATUS[1], [`${ADC3} ${STATUS[0]}`]: STATUS[2], [`${ADC2} ICD-MSG-0143`]: 'ICD-MSG-1432', [`${ADC3} ICD-MSG-0143`]: 'ICD-MSG-1433' }, settings: { [STATUS[0]]: ['address' as const] } };
  let shown: ReturnType<typeof useLocalView>;
  const Local = ({ device, d }: { device: string; d: typeof start }) => { shown = useLocalView(d); return <WayBack view={shown} device={device} />; };

  it('takes the description off and separates a message, and changes nothing that is sent', () => {
    const d = done(combine(x)(start, giver()));
    render(<Local device={ADC2} d={d} />);
    expect(screen.queryByRole('button', { name: /Separate/ })).toBeNull();
    press('Take the description off ADC-2');
    press('Separate AirData_Status');
    expect(screen.getByRole('status').textContent).toContain('has a definition of its own');
    expect(document.activeElement).toBe(screen.getByRole('status'));
    expect(screen.queryByRole('button', { name: 'Separate AirData_Status' })).toBeNull();
    expect(checksum(toMessages(shown.design))).toBe(checksum(toMessages(d)));
  });
  it('is not there for an LRU that shares nothing', () => {
    const { container } = render(<Local device={ADC2} d={start} />);
    expect(container.textContent).toBe('');
  });
});
