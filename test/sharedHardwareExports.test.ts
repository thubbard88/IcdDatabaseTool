// @vitest-environment node
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { candidateOf } from '../src/core/baselines';
import { FORM, stored } from '../src/core/stored/names';
import { designRead, instancesOf, keptToShow } from '../src/core/stored/records';
import { shareHardware } from '../src/core/instances/shareHardware';
import type { Project } from '../src/core/model/types';
import { DEFAULT_CODEC } from '../src/core/codec/cCodec';
import { releaseFiles } from '../src/core/releaseFiles';
import { pinCsv } from '../src/core/released';
import { csvFiles, sheetsOf } from '../src/core/sheets/workbook';
import { reportCsv } from '../src/core/report/reportCsv';
import { buildReport } from '../src/core/report/reportModel';
import { NO_FILTER } from '../src/core/report/scope';
import { requirementsCsv, projectRequirements } from '../src/core/requirements';
import { simulationFiles } from '../src/core/simulation/files';
import { simulinkFiles } from '../src/core/simulink/files';
import { run as runCli } from '../src/cli/run';
import { folderOf, held, scratch } from './cliFolder';
import { CONNECTOR, ownHardware } from './instances/ownHardware';
import { projectOf } from './instances/project';

/* Issue 408: what a project gives away is the whole values of every LRU, whether a description says them or not. */

const made: string[] = [];
afterAll(() => made.forEach((f) => rmSync(f, { recursive: true, force: true })));

/** With nothing left to commit, so that the two differ in no history. */
const settled = (p: Project): Project => ({ ...p, committed: designRead(instancesOf(stored(p))) as Project['committed'] });
/** A baseline as `release` makes one. The fixture has errors, so it cannot be released. */
const released = (p: Project): Project => {
  const done = settled(p);
  const { revision, checksum } = candidateOf(done);
  return { ...done, baselines: [{ label: '1.0', format: FORM, state: 'Released', date: '2026-12-25T10:00:00Z', id: '1.0', revision, actor: 'Ann', checksum, generator: 'test', snapshot: structuredClone(keptToShow(done).committed) }] };
};

/** The same six LRUs before and after the description says what they have the same. */
function pair() {
  const s = ownHardware();
  const done = shareHardware(s.d, { revision: s.revision, devices: s.adcs, parts: { [CONNECTOR]: { values: { 'pins.9': { each: {} } } } } }, s.newId);
  expect(done.problems).toEqual([]);
  const after = projectOf(done.design);
  expect(after.connectors.some((c) => c.use)).toBe(true);
  return { before: settled(s.p), after: settled(after) };
}
/** A checksum is of the stored form, which a shared value is not stored in. */
/** And the time of a report of the working copy is that of the run. */
const sums = (text: string) => text.replace(/\b[0-9a-f]{8,64}\b/g, 'SUM').replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d|\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'TIME');
const text = (b: Uint8Array | string) => sums(typeof b === 'string' ? b : new TextDecoder().decode(b));

describe('exports of a project with shared hardware', () => {
  it('writes the same spreadsheets, pin lists and reports', () => {
    const { before, after } = pair();
    const files = (p: Project) => csvFiles(sheetsOf(p)).map((f) => [f.name, text(f.bytes)]);
    expect(files(after)).toEqual(files(before));
    const report = (p: Project) => { const r = buildReport({ project: p, source: { kind: 'working', unsaved: false }, scope: { kind: 'project' }, filter: NO_FILTER, breakdown: 'limiting', now: new Date(0), timeZone: 'UTC' }); if ('problem' in r) throw new Error(r.problem); return text(reportCsv(r.report)); };
    expect(report(after)).toBe(report(before));
    expect(text(requirementsCsv(after, projectRequirements(after)))).toBe(text(requirementsCsv(before, projectRequirements(before))));
    expect(simulationFiles(after).map((f) => text(f.make()))).toEqual(simulationFiles(before).map((f) => text(f.make())));
    expect(simulinkFiles(after).map((f) => f.make && text(f.make()))).toEqual(simulinkFiles(before).map((f) => f.make && text(f.make())));
  });

  it('gives the same files of a release, with the whole values of each LRU in the pin lists', () => {
    const { before, after } = pair();
    const [a, b] = [released(before), released(after)];
    const pins = pinCsv(b.baselines[0]);
    expect(pins).toContain('ADC-C,J1,DE-9,pin,3,ALT_P,ALT-1,Out,W13,FCC-1');
    expect(text(pins)).toBe(text(pinCsv(a.baselines[0])));
    const files = (p: Project) => releaseFiles(p.baselines[0], 'values', { codecs: { ...DEFAULT_CODEC, python: true, wireshark: true }, simulink: true, simulation: true })
      .filter((f) => !f.skip && f.type !== 'application/pdf').map((f) => [f.path.replace(/[0-9a-f]{8,}/g, 'SUM'), text(f.make())]);
    expect(files(b)).toEqual(files(a));
    const sheets = (p: Project) => csvFiles(sheetsOf(p, p.baselines[0])).map((f) => [f.name, text(f.bytes).replace(/^Format version.*$/m, '')]);
    expect(sheets(b)).toEqual(sheets(a));
  });

  it('gives the same files by the command line tool', async () => {
    const { before, after } = pair();
    const run = async (p: Project, args: string[]) => {
      const [folder, out] = [folderOf(released(p)), join(scratch(), 'out')];
      made.push(folder, out);
      const r = await runCli([args[0], folder, ...args.slice(1), '--out', out]);
      expect(r.code, JSON.stringify(r)).toBe(0);
      return Object.entries(held(out)).filter(([k]) => k.endsWith(':') && !k.endsWith('.pdf:')).map(([k, v]) => [k.replace(/[0-9a-f]{8,}/g, 'SUM'), text(Buffer.from(v, 'base64'))]);
    };
    for (const args of [['export', '--baseline', '1.0'], ['export']]) expect(await run(after, args), args.join(' ')).toEqual(await run(before, args));
  });
});
