// Writes THIRD-PARTY-NOTICES.md from the licence files of the packages that the build really put in: npm run notices
// With --check, as "npm run package" runs it, fails when the file does not say what it should.
// Build first. The webview build lists its packages in dist/webview-packages.json; for the extension host they are in the source map.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const target = path.join(root, 'THIRD-PARTY-NOTICES.md');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
/** "react-dom" from ".../node_modules/react-dom/cjs/x.js". The last one counts: packages can hold packages. */
const packageOf = (file) => /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(file.replaceAll('\\', '/'))?.[1];

/**
 * Packages that ship without a licence file and give the text in their README only. Each is quoted here as it was read
 * there, from the copyright line on, and has to be in the README still: when it is not, someone has to look again.
 */
const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
const IN_README = {
  'pg-types': `Copyright (c) 2014 Brian M. Carlson\n\n${MIT}`,
  pgpass: `Copyright (c) 2013-2016 Hannes Hörl\n\n${MIT}`,
};
const oneLine = (text) => text.replace(/\s+/g, ' ').trim();
/** The quoted text, when the package's README still holds it word for word. Line breaks do not count. */
function quoted(name, folder) {
  const readme = fs.readdirSync(folder).find((f) => /^readme/i.test(f));
  if (!Object.hasOwn(IN_README, name) || !readme) return undefined;
  if (oneLine(fs.readFileSync(path.join(folder, readme), 'utf8')).includes(oneLine(IN_README[name]))) return IN_README[name];
  console.error(`The README of ${name} no longer holds the licence quoted in scripts/notices.mjs. Read what it says now.`);
  process.exit(1);
}

let found;
try {
  found = [...JSON.parse(read('dist/webview-packages.json')), ...JSON.parse(read('dist/extension.js.map')).sources.map(packageOf)];
} catch (e) {
  console.error(`${e.message}\nRun "npm run build" first.`);
  process.exit(1);
}
const packages = [...new Set(found.filter(Boolean))].sort();
if (!packages.length) { console.error('The build lists no packages at all, which cannot be right.'); process.exit(1); }

const sections = packages.map((name) => {
  const folder = path.join(root, 'node_modules', name);
  const { license, homepage, repository } = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
  const files = fs.readdirSync(folder).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f)).sort();
  const readme = files.length ? undefined : quoted(name, folder);
  if (!files.length && !readme) { console.error(`${name} has no licence file. Find out what it asks for before it ships.`); process.exit(1); }
  const at = homepage ?? (typeof repository === 'string' ? repository : repository?.url);
  const text = readme ?? files.map((f) => fs.readFileSync(path.join(folder, f), 'utf8').replaceAll('\r\n', '\n').trimEnd()).join('\n\n');
  return `## ${name}\n\nLicence: ${license ?? 'see below'}${at ? `  \nFrom: ${at.replace(/^git\+/, '')}` : ''}\n\n\`\`\`text\n${text}\n\`\`\`\n`;
});
const text = `# Third-party notices

ICD Workbench itself is under the MIT licence, in LICENSE. The package also holds the code and fonts below, each under its own licence.

Written by \`npm run notices\`. Do not edit it by hand.

${sections.join('\n')}`;

if (!process.argv.includes('--check')) {
  fs.writeFileSync(target, text);
  console.log(`Wrote notices for ${packages.join(', ')}.`);
} else if (!fs.existsSync(target) || read('THIRD-PARTY-NOTICES.md').replaceAll('\r\n', '\n') !== text) {
  console.error(`THIRD-PARTY-NOTICES.md does not match what is in the build (${packages.join(', ')}). Run "npm run notices" and commit the result.`);
  process.exit(1);
} else console.log(`Notices are there for ${packages.join(', ')}.`);
