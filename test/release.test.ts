// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import manifest from '../package.json';
import { FORMAT } from '../src/storage/jsonFiles';
import { LAYOUT } from '../src/storage/layout';

/** scripts/release.mjs, run as the release workflow runs it, in a small repository of its own. */

const script = join(__dirname, '../scripts/release.mjs');
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'icd-release-'));
  write('package.json', JSON.stringify(pkg));
  write('package-lock.json', JSON.stringify({ version: '0.1.0', packages: { '': { version: '0.1.0' } } }));
  write('CHANGELOG.md', '# Changes\n\n## 0.1.0\n\n- The first beta.\n\n## 0.0.9\n\n- Older.\n');
  write('LICENSE', 'the licence\n');
  write('THIRD-PARTY-NOTICES.md', 'the notices\n');
  git('init', '-q');
  commit();
  git('tag', 'v0.1.0');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const pkg = { name: 'icd-workbench', version: '0.1.0', publisher: 'someone', engines: { vscode: '^1.85.0' }, repository: { url: 'https://github.com/a/b.git' } };
const write = (name: string, text: string) => writeFileSync(join(dir, name), text);
const read = (name: string) => readFileSync(join(dir, name), 'utf8');
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).trim();
const commit = () => { git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', 'x'); };
const run = (...args: string[]) => { const r = spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' }); return { status: r.status, says: r.stdout + r.stderr }; };

describe('before a release', () => {
  it('a tag that agrees with everything passes, also one with a message', () => {
    expect(run('check', 'v0.1.0')).toMatchObject({ status: 0, says: expect.stringContaining('agrees with the tag v0.1.0') });
    git('tag', '-f', '-a', '-m', 'first', 'v0.1.0');
    expect(run('check', 'v0.1.0').status).toBe(0);
  });

  const refused = (says: string, tag = 'v0.1.0') => expect(run('check', tag)).toMatchObject({ status: 1, says: expect.stringContaining(says) });

  it('a tag for another version, on another commit, or not there stops it', () => {
    git('tag', 'v0.2.0');
    refused('The tag is v0.2.0, but package.json has version 0.1.0', 'v0.2.0');
    git('tag', '0.1.0');
    refused('needs the tag v0.1.0', '0.1.0');
    commit();
    refused('is on commit');
    git('tag', '-d', 'v0.1.0');
    refused('There is no tag v0.1.0');
  });

  it('a changelog without the version, or with nothing under it, stops it', () => {
    write('CHANGELOG.md', '# Changes\n\n## 0.1.0-old\n\n- Something.\n');
    refused('CHANGELOG.md says nothing under "## 0.1.0"');
    write('CHANGELOG.md', '# Changes\n\n## 0.1.0\n\n## 0.0.9\n\n- Older.\n');
    refused('CHANGELOG.md says nothing');
  });

  it('a lock file for another version, and a version no marketplace takes, stop it', () => {
    write('package-lock.json', JSON.stringify({ version: '0.0.9', packages: { '': { version: '0.0.9' } } }));
    refused('package-lock.json is for version 0.0.9');
    write('package.json', JSON.stringify({ ...pkg, version: '0.1.0-beta.1' }));
    refused('three numbers only');
  });

  it('the placeholder publisher stops a tag, and only warns in a rehearsal', () => {
    write('package.json', JSON.stringify({ ...pkg, publisher: 'local' }));
    refused('placeholder "local"');
    expect(run('check', '')).toMatchObject({ status: 0, says: expect.stringContaining('Not ready for a tag') });
  });
});

// Only Linux makes a release. Windows has neither zip nor unzip.
describe.skipIf(process.platform === 'win32')('the files of a release', () => {
  const VSIX = 'tested/icd-workbench-0.1.0.vsix';
  /** A package as vsce lays it out, with something in it changed. */
  const pack = (change: Record<string, string> = {}, preRelease = true) => {
    const files: Record<string, string> = {
      'extension.vsixmanifest': `<Identity Language="en-US" Id="icd-workbench" Version="0.1.0" Publisher="someone" />${preRelease ? '<Property Id="Microsoft.VisualStudio.Code.PreRelease" Value="true" />' : ''}`,
      'extension/package.json': read('package.json'),
      'extension/LICENSE.txt': read('LICENSE'),
      'extension/THIRD-PARTY-NOTICES.md': read('THIRD-PARTY-NOTICES.md'),
      ...change,
    };
    const from = join(dir, 'tested/in');
    rmSync(join(dir, 'tested'), { recursive: true, force: true });
    mkdirSync(join(from, 'extension'), { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(from, name), text);
    execFileSync('zip', ['-q', '-r', '../icd-workbench-0.1.0.vsix', '.'], { cwd: from });
    return createHash('sha256').update(readFileSync(join(dir, VSIX))).digest('hex');
  };
  const assemble = (sha256: string, oldest = '1.85.0', current = '1.151.1') => run('assemble', VSIX, sha256, oldest, current, 'out');
  const refused = (r: ReturnType<typeof run>, says: string) => {
    expect(r).toMatchObject({ status: 1, says: expect.stringContaining(says) });
    expect(existsSync(join(dir, 'out'))).toBe(false);
  };

  it('are the tested package, its checksum, the licences, and notes with all that belongs to it', () => {
    const sha256 = pack();
    expect(assemble(sha256)).toMatchObject({ status: 0 });
    expect(readdirSync(join(dir, 'out/files')).sort()).toEqual(['LICENSE', 'THIRD-PARTY-NOTICES.md', 'icd-workbench-0.1.0.vsix', 'icd-workbench-0.1.0.vsix.sha256']);
    expect(readFileSync(join(dir, 'out/files/icd-workbench-0.1.0.vsix')).equals(readFileSync(join(dir, VSIX)))).toBe(true);
    expect(read('out/files/icd-workbench-0.1.0.vsix.sha256')).toBe(`${sha256}  icd-workbench-0.1.0.vsix\n`);
    const notes = read('out/notes.md');
    for (const part of ['- The first beta.', sha256, git('rev-parse', 'HEAD'), 'VS Code 1.85.0 or later', '1.85.0 and 1.151.1', 'THIRD-PARTY-NOTICES.md', 'This is a beta', `https://github.com/a/b/blob/${git('rev-parse', 'HEAD')}/docs/install.md`]) expect(notes).toContain(part);
    expect(notes).not.toContain('Older.');
  });

  it('are not written for a package that changed after the test, or without a test', () => {
    const sha256 = pack();
    pack({ 'extension/extra.js': 'x' });
    refused(assemble(sha256), 'is not the package that was tested');
    refused(assemble(''), 'is not known');
  });

  it('are not written for a package of another commit', () => {
    refused(assemble(pack({ 'extension/package.json': JSON.stringify({ ...pkg, version: '0.0.9' }) })), 'The package.json in the package is not the one');
    refused(assemble(pack({ 'extension/THIRD-PARTY-NOTICES.md': 'others' })), 'THIRD-PARTY-NOTICES.md in the package');
    refused(assemble(pack({ 'extension.vsixmanifest': '<Identity Id="icd-workbench" Version="0.1.1" Publisher="local" />' })), 'does not give its Version as 0.1.0');
    const sha256 = pack();
    write('LICENSE', 'edited\n');
    refused(assemble(sha256), 'Files here differ from the commit');
  });

  it('are not written when the pre-release mark or the tested editors are wrong', () => {
    refused(assemble(pack({}, false)), 'needs --pre-release');
    refused(assemble(pack(), '1.86.0'), 'the oldest tested was 1.86.0');
    refused(assemble(pack(), '1.85.0', ''), 'no test with the current VS Code');
    write('package.json', JSON.stringify({ ...pkg, version: '1.0.0' }));
    refused(assemble(pack()), 'Take --pre-release out');
  });
});

it('docs/install.md tells which data formats this version writes and opens', () => {
  const newest = /^\| \S+ and later \| (\d+), or (\d+) [^|]*, or (\d+) [^|]*\| 1 to (\d+) \|/m.exec(readFileSync(join(__dirname, '../docs/install.md'), 'utf8'));
  expect(newest?.slice(1)).toEqual([String(LAYOUT.before!.before!.format), String(LAYOUT.before!.format), String(FORMAT), String(FORMAT)]);
});

it('every action in the workflows is pinned to a commit, and only the release job may write', () => {
  const folder = join(__dirname, '../.github/workflows');
  const texts = Object.fromEntries(readdirSync(folder).map((f) => [f, readFileSync(join(folder, f), 'utf8')]));
  for (const [name, text] of Object.entries(texts)) {
    for (const [, used] of text.matchAll(/uses: (\S+)/g)) if (!used.startsWith('./')) expect(used, name).toMatch(/@[0-9a-f]{40}$/);
  }
  expect(texts['ci.yml']).not.toMatch(/: write|secrets\./);
  const jobs = texts['release.yml'].split(/^ {2}(?=[\w-]+:$)/m);
  expect(jobs.filter((j) => /(contents|attestations): write/.test(j)).map((j) => j.split(':')[0])).toEqual(['publish']);
  expect(jobs.find((j) => j.startsWith('publish:'))).toContain("if: github.event_name == 'push' && github.ref_type == 'tag'");
  expect(manifest.scripts.package).not.toContain('npx --yes');
});
