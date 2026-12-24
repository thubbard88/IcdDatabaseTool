// @vitest-environment node
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXIT } from '../src/cli/result';
import { run } from '../src/cli/run';
import { optionsOf, readOptions, type ReleaseOptions } from '../src/webview/lib/provenance';
import { MANIFEST, releaseFiles, writeRelease } from '../src/webview/lib/releaseFiles';
import { sha256 } from '../src/webview/lib/sha256';
import { folderOf, scratch } from './cliFolder';
import { complete, released } from './simulinkFixture';

/* Issue #192: files that a release has only when asked for are in the manifest and are verified as the others are. */

const { project, baseline } = released(complete());
const folder = folderOf(project);
const json = async (...args: string[]) => { const r = await run([...args, '--json']); return { ...r, out: JSON.parse(r.stdout) }; };
const check = async (at: string) => { const r = await json('release', 'verify', at, '--project', folder); return { code: r.code, keys: (r.out.findings ?? []).map((f: any) => `${f.level} ${f.key}`) }; };
const ALL: ReleaseOptions = { mode: 'raw', codecs: { outOfRange: 'clip', label: 'number' }, simulink: true, simulation: true };
const flags = (o: ReleaseOptions) => Object.entries(optionsOf(o)).flatMap(([name, value]) => ['--option', `${name}=${value}`]);
/** Files that are not ready are left out, so that nothing else is found. */
const exported = async (o: ReleaseOptions) => {
  const off = releaseFiles(baseline, o.mode, o).filter((f) => f.skip).map((f) => f.key);
  const out = scratch();
  const r = await json('export', folder, '--baseline', '2.4', ...flags(o), ...(off.length ? ['--without', off.join()] : []), '--out', out);
  expect(r.code).toBe(EXIT.ok);
  return { off, at: join(out, r.out.folder), paths: r.out.files.filter((f: any) => f.sha256).map((f: any) => f.path) as string[] };
};

describe('wire codecs, Simulink files and files for simulation', () => {
  it('are made by the tool as by Prepare a release, with the same manifest, and verify without a finding', async () => {
    const x = await exported(ALL);
    for (const kind of [/^codecs\/.*\.c$/, /^codecs\/.*\.h$/, /^codecs\/.*_vectors\.json$/, /^simulink\/.*\.m$/, /^simulation\/icd-simulation\.json$/, /^simulation\/icd-simulation-lru-.*\.json$/]) expect(x.paths.some((p) => kind.test(p)), String(kind)).toBe(true);
    const wanted = new Map<string, Uint8Array>();
    await writeRelease(baseline, releaseFiles(baseline, ALL.mode, ALL), x.off, {}, async (path, content) => { wanted.set(path, content); return { outcome: 'saved' }; }, () => {}, ALL);
    expect([...wanted.keys()].sort()).toEqual([...x.paths].sort());
    for (const [path, content] of wanted) expect(Buffer.compare(readFileSync(join(x.at, path)), content), path).toBe(0);
    expect(await check(x.at)).toEqual({ code: EXIT.ok, keys: [] });
  });

  it('that were changed are found, also when the manifest was changed with them', async () => {
    const x = await exported(ALL);
    for (const path of ['codecs', 'simulink', 'simulation'].map((d) => `${d}/${readdirSync(join(x.at, d))[0]}`)) {
      const [file, manifest] = [join(x.at, path), join(x.at, MANIFEST)];
      const [content, list] = [readFileSync(file), readFileSync(manifest, 'utf8')];
      writeFileSync(file, 'other');
      expect((await check(x.at)).keys).toEqual([`Error release-changed:${path}`]);
      writeFileSync(manifest, list.replace(sha256(content), sha256('other')));
      expect((await check(x.at)).keys).toEqual([`Error release-not-reproduced:${path}`]);
      writeFileSync(file, content);
      writeFileSync(manifest, list);
    }
  });

  it('go by the options that the manifest names', async () => {
    const x = await exported(ALL);
    const manifest = join(x.at, MANIFEST);
    const text = readFileSync(manifest, 'utf8');
    for (const [from, to, found] of [['members,raw', 'members,values', /not-reproduced:headers/], ['range,clip', 'range,refuse', /not-reproduced:codecs/], ['simulink,yes', 'simulink,no', /not-reproduced:simulink/], ['codecs,yes', 'codecs,no', /not-reproduced:codecs/], ['simulation,yes', 'simulation,no', /not-reproduced:simulation/]] as const) {
      expect(text).toContain(from);
      writeFileSync(manifest, text.replace(from, to));
      expect((await check(x.at)).keys.join(), to).toMatch(found);
    }
    const plain = await exported({ mode: 'values' });
    expect(plain.paths.some((p) => /^(codecs|simulink|simulation)\//.test(p))).toBe(false);
    expect((await check(plain.at)).keys).toEqual([]);
    // Said to have been asked for, so they are missed.
    const list = join(plain.at, MANIFEST);
    writeFileSync(list, readFileSync(list, 'utf8').replace('simulink,no', 'simulink,yes'));
    expect((await check(plain.at)).keys.join()).toMatch(/Error release-not-mentioned:simulink\//);
  });
});

describe('the options', () => {
  it('are read back as they were written', () => {
    for (const mode of ['values', 'raw'] as const) for (const simulink of [true, false]) for (const simulation of [true, false]) for (const codecs of [undefined, ...(['refuse', 'clip'] as const).flatMap((outOfRange) => (['sent', 'number'] as const).map((label) => ({ outOfRange, label })))]) {
      const o = { mode, simulink, simulation, ...(codecs ? { codecs } : {}) };
      expect(readOptions(optionsOf(o))).toEqual({ options: o, wrong: [] });
    }
  });
  it('that are not known or have no effect are refused by export', async () => {
    for (const option of ['colour=red', 'members=both', 'simulink', 'codec-label=number', 'toString=x']) expect(await json('export', folder, '--baseline', '2.4', '--option', option), option).toMatchObject({ code: EXIT.usage, out: { error: expect.stringMatching(/option/) } });
    expect((await json('export', folder, '--option', 'simulink=yes')).code).toBe(EXIT.usage);
  });
});
