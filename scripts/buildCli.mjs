// Bundles the command line tool into one file and puts what an npm package needs beside it: npm run build:cli [-- folder]
// Nothing here publishes it. "private" in its package.json also keeps `npm publish` from doing so.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { sourceCommit } from './sourceCommit.mjs';

const root = path.resolve(import.meta.dirname, '..');
const folder = path.resolve(process.argv[2] ?? path.join(root, 'dist/cli'));
const { version, license, repository } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const file = path.join(folder, 'icd-workbench.js');

const { metafile } = await build({
  absWorkingDir: root, entryPoints: ['src/cli/main.ts'], outfile: file, bundle: true, platform: 'node', target: 'node22', format: 'cjs', define: { __ICD_COMMIT__: JSON.stringify(sourceCommit()) }, banner: { js: '#!/usr/bin/env node' }, metafile: true, logLevel: 'warning',
});
// It has to run with Node alone. Without packages it also needs no notices of theirs.
const strays = Object.keys(metafile.inputs).filter((f) => /node_modules|\.(tsx|css)$|src\/extension\/extension\.ts$/.test(f));
const needs = Object.values(metafile.outputs).flatMap((o) => o.imports).map((i) => i.path).filter((p) => !p.startsWith('node:'));
if (strays.length || needs.length) {
  fs.rmSync(file);
  console.error(`The command line tool would hold or need what it must not: ${[...strays, ...needs].join(', ')}`);
  process.exit(1);
}
fs.chmodSync(file, 0o755);
fs.writeFileSync(path.join(folder, 'package.json'), `${JSON.stringify({
  name: 'icd-workbench-cli', version, private: true, description: 'Checks and exports the data of an ICD Workbench project from the command line.', license, repository,
  bin: { 'icd-workbench': 'icd-workbench.js' }, files: ['icd-workbench.js'], engines: { node: '>=22' },
}, null, 2)}\n`);
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(folder, 'LICENSE'));
fs.copyFileSync(path.join(root, 'docs/cli.md'), path.join(folder, 'README.md'));
console.log(`${path.relative(process.cwd(), file)}: ${Math.round(fs.statSync(file).size / 1000)} kB, version ${version}`);
