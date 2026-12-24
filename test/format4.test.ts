// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checksum } from '../src/model/keys';
import { fromFiles, ontoStored, readFiles, toFiles } from '../src/storage/jsonFiles';
import { converted } from '../src/storage/records';
import type { StoredProject } from '../src/storage/storedProject';
import { copy, dice, randomOld, storedSample, threeAdcs, withConfiguration } from './instances/fixtures';

const scenario = (d = withConfiguration().d): StoredProject => ({ ...converted(storedSample()), ...d, committed: d });

describe('the files of format 4', () => {
  it('give back the project they were made from', () => {
    for (const p of [converted(storedSample()), scenario(), scenario(threeAdcs().d)]) {
      const files = toFiles(p);
      const { project, warnings } = readFiles(files);
      expect(warnings).toEqual([]);
      expect(checksum(project)).toBe(checksum(p));
      expect(toFiles(project, undefined, files)).toEqual(files);
    }
  });
  it('do so for 200 damaged projects', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const d = randomOld(dice(seed));
      const p = converted({ ...storedSample(), ...d, committed: copy(d) });
      expect(checksum(fromFiles(toFiles(p))), `seed ${seed}`).toBe(checksum(copy(p)));
    }
  }, 60_000);
});
