// @vitest-environment node
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sourceCommit } from '../scripts/sourceCommit.mjs';
import { EXIT } from '../src/cli/result';
import { run } from '../src/cli/run';
import { BUILTIN_TEMPLATES, PAYLOAD_TEMPLATES } from '../src/webview/lib/codeTemplates';
import { madeWith, otherwise, provenanceRows, readProvenance } from '../src/webview/lib/provenance';
import { MANIFEST } from '../src/webview/lib/releaseFiles';
import { sha256 } from '../src/webview/lib/sha256';
import { jsonRepository } from './present';
import { fixture, folderOf, held, put, released, scratch } from './cliFolder';

/* Issue #192: the manifest says what made the files, and `release verify` holds them against it. */

const folder = folderOf(released());
const json = async (...args: string[]) => { const r = await run([...args, '--json']); return { ...r, out: JSON.parse(r.stdout) }; };
const state = async (...more: string[]) => (await json('export', folder, '--baseline', '2.4', ...more)).out.files;
const skipped = async () => (await state()).filter((f: any) => f.state === 'skipped').map((f: any) => f.key).join();
/** Exports into a folder and gives the folder of the release in it. */
const exportTo = async (out: string, ...more: string[]) => { const r = await json('export', folder, '--baseline', '2.4', '--out', out, ...more); return { ...r, at: join(out, r.out.folder), manifest: join(out, r.out.folder, MANIFEST) }; };
const whole = async (out = scratch()) => exportTo(out, '--without', await skipped());
const check = async (at: string, ...more: string[]) => { const r = await json('release', 'verify', at, '--project', folder, ...more); return { ...r, keys: (r.out.findings ?? []).map((f: any) => `${f.level} ${f.key}`) }; };
const rewrite = (file: string, how: (t: string) => string) => { const t = readFileSync(file, 'utf8'); const next = how(t); expect(next).not.toBe(t); writeFileSync(file, next); };
const bytesOf = (at: string) => Object.entries(held(at)).filter(([name]) => name.endsWith(':'));
/** As every version before this one wrote it. */
const legacy = (t: string) => t.replace(/^# (Manifest version|Files made by|Source commit|Template|Option|Package),.*\r\n/gm, '');

describe('the manifest', () => {
  it('names the baseline, the program, the templates, the options and every omission', async () => {
    const x = await exportTo(scratch(), '--option', 'members=raw', '--without', 'pins');
    const text = readFileSync(x.manifest, 'utf8');
    const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
    for (const row of ['# Manifest version,2', `# Files made by,ICD Workbench ${version}`, `# Source commit,${'c'.repeat(40)}`, ...BUILTIN_TEMPLATES.map((t) => `# Template,${t.name},${sha256(t.text)}`), '# Option,members,raw', 'icd-pins-2.4.csv,left out,,Not selected']) expect(text).toContain(`${row}\r\n`);
    expect(text).toMatch(/# Package,"not complete, \d+ skipped"/);
    expect(text).toMatch(/,skipped,,.*Not ready for integration/);
    expect(readFileSync((await whole()).manifest, 'utf8')).toContain('# Package,complete\r\n');
  });

  it('is the same to the byte with the same baseline, program and options, as are all files', async () => {
    const [a, b] = [await whole(), await whole()];
    expect(bytesOf(a.at)).toEqual(bytesOf(b.at));
    expect(bytesOf(a.at).length).toBeGreaterThan(5);
  });

  it('is another one when anything changes that the files depend on', () => {
    const now = madeWith({ mode: 'values' });
    const read = (m: typeof now) => readProvenance(provenanceRows(m, 0).map((r) => r.map(String))).made!;
    expect(read(now)).toEqual(now);
    expect(otherwise(read(now), now)).toEqual([]);
    const [name] = Object.keys(now.templates);
    for (const other of [{ ...now, generator: 'ICD Workbench 9.9.9' }, { ...now, commit: 'd'.repeat(40) }, { ...now, commit: `${now.commit}+changes` }, { ...now, commit: 'not known' }, { ...now, templates: { ...now.templates, [name]: 'x' } }, { ...now, templates: {} }, { ...now, options: madeWith({ mode: 'raw' }).options }, { ...now, options: { ...now.options, later: 'yes' } }]) {
      expect(read(other)).toEqual(other);
      expect(otherwise(read(other), now), JSON.stringify(other)).not.toEqual([]);
    }
    // Two builds with changes in no commit can differ although they say the same.
    const dirty = { ...now, commit: `${now.commit}+changes` };
    expect(otherwise(dirty, dirty)).toHaveLength(1);
  });
});

describe('release verify', () => {
  it('says that another program made the files, and is then less sure of a difference', async () => {
    const x = await whole();
    expect((await check(x.at)).keys).toEqual([]);
    const pins = join(x.at, 'icd-pins-2.4.csv');
    const old = sha256(readFileSync(pins));
    writeFileSync(pins, 'other');
    rewrite(x.manifest, (t) => t.replace(old, sha256('other')));
    expect(await check(x.at)).toMatchObject({ code: EXIT.failing, keys: ['Error release-not-reproduced:icd-pins-2.4.csv'] });
    rewrite(x.manifest, (t) => t.replace(/# Source commit,c+/, `# Source commit,${'d'.repeat(40)}`));
    expect(await check(x.at)).toMatchObject({ code: EXIT.ok, keys: ['Warning release-generator:release', 'Warning release-not-reproduced:icd-pins-2.4.csv'] });
    expect((await check(x.at, '--fail-on', 'warning')).code).toBe(EXIT.failing);
  });

  it('makes the files with the options of the manifest', async () => {
    const raw = await exportTo(scratch(), '--option', 'members=raw', '--without', await skipped());
    expect((await check(raw.at)).keys).toEqual([]);
    rewrite(raw.manifest, (t) => t.replace('# Option,members,raw', '# Option,members,values'));
    expect((await check(raw.at)).keys).toContainEqual(expect.stringMatching(/^Error release-not-reproduced:headers\//));
  });

  it('finds a file that the manifest omits without a reason that holds', async () => {
    const x = await whole();
    rmSync(join(x.at, 'icd-pins-2.4.csv'));
    const text = readFileSync(x.manifest, 'utf8');
    writeFileSync(x.manifest, text.replace(/^icd-pins.*\r\n/m, ''));
    expect((await check(x.at)).keys).toEqual(['Error release-not-mentioned:icd-pins-2.4.csv']);
    writeFileSync(x.manifest, text.replace(/^icd-pins.*\r\n/m, 'icd-pins-2.4.csv,skipped,,Not ready\r\n'));
    expect((await check(x.at)).keys).toEqual(['Error release-identity:Package', 'Error release-omission:icd-pins-2.4.csv', 'Warning release-incomplete:release']);
    // Left out by choice is an omission too, and an option decides whether it is allowed.
    writeFileSync(x.manifest, text.replace(/^icd-pins.*\r\n/m, 'icd-pins-2.4.csv,left out,,Not selected\r\n'));
    expect(await check(x.at)).toMatchObject({ code: EXIT.ok, keys: [] });
    expect((await check(x.at, '--fail-on', 'error,omitted')).code).toBe(EXIT.failing);
  });

  it('takes a manifest from before all this, and refuses one from later', async () => {
    const x = await whole();
    rewrite(x.manifest, legacy);
    const r = await check(x.at);
    expect(r).toMatchObject({ code: EXIT.ok, keys: [], out: { release: { manifestVersion: 1, generator: null, commit: null, options: null } } });
    const pins = join(x.at, 'icd-pins-2.4.csv');
    const old = sha256(readFileSync(pins));
    writeFileSync(pins, 'other');
    expect((await check(x.at)).keys).toEqual(['Error release-changed:icd-pins-2.4.csv']);
    rewrite(x.manifest, (t) => t.replace(old, sha256('other')));
    expect((await check(x.at)).keys).toEqual(['Warning release-not-reproduced:icd-pins-2.4.csv']);
    for (const version of ['3', 'x']) {
      writeFileSync(x.manifest, `# Manifest version,${version}\r\nfile,result,sha256,reason\r\n`);
      expect(await check(x.at)).toMatchObject({ code: EXIT.invalid, out: { error: expect.stringContaining('knows up to 2') } });
    }
  });
});

it('names the templates of the shared payloads, so that another one is noticed', () => {
  const now = madeWith({ mode: 'values' });
  expect(now.templates).toMatchObject({ 'payloads_c.h.j2': sha256(PAYLOAD_TEMPLATES.c), 'payloads_cpp.hpp.j2': sha256(PAYLOAD_TEMPLATES.cpp) });
  for (const name of ['payloads_c.h.j2', 'payloads_cpp.hpp.j2']) expect(otherwise({ ...now, templates: { ...now.templates, [name]: 'x' } }, now)).toEqual([`The template ${name} is another one.`]);
});

it('a release that the version for format 2 made still holds, before and after the project is converted', async () => {
  // Made with the program at 474666c, before there were shared definitions: data folder and package as it wrote them.
  const at = fixture('format2-release');
  const [project, pack] = [join(at, 'project'), join(at, 'icd-release-2.4-r118')];
  const verified = async () => { const x = await json('release', 'verify', pack, '--project', project); return { code: x.code, keys: x.out.findings.map((f: any) => `${f.level} ${f.key}`), included: x.out.summary.files }; };
  // All is the same to the byte, but for the version that a file says made it. Only the templates of the shared payloads are new.
  const holds = { code: EXIT.ok, keys: ['Warning release-generator:release'], included: 7 };
  expect(await verified()).toEqual(holds);
  const r = jsonRepository(project);
  const got = (await r.load())!;
  await r.save({ ...got.project, nextRelease: '3.0' }, got.revision);
  expect(JSON.parse(readFileSync(join(project, 'project.json'), 'utf8')).formatVersion).toBe(5);
  expect(await verified()).toEqual(holds);
  rewrite(join(pack, 'icd-pins-2.4.csv'), (t) => `${t} `);
  expect((await verified()).keys).toContain('Error release-changed:icd-pins-2.4.csv');
});

describe('an export that was interrupted', () => {
  it('has no manifest, is no release, and is finished by another try', async () => {
    const [out, done] = [scratch(), await whole()];
    const at = join(out, done.out.folder);
    // A folder where a file has to go stops that file.
    mkdirSync(join(at, 'icd-pins-2.4.csv'), { recursive: true });
    const first = await exportTo(out, '--without', await skipped());
    expect(first.code).toBe(EXIT.fault);
    expect(existsSync(first.manifest)).toBe(false);
    expect(await check(at)).toMatchObject({ code: EXIT.invalid, out: { error: expect.stringContaining('not a complete release') } });
    rmSync(join(at, 'icd-pins-2.4.csv'), { recursive: true });
    expect((await exportTo(out, '--without', await skipped())).code).toBe(EXIT.ok);
    expect(bytesOf(at)).toEqual(bytesOf(done.at));
  });

  it('leaves an older release in the folder as it was, or is found', async () => {
    const x = await whole();
    const before = bytesOf(x.at);
    // Another choice makes other headers and another manifest. Nothing is replaced unasked.
    expect((await exportTo(join(x.at, '..'), '--option', 'members=raw', '--without', await skipped())).code).toBe(EXIT.fault);
    expect(bytesOf(x.at)).toEqual(before);
    expect((await check(x.at)).keys).toEqual([]);
    // Replaced up to the manifest, which is written last and stays the old one.
    const [aside, manifest] = [join(scratch(), 'm'), x.manifest];
    renameSync(manifest, aside);
    await exportTo(join(x.at, '..'), '--option', 'members=raw', '--replace', '--without', await skipped());
    rmSync(manifest);
    renameSync(aside, manifest);
    expect((await check(x.at)).keys).toContainEqual(expect.stringMatching(/^Error release-changed:headers\//));
  });

  it('does not hide a file that is left over from before', async () => {
    const x = await whole();
    await exportTo(join(x.at, '..'), '--replace', '--without', `pins,${await skipped()}`);
    expect((await check(x.at)).keys).toEqual(['Error release-omitted-present:icd-pins-2.4.csv']);
    put(x.at, { 'headers/old.h': 'x' });
    expect((await check(x.at)).keys).toContain('Error release-unlisted:headers/old.h');
  });
});

it('a newer version does not write into a release of an older one, and keeps it as it is', async () => {
  const x = await whole();
  rewrite(x.manifest, (t) => t.replace(/ICD Workbench \S+\r\n# Source/, 'ICD Workbench 0.0.1\r\n# Source'));
  const before = bytesOf(x.at);
  const again = await exportTo(join(x.at, '..'), '--without', await skipped());
  expect(again).toMatchObject({ code: EXIT.fault });
  expect(again.out.files.filter((f: any) => f.state === 'failed').map((f: any) => f.path)).toEqual([MANIFEST]);
  expect(bytesOf(x.at)).toEqual(before);
});

describe('the commit of a build', () => {
  it('is that of the source, says when files differ from it, and is not that of a repository around it', () => {
    const at = scratch();
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: at, encoding: 'utf8' }).trim();
    expect(sourceCommit(at)).toBe('');
    git('init', '-q');
    put(at, { 'a.txt': 'a', 'sub/b.txt': 'b' });
    git('add', '.');
    git('commit', '-qm', 'x');
    const head = git('rev-parse', 'HEAD');
    expect(sourceCommit(at)).toBe(head);
    expect(sourceCommit(join(at, 'sub'))).toBe('');
    writeFileSync(join(at, 'a.txt'), 'b');
    expect(sourceCommit(at)).toBe(`${head}+changes`);
  });
  it('is built into the tool', () => {
    const at = scratch();
    execFileSync(process.execPath, [resolve('scripts/buildCli.mjs'), at]);
    const commit = sourceCommit();
    expect(commit).toMatch(/^[0-9a-f]{40}/);
    expect(readdirSync(at)).toContain('icd-workbench.js');
    expect(readFileSync(join(at, 'icd-workbench.js'), 'utf8')).toContain(`"${commit}"`);
  });
});
