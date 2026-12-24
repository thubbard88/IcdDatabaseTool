import { describe, expect, it } from 'vitest';
import { withDesign } from '../../src/storage/records';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { mappingOf } from '../../src/webview/lib/lookup';
import { definitionKey, isShared, mappingFor, messageText, severalSources, sourceOf, subscriptionOf } from '../../src/webview/lib/sources';
import { sampleProject } from '../../src/webview/model/sample';
import type { Project, SoftwareMapping } from '../../src/webview/model/types';
import { manyDevices } from '../largeProject';
import { copy, threeAdcs } from './fixtures';

const s = threeAdcs();
const [L, C, R] = s.messages;
const cas = s.d.signals.find((x) => x.name === '[Calibrated Airspeed]')!.id;
const open = (d: InstanceDesign): Project => withDesign(sampleProject(), d);
const sub = (m: string, device: string) => s.d.subscriptions.find((x) => x.messageId === m && x.device === device)!.id;
const map = (variable: string, subscriptionId?: string, device = 'FCC-2'): SoftwareMapping => ({ device, signalId: cas, variable, type: '', requirement: '', ...(subscriptionId ? { subscriptionId } : {}) });
const withMappings = (p: Project, ...mappings: SoftwareMapping[]): Project => ({ ...p, mappings });
const read = (p: Project, device: string, ...messages: string[]) => messages.map((m) => mappingFor(p, device, cas, m)?.variable);
const base = open(s.d);

describe('the sources of a signal', () => {
  it('are named by their publisher where one definition has several messages', () => {
    expect(s.messages.map((m) => sourceOf(base, m))).toEqual(['ADC-L', 'ADC-C', 'ADC-R']);
    expect(messageText(base, base.messages[1])).toBe('AirData_Status from ADC-C');
    expect(new Set(s.messages.map((m) => definitionKey(base, m))).size).toBe(1);
  });
  it('are only instances of one definition: two messages with one name are not, and are told apart in words alone', () => {
    const p = sampleProject();
    const q = { ...p, messages: p.messages.map((m) => ({ ...m, name: 'Same' })) };
    for (const x of [p, q]) for (const m of x.messages) {
      expect([isShared(x, m.id), sourceOf(x, m.id), definitionKey(x, m.id)]).toEqual([false, undefined, m.id]);
    }
    for (const m of p.messages) expect(messageText(p, m)).toBe(m.name);
    expect(new Set(q.messages.map((m) => messageText(q, m))).size).toBe(q.messages.length);
  });
  it('are named when nobody publishes one of them', () => {
    const d = copy(s.d);
    delete d.messages[1].publisher;
    expect(sourceOf(open(d), C)).toBe('nobody');
  });
  it('are found for each receiver, with the subscription', () => {
    expect(subscriptionOf(base, C, 'FCC-2')).toBe(sub(C, s.fccs[1]));
    expect(subscriptionOf(base, C, 'FCC-1')).toBeUndefined();
    expect([...severalSources(base, 'FCC-2')]).toEqual([L, C]);
    expect([...severalSources(base, 'FCC-1')]).toEqual([]);
  });
});

describe('the variable for one source', () => {
  it('is the one that names it', () => {
    const p = withMappings(base, map('c', sub(C, s.fccs[1])), map('l', sub(L, s.fccs[1])));
    expect(read(p, 'FCC-2', L, C)).toEqual(['l', 'c']);
  });
  it('is missing for the second when only the first has one', () => {
    expect(read(withMappings(base, map('l', sub(L, s.fccs[1]))), 'FCC-2', L, C)).toEqual(['l', undefined]);
  });
  it('counts once when it names no source, whatever the order of the records', () => {
    const p = withMappings(base, map('v'));
    const d = copy(s.d);
    d.messages.reverse();
    d.subscriptions.reverse();
    d.definitions.reverse();
    for (const q of [p, withMappings(open(d), map('v'))]) expect(read(q, 'FCC-2', L, C)).toEqual(['v', undefined]);
    expect(read(withMappings(base, map('v', undefined, 'FCC-1')), 'FCC-1', L)).toEqual(['v']);
  });
  it('does not go to another source when its own is gone', () => {
    const d = copy(s.d);
    d.subscriptions = d.subscriptions.filter((x) => x.id !== sub(L, s.fccs[1]));
    expect(read(withMappings(open(d), map('l', sub(L, s.fccs[1]))), 'FCC-2', C)).toEqual([undefined]);
  });
  it('is apart from what the device publishes of the same definition', () => {
    const d = copy(s.d);
    d.messages[2].publisher = s.fccs[1];
    const p = withMappings(open(d), map('out'), map('l', sub(L, s.fccs[1])));
    expect(read(p, 'FCC-2', R, L, C)).toEqual(['out', 'l', undefined]);
  });
  it('is shared by messages of different definitions, as before', () => {
    const p = sampleProject();
    const [m] = p.messages;
    const device = Object.entries(p.roles[m.id]).find(([, role]) => role === 'S')![0];
    const twin = { ...m, id: 'ICD-MSG-9000' };
    const q: Project = { ...p, messages: [...p.messages, twin], roles: { ...p.roles, [twin.id]: { [device]: 'S' } } };
    for (const id of m.signalIds) for (const x of [m.id, twin.id]) expect(mappingFor(q, device, id, x)).toBe(mappingOf(q, device, id));
  });
  it('is found as before in a project without a second source', () => {
    const p = manyDevices(60, 12, 200);
    for (const d of p.devices) for (const m of p.messages) for (const id of m.signalIds) expect(mappingFor(p, d.id, id, m.id)).toBe(mappingOf(p, d.id, id));
  });
});
