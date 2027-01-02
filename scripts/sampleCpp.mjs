// Writes the files of the case of the sample aircraft in test/cpp before it is compiled (#453), for scripts/cppCheck.mjs:
// the generated code of samples/puffin-p212 and its hand code. Bazel compiles what is checked in, so an old file is a failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { oldFiles } from './blockCpp.mjs';

const MODELS = fileURLToPath(new URL('../test/blocks/generate/sampleModels.ts', import.meta.url));
export const RECORD = 'RECORD=1 npx vitest run test/blocks/generate/sample.test.ts';

let loaded;
async function load() {
  const { build } = await import('esbuild');
  const at = fs.mkdtempSync(path.join(os.tmpdir(), 'icd-sample-cpp-'));
  try {
    const outfile = path.join(at, 'models.mjs');
    // The sources of the core find the sample from the folder of the repository, which the bundle is not in.
    await build({ entryPoints: [MODELS], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'warning', define: { __dirname: JSON.stringify(path.dirname(MODELS)) } });
    return await import(pathToFileURL(outfile).href);
  } finally {
    fs.rmSync(at, { recursive: true, force: true });
  }
}

export async function sampleCpp({ testCase, folder }) {
  if (testCase.name !== 'cases/sample-fcc') return;
  const files = (await (loaded ??= load())).sampleCase();
  // The hand code lies beside main.cpp, outside icd_blocks, which oldFiles reads by itself.
  const old = [...oldFiles(testCase.dir, files)];
  if (old.length) throw new Error(`${old.join('\n')}\nRecord them again: ${RECORD}`);
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.writeFileSync(path.join(folder, file), text);
  }
}
