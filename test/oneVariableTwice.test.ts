// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { addBinding, addConfiguration } from '../src/core/bindings/edit';
import { placesOf, type Free } from '../src/core/bindings/follow';
import { resolvedFor } from '../src/core/bindings/resolved';
import type { Project, SignalBinding } from '../src/core/model/types';
import { named, settled } from '../src/core/stored/names';
import { kept, opened } from '../src/core/stored/records';
import { together } from '../src/core/together';
import { sampleProject } from '../src/webview/model/sample';
import * as copy from '../src/webview/model/workingCopy';

/** Two people each give one name of software, or one channel of a recorder, to another value. The pages of the bindings call that an error, so it asks. Issue #388. */

const [RIG, REC] = ['ICD-TGT-777777', 'ICD-TGT-777778'];
const start = named(opened(kept({ ...sampleProject(), targets: [{ id: RIG, name: 'Rig', key: 'rig', kind: 'software' }, { id: REC, name: 'Recorder', key: 'rec', kind: 'observer' }] })));
const received = start.devices.map((d) => [...placesOf(start, d.uid ?? d.id).values()].filter((x) => x.subscriptionId)).find((xs) => new Set(xs.map((x) => x.signalId)).size > 1)!;
const [one, two] = [received[0], received.find((x) => x.signalId !== received[0].signalId)!];
const configured = addConfiguration(start, { name: 'Bench', default: 'hardware', lrus: { [one.device]: RIG }, observers: [REC] });
const base = named(settled(configured.project!));
const value = ({ device, signalId, subscriptionId, frameId, port }: Free) => ({ device, signalId, subscriptionId, frameId, port });
let n = 0;
const bind = (at: Free, target: string, path: string, more: Partial<SignalBinding> = {}): Project => {
  const r = addBinding(base, { target, ...value(at), path, ...(target === REC ? { point: 'wire', sample: 'update' } : {}), ...more }, { take: () => `ICD-BND-70000${n += 1}` } as never);
  if (!r.project) throw new Error(r.refused);
  return named(settled(r.project));
};
const mapped = (at: Free, variable: string): Project => named(settled({ ...base, mappings: [...base.mappings.filter((m) => m.signalId !== at.signalId), { ...value(at), device: base.devices.find((d) => (d.uid ?? d.id) === at.device)!.id, variable, type: 'float', requirement: '', simulation: '' }] }));
const codes = (p: Project) => new Set(resolvedFor(p, configured.id!).diagnostics.map((d) => d.code));

describe.each([
  ['a variable of an endpoint', RIG, 'written-twice', /^Two variables are called in\.speed \(.+, Rig\) now/, bind(one, RIG, 'in.speed'), bind(two, RIG, 'in.speed')],
  ['a channel of a recorder', REC, 'channel-twice', /^Two recorder channels are called in\.speed \(Recorder\) now/, bind(one, REC, 'in.speed'), bind(two, REC, 'other', { alternates: ['in.speed'] })],
  ['a variable of flight software', undefined, undefined, /^Two variables are called in\.speed \(.+, Flight software\) now/, mapped(one, 'in.speed'), mapped(two, 'in.speed')],
] as const)('%s', (_what, _target, code, words, a, b) => {
  it.each([['mine second', a, b], ['theirs second', b, a]])('with one name asks when the save meets it: %s', (_way, mine, theirs) => {
    expect(together(base, mine, theirs)).toEqual({ asks: [], why: [expect.stringMatching(words)] });
  });

  it('asks before the next save when it came in earlier, and the page of the bindings shows it', () => {
    const page = copy.edit(copy.open(base, { session: 1, base: 'v0' }).state, () => a, {});
    if ('refused' in page) throw new Error(page.refused);
    const { state } = copy.arrived(page.state, { disk: b, revision: 'v1' }, {});
    if (code) expect([a, b, state.working].map((p) => codes(p).has(code))).toEqual([false, false, true]);
    const first = copy.askFirst(state)!;
    expect(first.effects).toEqual([{ do: 'sayNotDone', text: expect.stringMatching(words.source.slice(1)) }]);
    expect(copy.askFirst(first.state)).toBeUndefined();
  });

  it('asks nothing where the names differ', () => {
    const other = code === undefined ? mapped(two, 'in.other') : bind(two, code === 'channel-twice' ? REC : RIG, 'in.other');
    expect(together(base, a, other)).toMatchObject({ notes: [] });
  });
});
