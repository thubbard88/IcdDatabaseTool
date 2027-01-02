import fs from 'node:fs';
import path from 'node:path';
import { blockFiles } from '../../../src/core/blocks/generate/files';
import { named } from '../../../src/core/stored/names';
import { readFiles } from '../../present';

/** The case `cases/sample-fcc`: what the workbench generates for the program of the sample aircraft, and its hand code. */

const ROOT = path.join(__dirname, '../../..');
const SAMPLE = path.join(ROOT, 'samples/puffin-p212');

const filesBelow = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).replaceAll('\\', '/'));
const read = (file: string) => fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n');

/** Every file of the case but main.cpp and expected.txt, by its path in it. */
export function sampleCase(): Record<string, string> {
  const icd = path.join(SAMPLE, 'icd');
  const set = Object.fromEntries(filesBelow(icd).filter((f) => f.endsWith('.json')).map((f) => [f, read(path.join(icd, f))]));
  const made = blockFiles(named(readFiles(set).project), { source: 'working copy on baseline 1.0', bazel: false });
  const software = path.join(SAMPLE, 'software');
  return {
    ...Object.fromEntries(made.files.filter((f) => f.path.startsWith('icd_blocks/')).map((f) => [f.path, f.text])),
    ...Object.fromEntries(filesBelow(software).filter((f) => /\.[ch]pp$/.test(f)).map((f) => [f, read(path.join(software, f))])),
  };
}
