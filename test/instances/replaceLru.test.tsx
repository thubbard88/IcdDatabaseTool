import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keptDesign } from '../../src/core/stored/records';
import { Shell } from '../../src/webview/App';
import { newReplacement, replaced, reviewReplacement, TAKE_OFF, withSuggestions, type ReplaceDraft } from '../../src/webview/lib/replaceLru';
import { REPLACE_LRU, replaceGuide } from '../../src/webview/lib/replaceLruSession';
import { navigate } from '../../src/webview/lib/router';
import { ProjectProvider } from '../../src/webview/model/store';
import type { DeviceType } from '../../src/core/model/types';
import { copy, threeAdcs } from './fixtures';
import { projectOf } from './project';

/* Replacing the hardware of an LRU that is installed from an interface. */

const can = (id: string) => ({ id, protocol: 'CAN', direction: 'Bidirectional' as const, rates: [500000] });
function scene(more: Partial<DeviceType> = {}, fits = false) {
  const s = threeAdcs();
  const d = copy(s.d);
  d.deviceTypes!.push({ id: 'ICD-LRU-0501', name: 'ADC-600', ports: [can('CAN1')], ...more });
  if (fits) d.interfaces[0].revisions[0].typeIds.push('ICD-LRU-0501');
  const p = projectOf(d);
  const draft = (x: Partial<ReplaceDraft> = {}): ReplaceDraft => withSuggestions(p, { ...newReplacement(p, { device: s.adcs[0] }), identity: 'keep', typeId: 'ICD-LRU-0501', ...x });
  return { s, d, p, draft };
}

describe('replacing the hardware of an installed LRU', () => {
  it('keeps its interface, messages, transmissions and sources', () => {
    const { s, p, draft } = scene({}, true);
    const [was, now] = [keptDesign(p), keptDesign(replaced(p, draft()))];
    for (const k of ['messages', 'subscriptions', 'realizations', 'definitions', 'interfaces'] as const) expect(now[k]).toEqual(was[k]);
    const own = now.devices.find((x) => x.id === s.adcs[0])!;
    expect(own).toMatchObject({ typeId: 'ICD-LRU-0501', interfaceRevision: s.interface, redundancy: { group: 'ADC', channel: 'L' } });
    expect(reviewReplacement(p, draft()).fit).toMatchObject({ runs: true, problems: [] });
  });

  it('gives the messages to a new LRU that takes its place', () => {
    const { s, p, draft } = scene({}, true);
    const d = draft({ identity: 'new', device: { name: 'ADC-N', title: '' } });
    const now = keptDesign(replaced(p, d));
    expect(now.messages.map((m) => [m.id, m.publisher])).toEqual([[s.messages[0], d.ids.device], [s.messages[1], s.adcs[1]], [s.messages[2], s.adcs[2]]]);
    expect(now.devices.find((x) => x.id === d.ids.device)).toMatchObject({ name: 'ADC-N', interfaceRevision: s.interface });
    expect(now.subscriptions).toEqual(keptDesign(p).subscriptions);
  });

  it('keeps the ID of each port, so that a transmission stays at its own when another connection is taken off', () => {
    const { s, d } = scene();
    const own = d.devices.find((x) => x.id === s.adcs[0])!;
    own.ports = [{ id: 'P1', name: 'SPARE', bus: s.buses[1] }, { ...own.ports[0], id: 'P2' }];
    for (const r of d.realizations) if (r.messageId === s.messages[0]) r.port = 'P2';
    const p = projectOf(d);
    const draft = { ...newReplacement(p, { device: s.adcs[0] }), identity: 'keep' as const, typeId: 'ICD-LRU-0501', map: { [`SPARE|${s.buses[1]}`]: TAKE_OFF, [`CAN1|${s.buses[0]}`]: 'CAN1' } };
    expect(keptDesign(replaced(p, draft)).devices.find((x) => x.id === s.adcs[0])!.ports).toMatchObject([{ id: 'P2', portId: 'CAN1', bus: s.buses[0] }]);
  });

  it('says what does not fit, as a finding that has to be accepted', () => {
    const { p, draft } = scene({ ports: [can('X9')] });
    const review = reviewReplacement(p, draft());
    expect(review.fit!.problems).toEqual(['ADC-500 air data 1.2 is not made for ADC-600.', 'ADC-600 has no port CAN1, where the description sends AirData_Status.']);
    expect(review.added.find((x) => x.finding.rule === 'instance-hardware')).toMatchObject({ step: 1, finding: { level: 'Error' } });
  });

  it('says nothing about interfaces for an LRU that has none', () => {
    const { s, p } = scene();
    expect(reviewReplacement(p, { ...newReplacement(p, { device: s.fccs[0] }), identity: 'keep', typeId: 'ICD-LRU-0501' }).fit).toBeUndefined();
  });
});

describe('on screen', () => {
  afterEach(() => { cleanup(); replaceGuide.end(); vi.restoreAllMocks(); });
  it('warns as soon as the hardware is chosen', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const { p } = scene();
    act(() => navigate('devices', REPLACE_LRU, { device: 'ADC-L' }));
    render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
    expect(screen.queryByText('The description does not fit this hardware')).toBeNull();
    fireEvent.change(screen.getByLabelText('Replacement hardware'), { target: { value: 'ICD-LRU-0501' } });
    expect(screen.getByText('The description does not fit this hardware')).toBeTruthy();
    expect(screen.getByText('ADC-500 air data 1.2 is not made for ADC-600.')).toBeTruthy();
    expect(screen.getByText('ADC-L keeps its description, its messages and its sources.')).toBeTruthy();
  });
});
