// Writes the generated files of the logic cases of test/cpp before they are compiled (#449), for scripts/cppCheck.mjs, as
// blockCpp.mjs does for the block headers. The programs are in test/blocks/generate/logicCases.ts. Bazel compiles the files
// that are checked in, so a file there that is not what is made now is a failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { oldFiles, RECORD } from './blockCpp.mjs';

const CASES = fileURLToPath(new URL('../test/blocks/generate/logicCases.ts', import.meta.url));

let loaded;
async function load() {
  const { build } = await import('esbuild');
  const at = fs.mkdtempSync(path.join(os.tmpdir(), 'icd-logic-block-'));
  try {
    const outfile = path.join(at, 'cases.mjs');
    await build({ entryPoints: [CASES], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'warning' });
    return await import(pathToFileURL(outfile).href);
  } finally {
    fs.rmSync(at, { recursive: true, force: true });
  }
}

export async function logicBlocks({ testCase, folder }) {
  const files = (await (loaded ??= load())).filesOf(testCase.name);
  if (!files) return;
  const old = oldFiles(testCase.dir, files);
  if (old.length) throw new Error(`${old.join('\n')}\nRecord them again: ${RECORD}`);
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.writeFileSync(path.join(folder, file), text);
  }
}
