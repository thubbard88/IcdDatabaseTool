// Bundles icd-checker into one file and puts what goes with it beside it: npm run build:checker [-- folder]
// The same sources give the same file, whoever builds it and wherever, as the release policy of a project names it by its sha256.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const folder = path.resolve(process.argv[2] ?? path.join(root, 'dist/checker'));
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const file = path.join(folder, 'icd-checker.js');

const { metafile } = await build({
  absWorkingDir: root, entryPoints: ['src/checker/main.ts'], outfile: file, bundle: true, platform: 'node', target: 'node22', format: 'cjs', banner: { js: '#!/usr/bin/env node' }, metafile: true, logLevel: 'warning',
  // The names of the sources are in the file. With links followed, they would say where the packages are on this computer. No commit is
  // named either: it is another one after a change that is not in the checker. The licences are in a file beside it.
  preserveSymlinks: true, legalComments: 'none',
});
const notices = fs.readFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8').replaceAll('\r\n', '\n');
const DRIVER = /^node_modules\/(pg|pg-[a-z0-9-]+|pgpass|postgres-[a-z0-9-]+|split2|xtend)\//;
const driver = (f) => { const name = DRIVER.exec(f)?.[1]; return !!name && notices.includes(`\n## ${name}\n`); };
// It writes nothing but its report, so what saves a project or changes the protection is not even in it.
const SAVES = /^src\/storage\/(postgres(Repository|Protection|MoveOver|Held|Shapes|Tables)|json|manyFiles|settledFolder|protection\/)/;
const own = (f) => f === 'package.json' || (/^src\/(checker|core|storage)\//.test(f) && !SAVES.test(f));
const strays = Object.keys(metafile.inputs).filter((f) => !own(f) && !driver(f));
const needs = Object.values(metafile.outputs).flatMap((o) => o.imports).map((i) => i.path).filter((p) => !p.startsWith('node:') && !isBuiltin(p));
if (strays.length || needs.length) {
  fs.rmSync(file);
  console.error(`The checker would hold or need what it must not: ${[...strays, ...needs].join(', ')}`);
  process.exit(1);
}
fs.chmodSync(file, 0o755);
for (const name of ['start.sh', 'start.ps1']) fs.copyFileSync(path.join(root, 'src/checker/start', name), path.join(folder, name));
fs.chmodSync(path.join(folder, 'start.sh'), 0o755);
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(folder, 'LICENSE'));
fs.copyFileSync(path.join(root, 'docs/checker.md'), path.join(folder, 'README.md'));
const held = new Set(Object.keys(metafile.inputs).map((f) => DRIVER.exec(f)?.[1]));
const theirs = notices.split('\n## ').slice(1).filter((s) => held.has(s.slice(0, s.indexOf('\n')))).map((s) => `## ${s.trimEnd()}\n`);
fs.writeFileSync(path.join(folder, 'THIRD-PARTY-NOTICES.md'), `# Third-party notices\n\nicd-checker.js also holds the driver for PostgreSQL, under these licences.\n\n${theirs.join('\n')}`);
const bytes = fs.readFileSync(file);
console.log(`${path.relative(process.cwd(), file)}: ${Math.round(bytes.length / 1000)} kB\nversion ${version}\nsha256  ${createHash('sha256').update(bytes).digest('hex')}`);
