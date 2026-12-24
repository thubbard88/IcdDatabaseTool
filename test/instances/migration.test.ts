// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checksum } from '../../src/model/keys';
import { fromFiles } from '../../src/storage/jsonFiles';
import { designOf } from '../../src/storage/migrate';
import { stored } from '../../src/storage/names';
import { projectRequirements } from '../../src/webview/lib/requirements';
import { repeatedRecordIds, toInstances, toMessages } from '../../src/webview/lib/instances/form';
import { instanceFindings } from '../../src/webview/lib/instances/findings';
import type { Design, Project } from '../../src/webview/model/types';
import { openFormat1 } from '../formatAnswers';
import { copy, dice, randomOld, sampleDesign, storedSample } from './fixtures';

const FIXTURES = join(__dirname, '../fixtures');
const folder = (dir: string) => Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
const projects: [string, () => Project][] = [
  ['the sample', storedSample],
  ['the folder from before analog', () => stored(fromFiles(folder(join(FIXTURES, 'before-analog'))))],
  ...['sample', 'worked', 'messy'].map((n): [string, () => Project] => [`the ${n} folder of format 1`, () => stored(openFormat1(folder(join(FIXTURES, 'format1', n))))]),
];
/** The way that a file goes: nothing that JSON leaves out can carry the proof. */
const thereAndBack = (d: Design) => toMessages(copy(toInstances(copy(d))));

describe('the way to shared definitions and back', () => {
  it.each(projects)('gives the same checksum for %s', (_name, open) => {
    const p = open();
    for (const d of [designOf(p), p.committed]) expect(checksum(thereAndBack(d))).toBe(checksum(d));
  });

  it('gives the same checksum for 400 random projects with damaged data, and no ID twice that was not there twice', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const d = randomOld(dice(seed));
      const now = toInstances(copy(d));
      expect(checksum(toMessages(copy(now))), `seed ${seed}`).toBe(checksum(d));
      const twice = new Set(d.messages.map((m) => m.id).filter((id, i, all) => all.indexOf(id) < i));
      expect(repeatedRecordIds(now).filter((id) => !twice.has(id)), `seed ${seed}`).toEqual([]);
    }
  }, 60_000);

  it('keeps the order of devices in a row of roles, or changes no requirement by it', () => {
    const p = storedSample();
    expect(projectRequirements({ ...p, ...thereAndBack(designOf(p)) })).toEqual(projectRequirements(p));
  });

  it('gives two people the same records', () => {
    const d = sampleDesign();
    expect(checksum(toInstances(copy(d)))).toBe(checksum(toInstances(d)));
  });

  it('leaves the design that it is given as it was', () => {
    const d = sampleDesign();
    const was = checksum(d);
    toMessages(toInstances(d));
    expect(checksum(d)).toBe(was);
  });
});

describe('what the migration makes', () => {
  const d = toInstances(sampleDesign());
  it('gives every message its own definition, makes up no interface and pins nothing', () => {
    expect(d.definitions).toHaveLength(d.messages.length);
    expect(d.interfaces).toEqual([]);
    expect(d.devices.filter((x) => x.interfaceRevision)).toEqual([]);
    expect(d.unplaced).toBeUndefined();
    expect(d.definitions.every((x) => x.revisions.length === 1 && x.revisions[0].state === 'working')).toBe(true);
  });
  it('makes the IDs from the old ones', () => {
    const m = d.messages.find((x) => x.id === 'ICD-MSG-0142')!;
    expect(m).toMatchObject({ definition: 'ICD-DEF-0142-R1' });
    expect(d.definitions.find((x) => x.id === 'ICD-DEF-0142')!.revisions[0].encodings.map((e) => e.id)).toEqual(['ICD-DEF-0142-E0301', 'ICD-DEF-0142-E0302', 'ICD-DEF-0142-EEXAMPLE-ETH', 'ICD-DEF-0142-EEXAMPLE-SER']);
    expect(d.subscriptions.filter((s) => s.messageId === m.id).every((s) => /^ICD-SUB-0142-\d+$/.test(s.id))).toBe(true);
  });
  it('merges nothing that has the same name', () => {
    const old = sampleDesign();
    old.messages[1].name = old.messages[0].name;
    expect(toInstances(old).definitions).toHaveLength(old.messages.length);
  });
  it('keeps several publishers for a person to choose, and roles that lead nowhere', () => {
    const old = sampleDesign();
    old.roles['ICD-MSG-0142'] = { ...old.roles['ICD-MSG-0142'], 'ICD-DEV-0004': 'P' };
    old.roles['ICD-MSG-9999'] = { 'ICD-DEV-0004': 'P' };
    const now = toInstances(old);
    const m = now.messages.find((x) => x.id === 'ICD-MSG-0142')!;
    expect(m.publisher).toBeUndefined();
    expect(m.publishersToSettle).toHaveLength(2);
    expect(now.unplaced).toEqual([{ messageId: 'ICD-MSG-9999', device: 'ICD-DEV-0004', role: 'P' }]);
    expect(instanceFindings(now).filter((f) => f.rule === 'publisher').map((f) => f.item)).toEqual(['ICD-MSG-0142']);
  });
});
