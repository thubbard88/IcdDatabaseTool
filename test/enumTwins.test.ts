import { describe, expect, it } from 'vitest';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named, stored } from '../src/storage/names';
import { keptDesign } from '../src/storage/records';
import { candidateOf, release, releaseBlockers } from '../src/webview/lib/baselines';
import { runChecks } from '../src/webview/lib/checks';
import { generateHeader, headerBanner } from '../src/webview/lib/codegen';
import { defaultTemplate } from '../src/webview/lib/codeTemplates';
import { requiredDeliveries } from '../src/webview/lib/deliveries';
import { healthOf } from '../src/webview/lib/health';
import { renderTemplate } from '../src/webview/lib/jinja';
import { releaseFiles } from '../src/webview/lib/releaseFiles';
import { missingParts } from '../src/webview/lib/targets';
import { sampleProject } from '../src/webview/model/sample';
import type { CodeField, Project, Signal } from '../src/webview/model/types';
import { A, analogProject, editChannel } from './analogFixture';
import { releasable } from './releaseFixture';

/* Two signals whose enumerations have one name and different values: a header can declare only one of them. */

const LANGS = ['c', 'cpp'] as const;
const MODES = ['values', 'raw'] as const;
const PHY = 'ICD-PHY-0301';
const OLD = 'ICD-SIG-0616';
const NEW = 'ICD-SIG-9001';
type Change = (s: Signal) => void;
const other: Change = (s) => { s.enumValues![0].name = 'ADC3'; };

/** The sample with one message on CAN-A, and a second signal like [Source Select] in a frame of its own, or in the same one. */
function twins(change: Change, { within = false, name = '[Source Select]' } = {}): Project {
  const p = structuredClone(sampleProject());
  p.realizations = p.realizations.filter((r) => r.bus !== 'CAN-A' || r.id === PHY);
  const s = { ...structuredClone(p.signals.find((x) => x.id === OLD)!), id: NEW, name };
  change(s);
  p.signals.push(s);
  const r = p.realizations.find((x) => x.id === PHY)!;
  const f = r.frames[0];
  const ids = p.messages.find((m) => m.id === r.messageId)!.signalIds;
  ids.push(NEW);
  const field = f.layout!.fields.find((x) => x.signalId === OLD)!;
  const twin = { ...structuredClone(field), signalId: NEW, name: s.name, tag: 'TWIN', start: 55, code: { ...(field.code as CodeField), name: 'second_select' } };
  if (within) f.layout!.fields.push(twin);
  else {
    f.signalIds = ids.filter((id) => id !== NEW);
    r.frames.push({ ...structuredClone(f), id: `${PHY}-F2`, address: '0x190', signalIds: [NEW], layout: { ...structuredClone(f.layout!), fields: [twin] }, code: { ...f.code!, name: 'Second' } });
  }
  return p;
}
const make = (p: Project, lang: 'c' | 'cpp', mode: 'values' | 'raw' = 'values') => {
  const h = generateHeader(p, 'CAN-A', lang, mode);
  return { ...h, code: headerBanner(h) + renderTemplate(defaultTemplate(lang).text, { ...h.context }) };
};
const found = (p: Project) => runChecks(p).findings.filter((f) => f.rule === 'code-name');

describe('two signals with an enumeration of one name', () => {
  it.each([['in two frames', false], ['in one frame', true]] as const)('are not both in a header when their values differ, %s', (_, within) => {
    const p = twins(other, { within });
    for (const lang of LANGS) for (const mode of MODES) {
      const h = make(p, lang, mode);
      expect(h.ready).toBe(false);
      const [bad] = h.definitions.filter((d) => d.state === 'blocked');
      expect(bad.notes).toEqual([`SourceSelect would stand for two enumerations with different values, of [Source Select] (${OLD}) and of [Source Select] (${NEW}). Give one of them another name, also as the type in its layouts, or use one signal for both.`]);
      expect(h.definitions.filter((d) => d.state === 'included')).toHaveLength(within ? 0 : 1);
      expect(h.code).toContain('NOT FOR INTEGRATION');
      expect(h.code.slice(h.code.indexOf('*/'))).not.toContain('second_select');
    }
    const [f, ...more] = found(p);
    expect(more).toEqual([]);
    expect(f).toMatchObject({ level: 'Error', item: 'SourceSelect on CAN-A' });
    for (const id of [OLD, NEW]) expect(f.text).toContain(id);
    for (const t of f.targets) expect(missingParts(p, t)).toEqual([]);
  });
  it('is on Health, and keeps the header out of a release', () => {
    const p = twins(other);
    expect(JSON.stringify(healthOf(p, runChecks(p), requiredDeliveries(p)))).toContain('would stand for two enumerations');
    const saved = named(fromFiles(toFiles(stored(p))));
    expect(found(saved)).toHaveLength(1);
    expect(releaseBlockers(p).join()).toMatch(/error/);
    // A baseline released by an earlier version can have it.
    const r = releasable();
    const b = release(r, candidateOf(r), '2.4', 'someone', '2026-12-24T12:00:00Z').project.baselines[0];
    const files = releaseFiles({ ...b, snapshot: keptDesign(p) }, 'values').filter((f) => f.path.includes('can_a'));
    expect(files.map((f) => f.skip?.includes('would stand for two enumerations'))).toEqual([true, true]);
  });
  it('may have the same values, in any order and with other reserved ones', () => {
    const p = twins((s) => { s.enumValues!.reverse(); s.enumValues!.find((v) => v.reserved)!.name = 'SPARE'; });
    for (const lang of LANGS) expect(make(p, lang)).toMatchObject({ ready: true, context: { enums: [{ name: 'SourceSelect' }] } });
    expect(found(p)).toEqual([]);
  });
  it('are told apart when one is retired and its replacement is on the bus too', () => {
    const p = twins((s) => { other(s); s.replaces = OLD; });
    p.signals.find((s) => s.id === OLD)!.retiredBy = NEW;
    for (const lang of LANGS) expect(make(p, lang).definitions.find((d) => d.state === 'blocked')!.notes.join()).toContain(`${OLD} is retired: use ${NEW} in its place.`);
    expect(found(p)).toHaveLength(1);
  });
  it('are found on one bus only', () => {
    const p = twins(other);
    const r = p.realizations.find((x) => x.id === PHY)!;
    p.realizations.push({ ...structuredClone(r), id: 'ICD-PHY-9001', bus: 'CAN-B', frames: [{ ...r.frames.pop()!, id: 'ICD-PHY-9001-F1' }] });
    expect(found(p)).toEqual([]);
    for (const bus of ['CAN-A', 'CAN-B']) expect(generateHeader(p, bus, 'c', 'values').definitions.flatMap((d) => d.notes).join()).not.toContain('two enumerations');
  });
});

describe('a type that does not name the signal of its field', () => {
  it('is refused when that signal has other values, as after a rename of the signal alone', () => {
    const p = twins(other, { name: '[Backup Select]' });
    for (const lang of LANGS) expect(make(p, lang).definitions.find((d) => d.state === 'blocked')!.notes.join()).toContain(`[Backup Select] (${NEW})`);
    expect(found(p)).toHaveLength(1);
  });
  it('is right once the type has the new name too', () => {
    const p = twins(other, { name: '[Backup Select]' });
    (p.realizations.find((r) => r.id === PHY)!.frames[1].layout!.fields[0].code as CodeField).value = 'BackupSelect';
    for (const lang of LANGS) expect(make(p, lang).ready).toBe(true);
    expect(found(p)).toEqual([]);
  });
  it('is the signal of its own entry, when a field holds several', () => {
    const p = twins(other);
    const field = p.realizations.find((r) => r.id === PHY)!.frames[1].layout!.fields[0];
    field.code = [{ ...(field.code as CodeField), signalId: NEW }];
    delete field.signalId;
    p.realizations.find((r) => r.id === PHY)!.frames.shift();
    expect(make(p, 'c').context.enums[0].values[0].name).toBe('ADC3');
  });
});

it('two converters of one channel whose names come out the same are not both in a header', () => {
  const p = editChannel(analogProject(), A, (c) => ({ ...c, receivers: [...c.receivers, { ...c.receivers[0], device: 'dcu' }] }));
  expect(generateHeader(p, 'ANA-SPL', 'c', 'values').definitions[0]).toMatchObject({ state: 'blocked', notes: ['Two of its converters would be named left_surface_sensor_dcu_ain.'] });
});
