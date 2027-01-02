// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { bindChoices, icdNames, namesAgree, rateWord, readersOf, setBinding, setRateChange, variableOf } from '../../src/core/blocks/binding';
import { moveBlock } from '../../src/core/blocks/edit';
import { handOver } from '../../src/core/designEdits';
import { withoutLinksTo } from '../../src/core/blocks/bindings';
import { blockFaults } from '../../src/core/blocks/faults';
import { blockRules } from '../../src/core/checks/blocks';
import { judge, runChecks } from '../../src/core/checks';
import { analyse } from '../../src/core/checks/analysis';
import { blockSignalRules } from '../../src/core/checks/blockSignals';
import type { BlockPort, DataType, Project, Signal, SoftwareBlock } from '../../src/core/model/types';
import { subscribersOf, publishersOf } from '../../src/core/routing';
import { sampleProject } from '../../src/webview/model/sample';
import { BLOCK, PORT, withBlocks } from './fixture';

/* Issue #452: ports of root blocks and the signals of the ICD. */

const base = sampleProject();
/** A received signal of the sample, on a bus with a rate, and who receives and sends it. */
const signal = base.signals.find((s) => s.type === 'float' && s.unit && base.messages.some((m) => m.signalIds.includes(s.id) && subscribersOf(base, m).length && publishersOf(base, m).length
  && base.realizations.some((r) => r.messageId === m.id && r.frames.some((f) => f.rateHz > 0))))!;
const message = base.messages.find((m) => m.signalIds.includes(signal.id) && subscribersOf(base, m).length && publishersOf(base, m).length)!;
const device = (name: string) => base.devices.find((d) => d.id === name)!;
const receiver = device(subscribersOf(base, message)[0]);
const sender = device(publishersOf(base, message)[0]);
const uid = (d: typeof receiver) => d.uid ?? d.id;
const arrives = Math.max(...base.realizations.filter((r) => r.messageId === message.id).flatMap((r) => r.frames.map((f) => f.rateHz)));

const EXEC = 'ICD-BLK-200001';
const LEAF = 'ICD-BLK-200002';
const IN = `${EXEC}-P200001`;
const own: DataType = { base: 'double', unit: signal.unit };
/** exec on the receiver, with one in port that a code block reads. */
function program(port: Partial<BlockPort> = {}, exec: Partial<SoftwareBlock> = {}, leaf: Partial<SoftwareBlock> = {}, change: Partial<Signal> = {}, binding: object | null = {}): Project {
  const p: Project = {
    ...base,
    signals: base.signals.map((s) => (s.id === signal.id ? { ...s, ...change } : s)),
    blocks: [
      { id: EXEC, name: 'exec', kind: 'parent', rateHz: arrives, lrus: [uid(receiver)], ports: [{ id: IN, name: 'value', place: 1, direction: 'in', type: own, ...(binding && { icd: [{ id: `${IN}-B200001`, signal: signal.id, ...binding }] }), ...port }], ...exec },
      { id: LEAF, name: 'filter', kind: 'code', parent: EXEC, source: { form: 'function', path: 'a.cpp' }, ports: [{ id: `${LEAF}-P200001`, name: 'value', place: 1, direction: 'in', type: own, from: IN }], ...leaf },
    ],
  };
  return p;
}
const found = (p: Project) => judge(analyse(p), blockSignalRules);
/** The findings of this port, without those of signals that no block reads. */
const errors = (p: Project) => found(p).findings.filter((f) => !f.id.endsWith(':unread')).map((f) => f.text);

describe('a port that fits its signal', () => {
  it('has no finding', () => {
    expect(errors(program())).toEqual([]);
    expect(found(program()).unassessed).toEqual([]);
  });

  it('is said to fit only while something is bound', () => {
    expect(judge(analyse(withoutBlocks()), blockSignalRules)).toEqual({ findings: [], unassessed: [], passing: [] });
  });
});
const withoutBlocks = (): Project => base;

describe('the unit', () => {
  it('is an error when it is another one, with nothing converted', () => {
    const other = signal.unit === 'ft' ? 'm' : 'ft';
    expect(errors(program({ type: { base: 'double', unit: other } }))[0]).toBe(`exec.value is in ${other}, and signal ${signal.name} is in ${signal.unit}. Nothing is converted.`);
    expect(errors(program({ type: { base: 'double' } }))[0]).toContain('is without a unit');
    expect(errors(program({}, {}, {}, { unit: undefined }))[0]).toContain('and signal');
  });

  it('is the same in another spelling', () => {
    expect(errors(program({ type: { base: 'double', unit: 'sec' } }, {}, {}, { unit: 's' }))).toEqual([]);
  });
});

describe('the type and the range', () => {
  it('takes a float or double for a float, and nothing else', () => {
    expect(errors(program({ type: { base: 'float', unit: signal.unit } }))).toEqual([]);
    expect(errors(program({ type: { base: 'int32', unit: signal.unit } }))[0]).toContain('is not a float or double');
    expect(errors(program({ type: { base: 'double', unit: signal.unit, length: 3 } }))[0]).toContain('is an array');
    expect(errors(program({}, {}, {}, { type: 'bool' }))[0]).toContain('is not a bool');
  });

  it('wants a whole number that holds all values of the signal', () => {
    const uint = (base: string) => program({ type: { base: base as DataType['base'], unit: signal.unit } }, {}, {}, { type: 'uint', min: 0, max: 1000 });
    expect(errors(uint('uint16'))).toEqual([]);
    expect(errors(uint('int32'))).toEqual([]);
    expect(errors(uint('uint8'))[0]).toBe(`exec.value is uint8, which holds 0 to 255. Signal ${signal.name} goes from 0 to 1000.`);
    expect(errors(uint('double'))[0]).toContain('is not a whole number');
    const open = program({ type: { base: 'uint16', unit: signal.unit } }, {}, {}, { type: 'uint', min: undefined, max: undefined });
    expect(errors(open)).toEqual([]);
    expect(found(open).unassessed.map((x) => x.text)).toEqual([`Whether uint16 holds signal ${signal.name} is not known: it states no largest value.`]);
  });

  it('compares an enumeration by its numbers', () => {
    const TYPE = 'ICD-BTY-200001';
    const withEnum = (values: [string, string][]) => {
      const p = program({ type: { base: TYPE } }, {}, { ports: [{ id: `${LEAF}-P200001`, name: 'value', place: 1, direction: 'in', type: { base: TYPE }, from: IN }] },
        { type: 'enum', unit: undefined, enumValues: [{ value: 0, name: 'Off', meaning: '' }, { value: 1, name: 'On', meaning: '' }, { value: 3, name: 'Spare', meaning: '', reserved: true }] });
      return { ...p, blockTypes: [{ id: TYPE, name: 'Mode', kind: 'enum' as const, base: 'uint8' as const, values: values.map(([name, number], i) => ({ id: `${TYPE}-V20000${i}`, name, place: i + 1, number })) }] };
    };
    expect(errors(withEnum([['Off', '0'], ['On', '1']]))).toEqual([]);
    expect(errors(withEnum([['Off', '0']]))[0]).toContain('has On (1), and the enumeration of the port has no such number');
    expect(errors(withEnum([['Off', '0'], ['On', '1'], ['Test', '2']]))[0]).toContain('has Test (2), and signal');
    const named = found(withEnum([['Off', '0'], ['Active', '1']])).findings.filter((f) => f.id.includes(':names'));
    expect(named.map((f) => [f.level, f.text])).toEqual([['Warning', 'exec.value: values of one number have two names: Active and On (1).']]);
  });
});

describe('the rate', () => {
  const fast = arrives * 2;
  const slow = arrives / 2;
  const MARK = ' Mark the port as a rate change if the newest value that arrived will do.';
  const marked = (p: Project) => (setRateChange(p, IN, true) as { project: Project }).project;

  it('is an error when a block reads faster or slower than the signal arrives', () => {
    expect(errors(program({}, { rateHz: fast }))).toEqual([`exec.value is read at ${fast} Hz by exec.filter, and ${signal.name} arrives at ${receiver.id} at ${arrives} Hz.${MARK}`]);
    expect(errors(program({}, { rateHz: slow }))[0]).toContain(`is read at ${slow} Hz`);
    // A slow block in a fast program is no faster than its own rate.
    expect(errors(program({}, { rateHz: fast }, { rateHz: arrives }))).toEqual([]);
    expect(rateWord(program({}, { rateHz: fast }), IN)).toBeUndefined();
  });

  it('is no finding where the port is marked, and the port shows how', () => {
    for (const [rate, word] of [[fast, 'hold'], [slow, 'sample']] as const) {
      const p = marked(program({}, { rateHz: rate }));
      expect(errors(p)).toEqual([]);
      expect(found(p).unassessed).toEqual([]);
      expect(rateWord(p, IN)).toBe(word);
      // No rule for blocks refuses or warns of a mark on a port without a line.
      expect(judge(analyse(p), blockRules).findings.filter((f) => f.text.includes('rate change'))).toEqual([]);
      expect(blockFaults(p, EXEC)).toEqual(blockFaults(program({}, { rateHz: rate }), EXEC));
    }
  });

  it('warns of a mark between equal rates, as on a line', () => {
    const p = marked(program({}, { rateHz: arrives }));
    expect(found(p).findings.filter((f) => f.id.endsWith(':mark')).map((f) => [f.level, f.text])).toEqual([['Warning', `exec.value is marked as a rate change, and is read at the rate at which ${signal.name} arrives.`]]);
    expect(rateWord(p, IN)).toBeUndefined();
  });

  it('is unassessed where a rate is not known', () => {
    expect(found(program({}, { rateHz: undefined })).unassessed.map((x) => x.text)).toEqual(['A block that reads exec.value has no rate, so it is not judged against ' + signal.name + '.']);
    const p = program();
    const silent = { ...p, realizations: p.realizations.map((r) => ({ ...r, frames: r.frames.map((f) => ({ ...f, rateHz: 0 })) })) };
    expect(found(silent).unassessed.map((x) => x.text)).toEqual([`How often ${signal.name} arrives at ${receiver.id} is not known, so the rate of exec.value is not judged.`]);
  });

  it('takes the mark only on a bound in port of a root, and drops it with the binding', () => {
    expect(setRateChange(program({}, {}, {}, {}, null), IN, true)).toEqual({ refused: expect.stringContaining('bound to the ICD') });
    expect(setRateChange(program(), `${LEAF}-P200001`, true)).toEqual({ refused: expect.stringContaining('Only an in port of a root block') });
    const p = marked(program());
    expect(setRateChange(p, IN, true)).toEqual({ project: p });
    expect((setRateChange(p, IN, false) as { project: Project }).project.blocks![0].ports[0]).not.toHaveProperty('rateChange');
    expect((setBinding(p, IN, undefined, undefined) as { project: Project }).project.blocks![0].ports[0]).not.toHaveProperty('rateChange');
    expect(withoutLinksTo(p, new Set([signal.id])).blocks![0].ports[0]).not.toHaveProperty('rateChange');
    const moved = moveBlock({ ...p, blocks: [...p.blocks!, { id: 'ICD-BLK-200008', name: 'above', kind: 'parent', ports: [] }] }, EXEC, 'ICD-BLK-200008');
    expect((moved as { project: Project }).project.blocks!.find((b) => b.id === EXEC)!.ports[0]).not.toHaveProperty('rateChange');
  });
});

describe('whether the LRU has the signal', () => {
  it('is an error when it does not receive it', () => {
    const p = program({}, { lrus: [uid(sender)] });
    expect(errors(p)[0]).toContain(`which ${sender.id} does not receive.`);
  });

  it('is an error when an out port is bound to what it does not send', () => {
    const out = (lru: typeof receiver) => program({ direction: 'out' }, { lrus: [uid(lru)] }, { ports: [] });
    expect(errors(out(sender))).toEqual([]);
    expect(errors(out(receiver))[0]).toContain(`which ${receiver.id} does not send`);
  });

  it('warns of a received signal that no block reads, only at an LRU with software', () => {
    const unread = (p: Project) => found(p).findings.filter((f) => f.id.endsWith(':unread'));
    const p = program({}, {}, {}, {}, null);
    expect(unread(p).map((f) => f.level)).toEqual(['Warning']);
    expect(unread(p)[0].text).toMatch(new RegExp(`^${receiver.id} receives .*, and no block of exec reads them\\.$`));
    expect(unread(p)[0].text).toContain(signal.name);
    expect(unread(program()).map((f) => f.text).join()).not.toContain(signal.name);
    expect(unread(program({}, { lrus: [] }, {}, {}, null))).toEqual([]);
    expect(unread(p).every((f) => f.devices.join() === receiver.id)).toBe(true);
  });
});

describe('a binding that has no meaning', () => {
  const inner = { ports: [{ id: `${LEAF}-P200001`, name: 'value', place: 1, direction: 'in' as const, type: own, from: IN, icd: [{ id: `${LEAF}-P200001-B200001`, signal: signal.id }] }] };
  it.each([
    ['on a block inside', program({}, {}, inner), 'Only a port of a root block is.'],
    ['names LRUs on a block inside', program({}, {}, { lrus: [uid(receiver)] }), 'Only a root block does.'],
    ['a root without LRUs', program({}, { lrus: [] }), 'runs on no LRU'],
    ['an LRU that is gone', program({}, { lrus: ['ICD-DEV-9999'] }), 'runs on an LRU that is gone'],
    ['an LRU that the block does not run on', program({}, {}, {}, {}, { lru: uid(sender) }), 'which does not run block exec'],
    ['a signal that is gone', program({}, {}, {}, {}, { signal: 'ICD-SIG-999999' }), 'bound to a signal that is gone'],
    ['nothing named', program({}, {}, {}, {}, { signal: undefined }), 'neither a signal nor a discrete'],
    ['a message without the signal', program({}, {}, {}, {}, { message: 'ICD-MSG-999999' }), 'does not carry it'],
    ['two bindings for one LRU', program({ icd: [{ id: `${IN}-B200001`, signal: signal.id }, { id: `${IN}-B200002`, lru: uid(receiver), signal: signal.id }] }), 'is bound twice'],
    ['a call port', program({ type: undefined, call: { parameters: [] } }), 'is a call port'],
  ])('is found: %s', (_what, p, text) => expect(errors(p).join('\n')).toContain(text));

  it('says when two ports write one signal', () => {
    const p = program({ direction: 'out' }, { lrus: [uid(sender)] }, { ports: [] });
    const two = { ...p, blocks: [...p.blocks!, { ...p.blocks![0], id: 'ICD-BLK-200009', name: 'other', ports: [{ ...p.blocks![0].ports[0], id: 'ICD-BLK-200009-P200001', icd: [{ id: 'ICD-BLK-200009-P200001-B200001', signal: signal.id }] }] }] };
    expect(errors(two)).toContain(`exec.value and other.value are all bound to ${signal.name} of ${sender.id}. One port writes a value.`);
  });

  it('opens the port, and neither hangs nor throws', () => {
    const p = program({}, { lrus: ['x'], parent: EXEC }, { kind: 'parent', parent: LEAF });
    expect(() => runChecks(p)).not.toThrow();
    expect(found(program({ type: { base: 'double' } })).findings[0].targets[0]).toMatchObject({ screen: 'blocks', target: { item: IN } });
  });
});

describe('setBinding', () => {
  const p = program({}, {}, {}, {}, null);
  const icd = (x: ReturnType<typeof setBinding>) => { if ('refused' in x) throw new Error(x.refused); return x.project.blocks![0].ports[0].icd; };

  it('binds a port, changes the signal and takes it away', () => {
    const bound = setBinding(p, IN, undefined, { signal: signal.id, message: message.id });
    expect(icd(bound)).toEqual([{ id: expect.stringMatching(new RegExp(`^${IN}-B\\d{6}$`)), signal: signal.id, message: message.id }]);
    const project = (bound as { project: Project }).project;
    expect(setBinding(project, IN, undefined, { signal: signal.id, message: message.id })).toEqual({ project });
    expect(icd(setBinding(project, IN, undefined, undefined))).toBeUndefined();
    expect(icdNames(project, project.blocks![0].ports[0])).toEqual([{ name: signal.name, signal: signal.id }]);
  });

  it('keeps what the others had when one LRU gets a binding of its own', () => {
    const both = { ...p, blocks: [{ ...p.blocks![0], lrus: [uid(receiver), uid(sender)].sort() }, p.blocks![1]] };
    const all = (setBinding(both, IN, undefined, { signal: signal.id }) as { project: Project }).project;
    const other = base.signals.find((s) => s.id !== signal.id)!.id;
    expect(icd(setBinding(all, IN, uid(sender), { signal: other }))!.map((x) => [x.lru, x.signal]).sort()).toEqual([[uid(receiver), signal.id], [uid(sender), other]].sort());
    expect(icd(setBinding(all, IN, uid(sender), undefined))!.map((x) => x.lru)).toEqual([uid(receiver)]);
  });

  it.each([
    ['a block inside', p, `${LEAF}-P200001`, undefined, { signal: signal.id }, 'Only a port of a root block'],
    ['no LRU', program({}, { lrus: [] }, {}, {}, null), IN, undefined, { signal: signal.id }, 'runs on no LRU'],
    ['another LRU', p, IN, uid(sender), { signal: signal.id }, 'does not run on that LRU'],
    ['a signal that is gone', p, IN, undefined, { signal: 'ICD-SIG-999999' }, 'not there any more'],
    ['a discrete that is gone', p, IN, undefined, { discrete: 'x' }, 'not there any more'],
    ['a message without it', p, IN, undefined, { signal: signal.id, message: 'x' }, 'does not carry'],
  ])('refuses %s', (_what, project, port, lru, target, why) => {
    expect(setBinding(project as Project, port, lru, target)).toEqual({ refused: expect.stringContaining(why) });
  });
});

describe('what can be chosen', () => {
  it('offers what the LRU receives for an in port, with the software variable', () => {
    expect(bindChoices(program({}, {}, {}, {}, null), IN).map((c) => c.signal)).toContain(signal.id);
    expect(bindChoices(program({ direction: 'out' }, {}, { ports: [] }, {}, null), IN).map((c) => c.signal)).not.toContain(signal.id);
    const p = program();
    const mapped = { ...p, mappings: [...p.mappings.filter((m) => !(m.device === receiver.id && m.signalId === signal.id)), { device: receiver.id, signalId: signal.id, variable: 'air.other_name', simulation: '' }] } as Project;
    expect(variableOf(mapped, IN, uid(receiver), signal.id)).toEqual({ variable: 'air.other_name', differs: `The variable in ${receiver.id} is air.other_name, and the port is value.` });
    expect(bindChoices(mapped, IN).find((c) => c.signal === signal.id)?.variable).toBe('air.other_name');
  });

  it('knows when the names agree', () => {
    expect(['value', 'nav.value', 'nav->value', 'Nav::value', 'nav.value[2]'].map((v) => namesAgree(v, 'value'))).toEqual([true, true, true, true, true]);
    expect(namesAgree('nav.values', 'value')).toBe(false);
  });
});

describe('who reads a port', () => {
  it('goes through parents and code blocks that hand on, and adds a step of the parent for a delay', () => {
    const p = withBlocks();
    expect(readersOf(p, PORT.execPitch)).toEqual([{ block: BLOCK.filter, path: 'exec.nav_filter', rateHz: 100, delaySec: 0.01 }]);
    const late = program({}, { rateHz: 100 }, { ports: [{ id: `${LEAF}-P200001`, name: 'value', place: 1, direction: 'in', type: own, from: IN, delayed: true }] });
    expect(readersOf(late, IN)).toEqual([{ block: LEAF, path: 'exec.filter', rateHz: 100, delaySec: 0.02 }]);
  });

  it('has no delay where a rate is not known, and ends in a circle', () => {
    expect(readersOf(program({}, { rateHz: undefined }), IN)[0]).not.toHaveProperty('delaySec');
    const ring = program({}, {}, { kind: 'parent', ports: [{ id: `${LEAF}-P200001`, name: 'value', place: 1, direction: 'in', type: own, from: `${LEAF}-P200001` }] });
    expect(readersOf(ring, IN)).toEqual([]);
  });
});

describe('a binding after the data of the ICD changes', () => {
  const bound = (p: Project) => p.blocks![0].ports[0].icd;

  it('stays when the signal is renamed', () => {
    const renamed = program({}, {}, {}, { name: 'Renamed' });
    expect(bound(renamed)).toEqual(bound(program()));
    expect(errors(renamed)).toEqual([]);
    expect(icdNames(renamed, renamed.blocks![0].ports[0])[0].name).toBe('Renamed');
  });

  it('stays when an LRU takes the place of another, and moves with it', () => {
    const p = program();
    const after = handOver(p, uid(receiver), 'ICD-DEV-9000');
    expect(after.blocks![0].lrus).toEqual(['ICD-DEV-9000']);
    expect(bound(after)).toEqual(bound(p));
  });

  it('stays when the LRU stops receiving, and Checks says so', () => {
    const p = program();
    const row = { ...p.roles[message.id] };
    delete row[receiver.id];
    const after = { ...p, roles: { ...p.roles, [message.id]: row } };
    expect(bound(after)).toEqual(bound(p));
    expect(errors(after)[0]).toContain(`which ${receiver.id} does not receive`);
  });
});
