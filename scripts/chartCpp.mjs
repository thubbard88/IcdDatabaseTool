// Writes the files of the chart cases of test/cpp before they are compiled (#446), for scripts/cppCheck.mjs. They are made
// by test/blocks/generate/chartModels.ts. Bazel compiles what is checked in, so an old file there is a failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { oldFiles } from './blockCpp.mjs';

const MODELS = fileURLToPath(new URL('../test/blocks/generate/chartModels.ts', import.meta.url));
export const RECORD = 'RECORD=1 npx vitest run test/blocks/generate/chart.test.ts';

let loaded;
async function load() {
  const { build } = await import('esbuild');
  const at = fs.mkdtempSync(path.join(os.tmpdir(), 'icd-chart-cpp-'));
  try {
    const outfile = path.join(at, 'models.mjs');
    await build({ entryPoints: [MODELS], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'warning' });
    return await import(pathToFileURL(outfile).href);
  } finally {
    fs.rmSync(at, { recursive: true, force: true });
  }
}

export async function chartCpp({ testCase, folder, root }) {
  if (testCase.name !== 'cases/chart-traces') return;
  const files = (await (loaded ??= load())).traceCase(root);
  // main.cpp and expected.txt lie beside icd_blocks, which oldFiles reads by itself.
  const old = oldFiles(testCase.dir, files);
  if (old.length) throw new Error(`${old.join('\n')}\nRecord them again: ${RECORD}`);
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.writeFileSync(path.join(folder, file), text);
  }
}
