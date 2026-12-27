// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { addDevice } from '../src/core/deviceEdit';
import type { InstanceDesign, MessageDefinition } from '../src/core/instances/types';
import type { Project } from '../src/core/model/types';
import { named, settled } from '../src/core/stored/names';
import { designOfStored, kept, withDesign } from '../src/core/stored/records';
import { together } from '../src/core/together';
import * as copy from '../src/webview/model/workingCopy';
import { releasable } from './releaseFixture';

/**
 * A save went on top of others' work, and whoever asked for it never heard of it: the program ended, or the connection
 * broke. The edits are put back, or are still on screen, and meet what they have become. Issue #388.
 */

const NEW = 'ICD-SIG-777777';
const base = named(settled(releasable()));
const signal = (name: string, more = {}, id = NEW) => (p: Project): Project => ({ ...p, signals: [...p.signals, { id, name, type: 'float', ...more }] });
const design = (change: (d: InstanceDesign) => Partial<InstanceDesign>) => (p: Project): Project => { const d = structuredClone(designOfStored(kept(p))); return withDesign(p, { ...d, ...change(d) }); };
const message = (name: string) => design((d) => {
  const like = d.definitions[0].revisions[0];
  const definition = { id: 'ICD-DEF-888881', revisions: [{ ...structuredClone(like), id: 'ICD-DEF-888881-R1', label: '1', name, encodings: [{ id: 'ICD-DEF-888881-E1', frames: [{ ...structuredClone(like.encodings[0].frames[0]), id: 'ICD-DEF-888881-E1-F1' }] }] }] } as MessageDefinition;
  return {
    definitions: [...d.definitions, definition], messages: [...d.messages, { id: 'ICD-MSG-888881', definition: 'ICD-DEF-888881-R1', publisher: 'ICD-DEV-0004' }],
    realizations: [...d.realizations, { id: 'ICD-PHY-888881', messageId: 'ICD-MSG-888881', bus: 'ICD-BUS-0001', title: '', encodingId: 'ICD-DEF-888881-E1', frames: [{ id: 'ICD-PHY-888881-F1', of: 'ICD-DEF-888881-E1-F1' }] } as InstanceDesign['realizations'][number]],
  };
});
const edited = (own: Project) => { const mine = named(settled(own));  const how = copy.edit(copy.open(base, { session: 1, base: 'v0' }).state, () => mine, {}); if ('refused' in how) throw new Error(how.refused); return how.state; };
const count = (p: Project) => { const d = designOfStored(kept(p)); return [d.signals, d.devices, d.buses, d.definitions, d.messages, d.realizations, d.definitions.flatMap((x) => x.revisions)].map((x) => x.length); };
const lru = (name: string) => (p: Project) => addDevice(p, name, 'New', undefined, { uid: 'ICD-DEV-777777' });
const words = (n: string) => design((d) => ({ definitions: d.definitions.map((x, i) => (i ? x : { ...x, revisions: x.revisions.map((r) => ({ ...r, description: n })) })) }));
const released = design((d) => ({ definitions: d.definitions.map((x, i) => (i ? x : { ...x, revisions: x.revisions.map((r) => ({ ...r, state: 'released' as const })) })) }));
const revised = (own: string) => design((d) => ({ definitions: d.definitions.map((x, i) => (i ? x : { ...x, revisions: [...x.revisions, { ...structuredClone(x.revisions[0]), id: `${x.id}-R${own}`, label: '2', description: own, encodings: [] }] })) }));
const revisedAs = (own: string) => design((d) => ({ definitions: d.definitions.map((x, i) => (i ? x : { ...x, revisions: [...x.revisions, { ...structuredClone(x.revisions[0]), id: `${x.id}-R7`, label: own, description: own, encodings: [] }] })) }));

describe('edits that were stored on top of others’ work without their author hearing of it', () => {
  it.each([
    ['a new signal with the ID that the other gave', signal('[Mine]'), signal('[Theirs]')],
    ['a new LRU', lru('MINE'), lru('THEIRS')],
    ['a new message with all its parts', message('Mine'), message('Theirs')],
    ['an edit of a revision that the other released', words('mine'), released],
    ['a new revision with the label of the other', revised('7'), revised('8')],
  ])('are found there, and not stored once more: %s', (_what, mine, theirs) => {
    const page = edited(mine(base));
    const [ours, others] = [page.working, theirs(base)];
    const first = together(base, ours, others);
    if ('asks' in first) throw new Error(JSON.stringify(first));
    // The page still has them on the version of before, and the watch brings what is stored.
    const { state } = copy.arrived(page, { disk: named(first.project), revision: 'v2' }, {});
    expect([copy.isDirty(state), state.conflict, count(state.working)]).toEqual([false, undefined, count(first.project)]);
    // Or they are saved again before that.
    const again = together(base, ours, first.project);
    expect(again).toMatchObject({ project: expect.anything() });
    expect('project' in again && count(again.project)).toEqual(count(first.project));
  });

  it('ask when they were edited since, and nothing is there twice', () => {
    const first = together(base, signal('[Mine]')(base), signal('[Theirs]')(base));
    const { state } = copy.arrived(edited(signal('[Mine]', { description: 'later' })(base)), { disk: named('project' in first ? first.project : base), revision: 'v2' }, {});
    expect(copy.clashes(state).length + state.working.signals.filter((s) => s.name === '[Mine]').length).toBeGreaterThan(0);
    expect(state.working.signals.filter((s) => s.name === '[Mine]')).toHaveLength(1);
  });

  it.each([
    ['a new signal that has another name since', signal('[Mine]'), signal('[Later]'), signal('[Theirs]'), /Your new signal \[Later\] now has the ID .*\[Mine\] \(ICD-SIG-\w+\) is stored and new as well\. If one of them is an earlier version of yours, remove it\./],
    ['a new revision with other words since', revisedAs('mine'), revisedAs('later'), revisedAs('theirs'), /Your new part \S+-R7 has the ID \S+ now, beside \S+, which is stored and new as well\. If one of them is an earlier version of yours, remove it\./],
  ])('say so when they cannot be known again: %s', (_what, mine, later, theirs, words) => {
    const first = together(base, edited(mine(base)).working, theirs(base));
    if ('asks' in first) throw new Error(JSON.stringify(first));
    expect(first.notes.join(' ')).not.toMatch(/earlier version/);
    const { effects } = copy.arrived(edited(later(base)), { disk: named(first.project), revision: 'v2' }, {});
    expect(effects.map((e) => ('text' in e ? e.text : '')).join(' ')).toMatch(words);
    const again = together(base, edited(later(base)).working, first.project);
    expect(('asks' in again ? again.why : again.notes).join(' ')).toMatch(words);
  });
});
