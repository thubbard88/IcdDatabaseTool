import { describe, expect, it } from 'vitest';
import { indexFindings } from '../../src/extension/explorerFindings';
import { withDesign } from '../../src/storage/records';
import { runChecks } from '../../src/webview/lib/checks';
import { requiredDeliveries } from '../../src/webview/lib/deliveries';
import { acceptWarning, sortFindings } from '../../src/webview/lib/dispositions';
import { healthOf } from '../../src/webview/lib/health';
import { renameDevice, wire } from '../../src/webview/lib/instances/installations';
import { bindPaths } from '../../src/webview/lib/instances/subscriptions';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { sampleProject } from '../../src/webview/model/sample';
import type { Project } from '../../src/webview/model/types';
import { copy, done, threeAdcs, withConfiguration } from './fixtures';

const open = (d: InstanceDesign): Project => withDesign(sampleProject(), d);
const found = (p: Project) => runChecks(p).findings.filter((f) => f.rule.startsWith('instance-'));
const health = (p: Project) => { const deliveries = requiredDeliveries(p); return healthOf(p, runChecks(p, deliveries), deliveries); };
const inputs = (p: Project) => Object.fromEntries(health(p).rows.find((r) => r.id === 'inputs')!.items.map((x) => [`${x.detail!.split(' of ')[1]} ${x.name}`, x]));

describe('the inputs of installed LRUs', () => {
  const s = withConfiguration();
  const p = open(s.d);
  const change = (work: (d: InstanceDesign) => void) => { const d = copy(s.d); work(d); return open(d); };
  const bound = (d: InstanceDesign, i: number) => d.subscriptions.find((x) => x.device === s.adcs[i] && x.input === s.inputs[0])!;

  it('take one message from two units, and tell a required one without a source from an optional one that is not used', () => {
    expect(found(p).filter((f) => f.level === 'Error').map((f) => [f.id, f.item, f.text])).toEqual([[`instance-input:${s.adcs[2]}/${s.inputs[0]}`, 'ADC-R', 'ADC-R needs Configuration, and no source is assigned.']]);
    expect(found(p).filter((f) => f.level === 'Info').map((f) => f.text)).toEqual(['ADC-L', 'ADC-C', 'ADC-R'].map((x) => `${x} does not use Maintenance.`));
    const to = requiredDeliveries(p).signals.filter((x) => s.sources.includes(x.message.id)).map((x) => [x.publishers.join(), x.receiver]);
    expect(to).toEqual([['CFG-1', 'ADC-L'], ['CFG-2', 'ADC-C']]);
  });
  it('have their state in Health', () => {
    const at = inputs(p);
    expect(Object.entries(at).map(([k, x]) => [k, x.verdict])).toEqual([
      ['ADC-L Configuration', 'Verified'], ['ADC-L Maintenance', 'N/A'], ['ADC-C Configuration', 'Verified'], ['ADC-C Maintenance', 'N/A'], ['ADC-R Configuration', 'Failed'], ['ADC-R Maintenance', 'N/A'],
    ]);
    expect(at['ADC-L Configuration'].evidence).toBe('Reads Aircraft_Configuration from CFG-1');
  });
  it('count in the side bar at the LRU that lacks one', () => {
    expect(indexFindings(p).byRecord.get(`device:${s.adcs[2]}`)!.errors).toBeGreaterThan(indexFindings(p).byRecord.get(`device:${s.adcs[0]}`)?.errors ?? 0);
  });
  it('are an error for the source that does not arrive, and for no other', () => {
    const cut = open(done(wire(s.d, s.units[1], 'P1', '')));
    expect(inputs(cut)['ADC-C Configuration'].verdict).toBe('Failed');
    expect(inputs(cut)['ADC-L Configuration'].verdict).toBe('Verified');
    expect(runChecks(cut).findings.filter((f) => f.rule === 'routing-undelivered').map((f) => f.id)).toEqual([`routing-undelivered:${s.sources[1]}/ADC-C`]);
  });
  it('are an error when they do not accept the revision they are given', () => {
    const q = change((d) => { d.interfaces[0].revisions[0].inputs[0].accepts = [s.definition]; });
    expect(found(q).filter((f) => f.id.endsWith('/revision')).map((f) => f.devices)).toEqual([['ADC-L'], ['ADC-C']]);
    expect(inputs(q)['ADC-L Configuration'].reasons[0].text).toMatch(/does not accept CFG-1\.Aircraft_Configuration revision \S+.* at Configuration; it accepts /);
  });
  it('are an error with two sources, which only a merge can give them', () => {
    const q = change((d) => { d.subscriptions.push({ ...bound(d, 0), id: 'ICD-SUB-0302-1', messageId: s.sources[1] }); });
    expect(found(q).filter((f) => f.id.endsWith('/several')).map((f) => f.text)).toEqual(['ADC-L has 2 sources for Configuration, which takes one.']);
    expect(inputs(q)['ADC-L Configuration'].verdict).toBe('Failed');
  });
  it('do not take another path when the one chosen for them does not work', () => {
    const r = s.d.realizations.find((x) => x.messageId === s.sources[0])!;
    const good = open(done(bindPaths(s.d, bound(s.d, 0).id, [{ realizationId: r.id, port: 'P1' }])));
    expect(inputs(good)['ADC-L Configuration'].verdict).toBe('Verified');
    const bad = change((d) => { bound(d, 0).bindings = [{ realizationId: r.id, port: 'P9' }]; });
    expect(inputs(bad)['ADC-L Configuration'].verdict).toBe('Failed');
    expect(runChecks(bad).findings.find((f) => f.rule === 'routing-undelivered')!.text).toContain('ADC-L takes it only by the paths chosen for it. Choose one that works.');
  });
  it('leave no word in a project without interfaces', () => {
    const plain = sampleProject();
    expect(found(plain)).toEqual([]);
    expect(health(plain).rows.map((r) => r.id)).not.toContain('inputs');
  });
});

describe('a warning about LRUs that belong together', () => {
  const s = threeAdcs();
  const odd = (d: InstanceDesign) => { d.deviceTypes!.push({ id: 'ICD-LRU-0501', name: 'ADC-501', ports: [] }); d.interfaces[0].revisions[0].typeIds.push('ICD-LRU-0501'); d.devices.find((x) => x.id === s.adcs[2])!.typeId = 'ICD-LRU-0501'; return d; };
  const group = (p: Project) => sortFindings(runChecks(p), p.dispositions);
  const working = threeAdcs({ released: false }).d;
  it('is there when hardware differs, stays accepted after a rename, and comes back when it changes', () => {
    expect(found(open(s.d))).toEqual([]);
    const p = open(odd(copy(working)));
    const [f] = found(p).filter((x) => x.rule === 'instance-group');
    expect(f).toMatchObject({ id: 'instance-group:ADC', level: 'Warning', devices: ['ADC-L', 'ADC-C', 'ADC-R'] });
    const accepted = acceptWarning(p, f, 'Until the next delivery', 'A. Reviewer', '2026-12-24');
    expect(group(accepted).accepted).toHaveLength(1);
    const renamed = { ...open(done(renameDevice(odd(copy(working)), s.adcs[0], 'ADC-LEFT'))), dispositions: accepted.dispositions };
    expect(group(renamed).accepted).toHaveLength(1);
    const d = odd(copy(working));
    d.devices.find((x) => x.id === s.adcs[1])!.typeId = 'ICD-LRU-0501';
    expect(group({ ...open(d), dispositions: accepted.dispositions }).stale).toHaveLength(1);
  });
  it('never makes a route: without the group everything is delivered as before', () => {
    const d = copy(s.d);
    for (const x of d.devices) delete x.redundancy;
    const all = (x: InstanceDesign) => requiredDeliveries(open(x)).signals.map((y) => [y.message.id, y.signal.id, y.receiver, y.state]);
    expect(all(d)).toEqual(all(s.d));
  });
});
