import { ADD_MESSAGE } from '../src/webview/lib/addMessageSession';
import { ADD_BUS } from '../src/webview/lib/addBusSession';
import { IMPORT_DBC } from '../src/webview/lib/dbc/session';
import { IMPORT_SHEETS } from '../src/webview/lib/sheets/session';
import { ADD_LRU } from '../src/webview/lib/addLruSession';
import { COMBINE_LRUS } from '../src/webview/lib/combineSession';
import { REPLACE_LRU } from '../src/webview/lib/replaceLruSession';
import { describe, expect, it } from 'vitest';
import { Find, type Answers, type Desk, type Row, type Shown } from '../src/extension/find';
import type { Place } from '../src/webview/lib/objectIndex';
import { stored } from '../src/storage/names';
import { PREPARE_RELEASE } from '../src/webview/lib/prepareReleaseSession';
import { rename } from '../src/webview/lib/rename';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';

const p = sampleProject();
const A = { kind: 'folder', path: '/a' } as const;

/** A desk at which `type` is typed, the row with `label` is chosen, and `meanwhile` happens while the list is open. */
function desk(project: Project, does: { type?: string; choose?: string; meanwhile?: () => void; press?: string } = {}) {
  const log = { opened: [] as Place[], selected: [] as string[], said: [] as { message: string; choices: string[] }[], lists: [] as Answers<unknown>[] };
  const at: { now: Shown } = { now: { at: A, project: stored(project) } };
  let once = does.press;
  const d: Desk = {
    shown: async () => at.now,
    pick: async <T,>(_t: string, _p: string, answers: (text: string) => Answers<T>) => {
      const list = answers(does.type ?? '');
      log.lists.push(list);
      const row = list.rows.find((r: Row<T>) => r.label === does.choose);
      does.meanwhile?.();
      return row?.value;
    },
    say: async (message, ...choices) => { log.said.push({ message, choices }); const press = once; once = undefined; return choices.find((c) => c === press); },
    open: (place) => void log.opened.push(place),
    select: async (node) => void log.selected.push(node),
  };
  return { ...log, at, find: new Find(d) };
}

describe('Find Object', () => {
  it('opens the record chosen and selects its item in the side bar', async () => {
    const t = desk(p, { type: 'mach', choose: '[Mach]' });
    await t.find.object();
    expect(t.opened).toEqual([{ screen: 'signals', param: 'ICD-SIG-0613' }]);
    expect(t.selected).toEqual(['signals/sig:ICD-SIG-0613']);
    expect(t.lists[0].rows[0]).toMatchObject({ label: '[Mach]', description: 'Signal · ICD-SIG-0613', detail: 'AirData_Status' });
  });

  it('does nothing when it is dismissed', async () => {
    for (const run of ['object', 'publishedBy', 'defineInterface', 'compareBaseline', 'overloadedBuses'] as const) {
      const slow = { ...p, baselines: [...p.baselines, { ...p.baselines[0], label: 'Another' }], buses: p.buses.map((b) => ({ ...b, loadLimitPct: 0.01 })) };
      const t = desk(slow);
      await t.find[run]();
      expect(t.lists, run).toHaveLength(1);
      expect([t.opened, t.selected, t.said], run).toEqual([[], [], []]);
    }
  });

  it('opens a record under its new name when it was renamed while the list was open', async () => {
    const t = desk(p, { type: 'ADC-1', choose: 'ADC-1', meanwhile: () => { t.at.now = { at: A, project: stored(rename(p, 'devices', 'ADC-1', 'ADC-X')) }; } });
    await t.find.object();
    expect(t.opened).toEqual([{ screen: 'devices', param: 'ADC-X' }]);
  });

  it('opens nothing when the record was deleted or another project was opened meanwhile, though that has the same IDs', async () => {
    const gone = desk(p, { type: 'mach', choose: '[Mach]', meanwhile: () => { gone.at.now = { at: A, project: stored({ ...p, signals: p.signals.filter((s) => s.id !== 'ICD-SIG-0613') }) }; } });
    await gone.find.object();
    expect(gone.opened).toEqual([]);
    expect(gone.said).toEqual([{ message: '[Mach] (ICD-SIG-0613) is not in the project any more, so nothing was opened.', choices: ['Search Again'] }]);

    for (const run of ['object', 'publishedBy'] as const) {
      const other = desk(p, { type: 'ADC-1', choose: 'ADC-1', meanwhile: () => { other.at.now = { at: { kind: 'folder', path: '/b' }, project: stored(p) }; } });
      await other.find[run]();
      expect(other.opened).toEqual([]);
      expect(other.said[0].message).toBe('Another project was opened in the meantime, so nothing was opened.');
    }
  });

  it('searches the project as it is now after each edit and switch, one straight after the other', async () => {
    const t = desk(p, { type: '[Fresh]' });
    await t.find.object();
    expect(t.lists[0].rows).toEqual([]);
    for (const n of [1, 2, 3]) {
      t.at.now = { at: { kind: 'folder', path: `/${n}` }, project: stored({ ...p, signals: [{ ...p.signals[0], id: `ICD-SIG-${n}`, name: '[Fresh]' }] }) };
      await t.find.object();
      expect(t.lists[n].rows.map((r) => r.description)).toEqual([`Signal · ICD-SIG-${n}`]);
    }
  });

  it('leads to the guided steps for a message, an LRU, a bus, a DBC file and a spreadsheet', () => {
    const t = desk(emptyProject());
    t.find.addMessage(); t.find.addLru(); t.find.addBus(); t.find.importDbc(); t.find.importSpreadsheet();
    expect(t.opened).toEqual([{ screen: 'messages', param: ADD_MESSAGE, target: { show: 'new' } }, { screen: 'devices', param: ADD_LRU, target: { show: 'new' } }, { screen: 'buses', param: ADD_BUS, target: { show: 'new' } }, { screen: 'buses', param: IMPORT_DBC, target: { show: 'new' } }, { screen: 'baselines', param: IMPORT_SHEETS, target: { show: 'new' } }]);
  });
  it('gives an empty project and a search without a result a next step', async () => {
    const t = desk(emptyProject(), { press: 'Add Signal' });
    await t.find.object();
    expect(t.said[0].choices).toEqual(['Add Signal', 'Open Workbench']);
    expect(t.opened).toEqual([{ screen: 'signals', param: 'add-signal', target: { show: 'new' } }]);
    const none = desk(p, { type: 'zzz' });
    await none.find.object();
    expect(none.lists[0]).toMatchObject({ rows: [], none: expect.stringContaining('Try') });
  });

  it('says how many of the matches are shown', async () => {
    const t = desk(p);
    await t.find.object();
    expect(t.lists[0].note).toMatch(/^50 of \d+ shown/);
  });
});

describe('the task commands', () => {
  it('open Devices on the device chosen: its messages, or its ports', async () => {
    const t = desk(p, { choose: 'ADC-1' });
    await t.find.publishedBy();
    await t.find.defineInterface();
    expect(t.opened).toEqual([{ screen: 'devices', param: 'ADC-1', target: { show: 'published' } }, { screen: 'devices', param: 'ADC-1', target: { show: 'ports' } }]);
    const sent = Object.values(p.roles).filter((r) => r['ADC-1'] === 'P').length;
    expect(t.lists[0].rows.find((r) => r.label === 'ADC-1')!.description).toBe(`publishes ${sent} messages`);
  });

  it('start the change of a rate on the signal chosen, and offer no signal that is retired', async () => {
    const [a, b] = p.signals;
    const t = desk({ ...p, signals: p.signals.map((s) => (s === b ? { ...s, retiredBy: a.id } : s)) }, { choose: a.name });
    await t.find.changeRate();
    expect(t.opened).toEqual([{ screen: 'signals', param: 'change:rate', target: { show: 'new', signal: a.id } }]);
    expect(t.lists[0].rows.some((r) => r.label === b.name)).toBe(false);
    const none = desk({ ...p, signals: [] }, { press: 'Add Signal' });
    await none.find.changeRate();
    expect(none.opened[0].param).toBe('add-signal');
    const dismissed = desk(p);
    await dismissed.find.changeRate();
    expect(dismissed.opened).toEqual([]);
  });

  it('start the correction of the delivery chosen, by its exact path, and only offer those that are open', async () => {
    const t = desk(p, { choose: '[Calibrated Airspeed] to FCC-A' });
    await t.find.resolveDelivery();
    expect(t.opened).toEqual([{ screen: 'timing', param: 'fix:latency', target: { show: 'new', realization: 'ICD-PHY-0301', frame: 'ICD-PHY-0301-F1', signal: 'ICD-SIG-0611', receiver: 'FCC-A' } }]);
    expect(new Set(t.lists[0].rows.map((r) => r.description))).toEqual(new Set(['late', 'incomplete']));
    // Mended while the list was open.
    const mended = desk(p, { choose: '[Calibrated Airspeed] to FCC-A', meanwhile: () => { mended.at.now = { ...mended.at.now, project: stored({ ...p, signals: p.signals.map((s) => ({ ...s, endToEndMs: undefined })) }) }; } });
    await mended.find.resolveDelivery();
    expect([mended.opened, mended.said[0].message]).toEqual([[], 'That delivery is not open any more, so nothing was opened.']);
    const none = desk(emptyProject(), { press: 'Open Health' });
    await none.find.resolveDelivery();
    expect(none.opened).toEqual([{ screen: 'health', param: 'latency' }]);
  });

  it('start the replacement of the device chosen, and say what hardware each has', async () => {
    const t = desk(p, { choose: 'ADC-1' });
    await t.find.replaceLru();
    expect(t.opened).toEqual([{ screen: 'devices', param: REPLACE_LRU, target: { show: 'new', device: p.devices.find((d) => d.id === 'ADC-1')!.uid } }]);
    expect(t.lists[0].rows.find((r) => r.label === 'ADC-1')!.description).toBe('no LRU type · 2 connections');
    const none = desk(emptyProject(), { press: 'Open Devices' });
    await none.find.replaceLru();
    expect(none.opened).toEqual([{ screen: 'devices' }]);
  });

  it('start combining LRUs from the one chosen', async () => {
    const t = desk(p, { choose: 'ADC-1' });
    await t.find.combineLrus();
    expect(t.opened).toEqual([{ screen: 'devices', param: COMBINE_LRUS, target: { show: 'new', device: p.devices.find((d) => d.id === 'ADC-1')!.uid } }]);
  });

  it('list the buses over their limit only, and do not call a bus fine whose load is not known', async () => {
    const tight = { ...p, buses: p.buses.map((b) => (b.name === 'CAN-A' ? { ...b, loadLimitPct: 0.01 } : b)) };
    const t = desk(tight, { choose: 'CAN-A' });
    await t.find.overloadedBuses();
    expect(t.lists[0].rows.map((r) => r.label)).toContain('CAN-A');
    expect(t.opened).toEqual([{ screen: 'buses', param: 'CAN-A' }]);

    const can = p.buses.find((b) => b.name === 'CAN-A')!;
    const bare = { ...emptyProject(), buses: [{ ...can, bitRate: undefined, settings: [] }] };
    const unknown = desk(bare);
    await unknown.find.overloadedBuses();
    expect(unknown.said[0].message).toBe('No bus is known to be over its load limit, but the load of 1 of 1 is not fully known.');
  });

  it('show the signals in no message, or say that there are none', async () => {
    const loose = desk({ ...p, signals: [...p.signals, { ...p.signals[0], id: 'ICD-SIG-9999', name: '[Loose]' }] });
    await loose.find.unassignedSignals();
    expect(loose.opened).toEqual([{ screen: 'signals', target: { show: 'unused' } }]);
    const used = desk({ ...p, signals: p.signals.filter((s) => p.messages.some((m) => m.signalIds.includes(s.id))) });
    await used.find.unassignedSignals();
    expect(used.opened).toEqual([]);
    expect(used.said[0].message).toBe('Every signal in use is in a message.');
  });

  it('compare with the only baseline at once, ask between several, and say when there is none', async () => {
    const one = desk({ ...p, baselines: [p.baselines[0]] });
    await one.find.compareBaseline();
    expect(one.opened).toEqual([{ screen: 'baselines', param: p.baselines[0].label, target: { show: 'compare' } }]);
    const two = desk({ ...p, baselines: [p.baselines[0], { ...p.baselines[0], label: 'Older' }] }, { choose: 'Older' });
    await two.find.compareBaseline();
    expect(two.opened[0].param).toBe('Older');
    const none = desk({ ...p, baselines: [] }, { press: 'Open Baselines' });
    await none.find.compareBaseline();
    expect(none.opened).toEqual([{ screen: 'baselines' }]);
  });
});

it('Prepare Release opens the guided release, at the address it has', () => {
  const t = desk(p);
  t.find.prepareRelease();
  expect(t.opened).toEqual([{ screen: 'baselines', param: PREPARE_RELEASE, target: { show: 'new' } }]);
});
