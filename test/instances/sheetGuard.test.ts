import { describe, expect, it } from 'vitest';
import { named } from '../../src/storage/names';
import { keptDesign, withDesign } from '../../src/storage/records';
import { notInSheets } from '../../src/webview/lib/sheets/beyond';
import { sheetsOf } from '../../src/webview/lib/sheets/workbook';
import { sampleProject } from '../../src/webview/model/sample';
import { redundantExample } from '../../src/webview/model/sampleRedundant';
import type { Project } from '../../src/webview/model/types';
import { planCsv } from '../sheetFixture';
import { copy, threeAdcs } from './fixtures';

/* A spreadsheet has no columns for shared definitions, revisions, interfaces and sources. So such a project is not exported, and an import says what it leaves as it is. */

const example = redundantExample();
const sample = sampleProject();
const [shared] = example.messages;
const several = example.devices.find((d) => example.mappings.some((m, i) => m.device === d.id && example.mappings.some((n, k) => k > i && n.device === d.id && n.signalId === m.signalId)))!;

describe('the export', () => {
  it('says what it cannot hold, and makes no file', () => {
    expect(notInSheets(example)).toMatch(/interface.*AirData_Status.*FCC/);
    expect(() => sheetsOf(example)).toThrow(/^A spreadsheet cannot say everything this project has: /);
    expect(() => sheetsOf(named(withDesign(sample, threeAdcs().d)))).toThrow(/revisions|several LRUs send/);
  });
  it('is as it was for a project without any of that', () => {
    expect(notInSheets(sample)).toBeUndefined();
    expect(sheetsOf(sample).length).toBeGreaterThan(20);
  });
  it('refuses a definition that is released, even where one LRU sends it', () => {
    const d = copy(keptDesign(sample));
    d.definitions[0].revisions[0].released = { by: 'me', date: '2026-01-01', checksum: 'x' };
    expect(notInSheets(named(withDesign(sample, d)))).toContain('definitions with revisions');
  });
});

describe('an import', () => {
  const left = async (p: Project, sheets: Record<string, string>) => {
    const got = await planCsv(p, sheets);
    expect(got.project).toBe(p);
    expect(got).toMatchObject({ conflicts: [], faults: [] });
    expect(got.rows.length).toBeGreaterThan(0);
    expect(got.rows.every((r) => r.state === 'out')).toBe(true);
    const notes = got.notes.filter((n) => n.what === 'Rows that are left out');
    expect(notes).toHaveLength(got.rows.length);
    return notes.map((n) => n.text);
  };
  it('leaves a shared message as it is, by name and by ID, on every sheet', async () => {
    const r = example.realizations.find((x) => x.messageId === shared.id)!;
    const signal = example.signals.find((s) => !shared.signalIds.includes(s.id)) ?? example.signals[0];
    for (const text of [
      ...await left(example, { Messages: `Message ID,Name,Subsystem,Description\n${shared.id},${shared.name},Air data,Other` }),
      ...await left(example, { Messages: `Name,Subsystem,Description\n${shared.name},Air data,Other` }),
      ...await left(example, { Message_signals: `Message,Signal\n${shared.name},${signal.name}` }),
      ...await left(example, { Transmissions: `Transmission ID,Message ID,Bus,Note\n${r.id},${shared.id},${r.bus},Other` }),
      ...await left(example, { Frames: `Frame record ID,Payload bytes\n${r.frames[0].id},4` }),
    ]) expect(text).toContain('Several LRUs send this message definition, which a spreadsheet cannot say. It stays as it is.');
  });
  it('leaves the software of an LRU with several sources as it is', async () => {
    const m = example.mappings.find((x) => x.device === several.id)!;
    const [text] = await left(example, { Software: `LRU,Signal ID,Variable\n${several.id},${m.signalId},other` });
    expect(text).toMatch(/has an interface|from several LRUs/);
  });
  it('still takes what has nothing to do with them, and keeps every variable of every source', async () => {
    const got = await planCsv(example, {
      Signals: `Name,Type,Description\nBrand New,Float,Added\n${shared.name},Float,Called like the shared message`, LRUs: 'Name,Title,Subsystem\nNEW-1,New one,Air data',
      Messages: 'Name,Subsystem\nBrand_New,Air data', Message_signals: `Message,Signal\nBrand_New,Brand New\nBrand_New,${shared.name}`, Software: 'LRU,Signal,Variable\nNEW-1,Brand New,fresh',
    });
    expect(got).toMatchObject({ conflicts: [], notes: [], faults: [] });
    expect(got.project.messages.find((m) => m.name === 'Brand_New')!.signalIds).toHaveLength(2);
    expect(got.project.mappings.slice(0, example.mappings.length)).toEqual(example.mappings);
    expect(got.project.mappings).toHaveLength(example.mappings.length + 1);
    const [before, after] = [keptDesign(example), keptDesign(got.project)];
    expect(after.interfaces).toEqual(before.interfaces);
    expect(after.definitions.slice(0, before.definitions.length)).toEqual(before.definitions);
  });
});
