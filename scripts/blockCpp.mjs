// Writes the generated block headers of the cases of test/cpp before they are compiled (#433), for scripts/cppCheck.mjs.
// The programs are in test/blocks/generate/cppModels.ts. Bazel compiles the files that are checked in under test/cpp/cases,
// so a file there that is not what is made now is a failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MODELS = fileURLToPath(new URL('../test/blocks/generate/cppModels.ts', import.meta.url));
export const RECORD = 'RECORD=1 npx vitest run test/blocks/generate';

let loaded;
async function load() {
  const { build } = await import('esbuild');
  const at = fs.mkdtempSync(path.join(os.tmpdir(), 'icd-block-cpp-'));
  try {
    const outfile = path.join(at, 'models.mjs');
    await build({ entryPoints: [MODELS], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'warning' });
    return await import(pathToFileURL(outfile).href);
  } finally {
    fs.rmSync(at, { recursive: true, force: true });
  }
}

/** What is wrong with the checked-in files of a case, or nothing. */
export function oldFiles(dir, files) {
  const text = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n') : undefined);
  const generated = path.join(dir, 'icd_blocks');
  const there = fs.existsSync(generated)
    ? fs.readdirSync(generated, { recursive: true, withFileTypes: true }).filter((x) => !x.isDirectory()).map((x) => path.relative(dir, path.join(x.parentPath, x.name)).replaceAll('\\', '/'))
    : [];
  return [
    ...Object.keys(files).filter((f) => text(path.join(dir, f)) !== files[f]).map((f) => `${f} is ${there.includes(f) ? 'old' : 'missing'}.`),
    ...there.filter((f) => !(f in files)).map((f) => `${f} is no longer generated.`),
  ];
}

export async function blockHeaders({ testCase, folder }) {
  const files = (await (loaded ??= load())).filesOf(testCase.name);
  if (!files) return;
  // The cases that run are built by Bazel too, from what is checked in.
  const old = testCase.kind === 'cases' ? oldFiles(testCase.dir, files) : [];
  if (old.length) throw new Error(`${old.join('\n')}\nRecord them again: ${RECORD}`);
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.writeFileSync(path.join(folder, file), text);
  }
}
