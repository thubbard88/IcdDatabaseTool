// Fails when the .vsix holds a file that is not meant to ship, or lacks one it needs: npm run check:package -- [vsix]
// It reads the package itself, so it also catches a mistake in .vscodeignore.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const vsix = process.argv[2] ?? path.join(root, `${manifest.name}-${manifest.version}.vsix`);

const NEEDED = [
  '[Content_Types].xml', 'extension.vsixmanifest',
  'extension/package.json', 'extension/readme.md', 'extension/LICENSE.txt', 'extension/THIRD-PARTY-NOTICES.md', 'extension/dist/extension.js',
  'extension/dist/webview/assets/index.js', 'extension/dist/webview/assets/index.css',
  ...manifest.contributes.viewsContainers.activitybar.map((c) => 'extension/' + c.icon),
];
const ALLOWED = [/^extension\/changelog\.md$/, /^extension\/media\/[^/]+\.svg$/, /^extension\/dist\/webview\/index\.html$/, /^extension\/dist\/webview\/assets\/[^/]+\.(js|css|woff2)$/];

const files = execFileSync('unzip', ['-Z1', vsix], { encoding: 'utf8' }).split('\n').filter((f) => f && !f.endsWith('/'));
const missing = NEEDED.filter((f) => !files.includes(f));
const stray = files.filter((f) => !NEEDED.includes(f) && !ALLOWED.some((a) => a.test(f)));
for (const f of missing) console.error(`Missing from the package: ${f}`);
for (const f of stray) console.error(`Not meant to be in the package: ${f}`);
if (stray.length) console.error('If a file is meant to ship, add it to .vscodeignore and to the list in scripts/checkPackage.mjs.');
// The package holds no node_modules, so a driver that was not bundled would be missed only when it is first used.
const code = execFileSync('unzip', ['-p', vsix, 'extension/dist/extension.js'], { encoding: 'utf8', maxBuffer: 1e8 });
const unbundled = [...new Set([...code.matchAll(/\brequire\("([^"]+)"\)/g)].map((m) => m[1]))].filter((n) => n !== 'vscode' && !isBuiltin(n));
for (const n of unbundled) console.error(`Used by the extension but not in the package: ${n}`);
if (missing.length || stray.length || unbundled.length) process.exit(1);
console.log(`${path.basename(vsix)}: ${files.length} files, ${Math.round(fs.statSync(vsix).size / 1000)} kB, nothing unexpected.`);
