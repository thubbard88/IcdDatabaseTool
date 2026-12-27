// @vitest-environment node
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from '../scripts/aircraft/build';
import { runChecks } from '../src/core/checks';
import { named as withNames } from '../src/core/stored/names';
import { jsonRepository } from './present';

/* The script of the large sample aircraft, `npm run sample-aircraft`. */

const SOURCE = path.join(__dirname, '../scripts/aircraft');

describe('the script of the sample aircraft', () => {
  let folder: string;
  beforeAll(async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'aircraft-'));
    await build(SOURCE, folder);
  }, 120_000);
  afterAll(() => rm(folder, { recursive: true, force: true }));

  it('makes a project that opens, saves and opens again as it was, with the errors that its README names', async () => {
    const repo = jsonRepository(folder);
    const first = (await repo.load())!;
    expect(first.project.devices).toHaveLength(60);
    await repo.save(first.project, first.revision, first.unknown);
    const again = (await jsonRepository(folder).load())!;
    expect(again.project).toEqual(first.project);

    const errors = runChecks(withNames(again.project)).findings.filter((f) => f.level === 'Error');
    expect(errors.map((f) => `${f.rule} | ${f.item}`).sort()).toEqual([
      'address-reused | FPC_Pumps on CAN-FUEL',
      'bus-load | FR-FCS',
      'encoding | [Cabin Altitude] on CAN-ENV',
      'instance-input | FWC-1',
      'instance-input | PFD-2',
      'pin-reused | LGCU-1 J1 CAN1_H',
      'specified-delay | [Flap Surface Position] on A429-SFCC',
    ]);
    const readme = await readFile(path.join(folder, 'README.md'), 'utf8');
    const named = [...readme.matchAll(/^\| Error \| ([a-z-]+) \|/gm)].map((m) => m[1]);
    expect(named.sort()).toEqual(errors.map((f) => f.rule).sort());
  }, 60_000);

  it('refuses a folder with something in it, and writes nothing there', async () => {
    const full = await mkdtemp(path.join(tmpdir(), 'aircraft-full-'));
    try {
      await writeFile(path.join(full, 'notes.txt'), 'mine');
      await expect(build(SOURCE, full)).rejects.toThrow('not an empty folder');
      await expect(build(SOURCE, path.join(full, 'notes.txt'))).rejects.toThrow('not an empty folder');
      expect(await readdir(full)).toEqual(['notes.txt']);
    } finally { await rm(full, { recursive: true, force: true }); }
  });
});
