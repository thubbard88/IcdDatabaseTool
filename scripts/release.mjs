// What .github/workflows/release.yml checks and writes. Both stop on the first thing that does not agree. Run them in the repository.
//   node scripts/release.mjs check [tag]
//     Version, lock file, changelog and publisher, and with a tag also that it names this version and this commit.
//   node scripts/release.mjs assemble <vsix> <sha256> <oldest editor tested> <current editor tested> <new folder>
//     Holds the package that was tested against this commit, and writes the files of the release and its notes to the folder.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const fail = (problems) => {
  for (const p of [problems].flat()) console.error(p);
  process.exit(1);
};
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const manifest = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const { version } = manifest;
const beta = version.startsWith('0.');
const commit = git('rev-parse', 'HEAD');

/** What the changelog says about this version. */
const changed = () => {
  const lines = fs.readFileSync('CHANGELOG.md', 'utf8').split(/\r?\n/);
  const start = lines.indexOf(`## ${version}`);
  if (start < 0) return '';
  const length = lines.slice(start + 1).findIndex((l) => l.startsWith('## '));
  return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).join('\n').trim();
};

function check(tag) {
  const problems = [];
  const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
  if (!/^\d+\.\d+\.\d+$/.test(version)) problems.push(`The version in package.json is ${version}. The marketplaces take three numbers only, such as 0.1.0.`);
  if (lock.version !== version || lock.packages[''].version !== version) problems.push(`package-lock.json is for version ${lock.version}, and package.json for ${version}. Run "npm install".`);
  if (!changed()) problems.push(`CHANGELOG.md says nothing under "## ${version}".`);
  if (tag) {
    if (tag !== `v${version}`) problems.push(`The tag is ${tag}, but package.json has version ${version}, which needs the tag v${version}.`);
    let tagged;
    try { tagged = git('rev-parse', '--verify', `refs/tags/${tag}^{commit}`); } catch { /* No such tag. */ }
    if (tagged !== commit) problems.push(tagged ? `The tag ${tag} is on commit ${tagged}, but this is ${commit}.` : `There is no tag ${tag} here.`);
  }
  if (manifest.publisher === 'local') {
    const what = 'The publisher in package.json is still the placeholder "local". It is part of the ID of the extension, so it has to be right before the first release. See docs/releasing.md.';
    if (tag) problems.push(what);
    else console.log(`Not ready for a tag: ${what}`);
  }
  if (problems.length) fail(problems);
  console.log(`Version ${version}, commit ${commit}: ${tag ? `agrees with the tag ${tag}` : 'no tag to compare with'}.`);
}

function assemble(vsix, expected, oldest, current, out) {
  if (!out) fail('Usage: node scripts/release.mjs assemble <vsix> <sha256> <oldest editor tested> <current editor tested> <new folder>');
  const problems = [];
  const name = `${manifest.name}-${version}.vsix`;
  const sha256 = createHash('sha256').update(fs.readFileSync(vsix)).digest('hex');
  if (sha256 !== expected) fail(`${path.basename(vsix)} is not the package that was tested. Its SHA-256 is ${sha256}, and that of the tested one ${expected || 'is not known'}.`);
  if (path.basename(vsix) !== name) problems.push(`The package is called ${path.basename(vsix)}, but this commit makes ${name}.`);
  if (git('status', '--porcelain', '--untracked-files=no')) problems.push('Files here differ from the commit.');

  const inside = (file) => execFileSync('unzip', ['-p', vsix, file], { encoding: 'utf8', maxBuffer: 1e8 });
  if (!isDeepStrictEqual(JSON.parse(inside('extension/package.json')), manifest)) problems.push('The package.json in the package is not the one of this commit.');
  for (const [file, source] of [['extension/LICENSE.txt', 'LICENSE'], ['extension/THIRD-PARTY-NOTICES.md', 'THIRD-PARTY-NOTICES.md']]) {
    if (inside(file) !== fs.readFileSync(source, 'utf8')) problems.push(`${source} in the package is not the one of this commit.`);
  }
  // What an editor and the marketplaces go by.
  const about = inside('extension.vsixmanifest');
  const identity = /<Identity [^>]*>/.exec(about)?.[0] ?? '';
  for (const [key, value] of [['Id', manifest.name], ['Version', version], ['Publisher', manifest.publisher]]) {
    if (!identity.includes(` ${key}="${value}"`)) problems.push(`The package does not give its ${key} as ${value}: ${identity}`);
  }
  if (/Id="Microsoft\.VisualStudio\.Code\.PreRelease" Value="true"/.test(about) !== beta) {
    problems.push(beta ? `${version} is a pre-release, but the package is not marked as one. "vsce package" needs --pre-release.` : `The package is marked as a pre-release, which ${version} is not. Take --pre-release out of "package" in package.json.`);
  }
  const minimum = manifest.engines.vscode.replace(/^\D+/, '');
  if (oldest !== minimum) problems.push(`The oldest editor allowed is VS Code ${minimum}, but the oldest tested was ${oldest || 'none'}.`);
  if (!/^\d+\.\d+\.\d+$/.test(current ?? '')) problems.push('There is no test with the current VS Code.');
  if (!changed()) problems.push(`CHANGELOG.md says nothing under "## ${version}".`);
  if (problems.length) fail(problems);

  const home = manifest.repository.url.replace(/^git\+|\.git$/g, '');
  const doc = `${home}/blob/${commit}/docs/install.md`;
  const notes = `${beta ? 'This is a beta, for evaluation. It is not certified or qualified for any use: check by other means every result that a decision rests on.\n\n' : ''}## Install

Download \`${name}\` below, run **Extensions: Install from VSIX...** in VS Code and pick the file. Nothing else has to be installed.

[Installation, upgrade and going back](${doc}) also has the data formats, and what has not been tested.

- **Editor:** VS Code ${minimum} or later. This file passed the smoke test on Linux with VS Code ${[...new Set([oldest, current])].join(' and ')}.
- **Licence:** MIT, in \`LICENSE\`. The code and fonts of others in the package are under the licences in \`THIRD-PARTY-NOTICES.md\`.

## Changes

${changed()}

## Where this file comes from

- Commit: ${commit}
- SHA-256: \`${sha256}\`

[Check the download](${doc}#check-the-download) tells how to compare the checksum and how to verify with GitHub that the file was built from this commit.
`;
  fs.mkdirSync(path.join(out, 'files'), { recursive: true });
  const put = (file, text) => fs.writeFileSync(path.join(out, file), text);
  fs.copyFileSync(vsix, path.join(out, 'files', name));
  put(`files/${name}.sha256`, `${sha256}  ${name}\n`);
  for (const file of ['LICENSE', 'THIRD-PARTY-NOTICES.md']) fs.copyFileSync(file, path.join(out, 'files', file));
  put('notes.md', notes);
  console.log(`${name}: SHA-256 ${sha256}, from commit ${commit}.`);
}

const [what, ...args] = process.argv.slice(2);
if (what === 'check') check(args[0]);
else if (what === 'assemble') assemble(...args);
else fail('Say what to do: check or assemble.');
