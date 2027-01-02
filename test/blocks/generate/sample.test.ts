// @vitest-environment node
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { oldFiles } from '../../../scripts/blockCpp.mjs';
import { sampleCase } from './sampleModels';

const CASE = resolve('test/cpp/cases/sample-fcc');

describe('the C++ of the program of the sample aircraft, checked in for Bazel', () => {
  it('is what is made now, and the hand code is that of the sample', () => {
    const files = sampleCase();
    if (process.env.RECORD) {
      rmSync(join(CASE, 'icd_blocks'), { recursive: true, force: true });
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(dirname(join(CASE, file)), { recursive: true });
        writeFileSync(join(CASE, file), text);
      }
    }
    expect(oldFiles(CASE, files)).toEqual([]);
    // A hand file that the sample no longer has would still be compiled.
    const hand = readdirSync(CASE).filter((f) => /\.[ch]pp$/.test(f) && f !== 'main.cpp');
    expect(hand.filter((f) => !(f in files))).toEqual([]);
  });
});
