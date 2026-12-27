import { describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { pathsOfLru } from '../src/webview/lib/bindings/paths';
import { runChecks } from '../src/webview/lib/checks';
import { releaseAll } from '../src/webview/lib/instances/revisions';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import type { Project } from '../src/webview/model/types';
import { A429_BUSES, ADAHRS_NAMES, CAS, described, FCC_NAMES, installed, twoPaths } from './lruFirstFixture';
import { fromFiles, readFiles, toFiles } from './present';

/** Each fixture as it is after it has been saved and read by the storage, which refuses what it does not accept. */
function loaded(p: Project): Project {
  const files = toFiles(p);
  expect(readFiles(files).warnings).toEqual([]);
  const back = named(fromFiles(files));
  expect(back.records).toEqual(p.records);
  expect(back.devices).toEqual(p.devices);
  expect(back.signals).toEqual(p.signals);
  return back;
}
const found = (p: Project, level: string) => runChecks(p).findings.filter((f) => f.level === level).map((f) => f.text).sort();
const unsourced = ADAHRS_NAMES.flatMap((x) => [`${x} needs Baro correction, and no source is assigned.`, `${x} needs Weight on wheels, and no source is assigned.`]).sort();

describe('the description alone', () => {
  const p = loaded(described());
  const [type] = p.deviceTypes!;
  const [adahrs] = p.records!.interfaces;
  const issue = adahrs.revisions[0];
  const defined = p.records!.definitions.map((x) => x.revisions[0]);
  const sent = issue.outputs.map((o) => defined.find((r) => r.id === o.definition)!);

  it('has no bus and no installed LRU, and nothing that comes with one', () => {
    expect(p.deviceTypes).toHaveLength(1);
    expect([p.buses, p.devices, p.messages, p.realizations, p.records!.messages, p.records!.subscriptions, p.records!.realizations]).toEqual([[], [], [], [], [], [], []]);
  });

  it('has its ports, ten words, two CAN frames and two required inputs', () => {
    expect(type.ports.map((x) => x.protocol)).toEqual(['ARINC 429', 'ARINC 429', 'CAN']);
    const frames = (name: string) => sent.flatMap((r) => r.encodings.find((e) => e.name === name)!.frames);
    expect(frames('ARINC 429').map((f) => f.label)).toEqual(['206', '203', '205', '213', '270', '324', '325', '314', '330', '271']);
    expect(frames('CAN').map((f) => f.address)).toEqual(['0x18F', '0x190']);
    expect(issue.inputs.map((x) => x.required)).toEqual([true, true]);
  });

  it('has nothing for Checks, could be released as it is, and states no limit of the aircraft', () => {
    expect(runChecks(p).findings).toEqual([]);
    const d = { ...p, ...p.records! } as unknown as InstanceDesign;
    expect(releaseAll(d, [...defined, issue].map((r) => r.id), 'Test', '2026-12-25').problems).toEqual([]);
    expect(p.signals.filter((s) => s.endToEndMs !== undefined)).toEqual([]);
  });
});

/** The values of Calibrated Airspeed that the FCCs receive: one for each pair of source and receiver. */
const pairs = (p: Project) => FCC_NAMES.flatMap((fcc) => pathsOfLru(p, fcc).filter((x) => x.value.signal.id === CAS).map((x) => ({ fcc, ...x })));
const sourceOf = (p: Project, subscription: string) => p.records!.messages.find((m) => m.id === p.records!.subscriptions.find((s) => s.id === subscription)!.messageId)!.publisher;
const idOf = (p: Project, name: string) => p.devices.find((d) => d.id === name)!.uid;

describe.each([['installed', installed, 12], ['with two paths', twoPaths, 13]] as const)('%s', (_, make, paths) => {
  const p = loaded(make());

  it('has three ADAHRS and four FCCs, and each FCC reads all three: 12 pairs, with paths counted apart', () => {
    expect(p.devices.map((d) => d.id)).toEqual([...ADAHRS_NAMES, ...FCC_NAMES]);
    expect(p.records!.subscriptions).toHaveLength(12);
    const all = pairs(p);
    expect(all).toHaveLength(12);
    expect(new Set(all.map((x) => `${x.fcc} ${sourceOf(p, x.value.subscription!)}`)).size).toBe(12);
    for (const fcc of FCC_NAMES) expect(all.filter((x) => x.fcc === fcc).map((x) => sourceOf(p, x.value.subscription!))).toEqual(ADAHRS_NAMES.map((n) => idOf(p, n)));
    expect(all.flatMap((x) => x.paths)).toHaveLength(paths);
  });

  it('has no other finding than the six inputs that have no source', () => {
    expect(found(p, 'Error')).toEqual(unsourced);
    expect(found(p, 'Warning')).toEqual([]);
    // Fifty a second where forty are needed, which is said and is no fault.
    expect(found(p, 'Info').filter((x) => !x.startsWith('Sent faster than required:'))).toEqual([]);
  });
});

describe('the two paths', () => {
  const p = loaded(twoPaths());

  it('brings FCC-A the airspeed of ADAHRS-L by CAN-A in 0x18F and by A429-TX3 in label 206', () => {
    const [first] = pairs(p);
    expect(sourceOf(p, first.value.subscription!)).toBe(idOf(p, 'ADAHRS-L'));
    const frames = p.realizations.flatMap((r) => r.frames);
    const said = first.paths.map((x) => { const f = frames.find((y) => y.id === x.frameId)!; return [x.portName, x.bus, f.label ?? f.address]; });
    expect(said.sort()).toEqual([['CAN1', 'CAN-A', '0x18F'], ['RX1', A429_BUSES[0], '206']]);
    expect(pairs(p).slice(1).map((x) => x.paths.length)).toEqual(Array(11).fill(1));
  });
});
