// @vitest-environment node
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXIT } from '../src/cli/result';
import { run } from '../src/cli/run';
import { designOf } from '../src/storage/migrate';
import { stored } from '../src/storage/names';
import { optionsOf, readOptions, type ReleaseOptions } from '../src/webview/lib/provenance';
import { MANIFEST, releaseFiles, writeRelease } from '../src/webview/lib/releaseFiles';
import { sha256 } from '../src/webview/lib/sha256';
import { folderOf, scratch } from './cliFolder';
import { onThreeBuses } from './codec/sources';
import { complete, released } from './simulinkFixture';

/* Issue #192: files that a release has only when asked for are in the manifest and are verified as the others are. */

/** With the byte order of its CAN frames recorded, so that they have codecs too. */
function settled() {
  const p = structuredClone(complete());
  for (const f of p.realizations.filter((r) => r.bus === 'CAN-A').flatMap((r) => r.frames)) Object.assign(f.layout!, { byteOrder: 'little', bitNumbering: 'lsb0' });
  return { ...p, committed: designOf(stored(p)) };
}
const { project, baseline } = released(settled());
const folder = folderOf(project);
const json = async (...args: string[]) => { const r = await run([...args, '--json']); return { ...r, out: JSON.parse(r.stdout) }; };
const check = async (at: string, project = folder) => { const r = await json('release', 'verify', at, '--project', project); return { code: r.code, keys: (r.out.findings ?? []).map((f: any) => `${f.level} ${f.key}`) }; };
const ALL: ReleaseOptions = { mode: 'raw', codecs: { outOfRange: 'clip', label: 'number', python: true, wireshark: true }, simulink: true, simulation: true };
const flags = (o: ReleaseOptions) => Object.entries(optionsOf(o)).flatMap(([name, value]) => ['--option', `${name}=${value}`]);
/** Files that are not ready are left out, so that nothing else is found. */
const exported = async (o: ReleaseOptions, from = { folder, baseline }) => {
  const off = releaseFiles(from.baseline, o.mode, o).filter((f) => f.skip).map((f) => f.key);
  const out = scratch();
  const r = await json('export', from.folder, '--baseline', '2.4', ...flags(o), ...(off.length ? ['--without', off.join()] : []), '--out', out);
  expect(r.code).toBe(EXIT.ok);
  return { off, at: join(out, r.out.folder), paths: r.out.files.filter((f: any) => f.sha256).map((f: any) => f.path) as string[] };
};

describe('wire codecs, Simulink files and files for simulation', () => {
  it('are made by the tool as by Prepare a release, with the same manifest, and verify without a finding', async () => {
    const x = await exported(ALL);
    for (const kind of [/^codecs\/.*\.c$/, /^codecs\/.*\.h$/, /^codecs\/.*_vectors\.json$/, /^codecs\/.*\.py$/, /^codecs\/.*\.lua$/, /^simulink\/.*\.m$/, /^simulation\/icd-simulation\.json$/, /^simulation\/icd-simulation-lru-.*\.json$/]) expect(x.paths.some((p) => kind.test(p)), String(kind)).toBe(true);
    const wanted = new Map<string, Uint8Array>();
    await writeRelease(baseline, releaseFiles(baseline, ALL.mode, ALL), x.off, {}, async (path, content) => { wanted.set(path, content); return { outcome: 'saved' }; }, () => {}, ALL);
    expect([...wanted.keys()].sort()).toEqual([...x.paths].sort());
    for (const [path, content] of wanted) expect(Buffer.compare(readFileSync(join(x.at, path)), content), path).toBe(0);
    expect(await check(x.at)).toEqual({ code: EXIT.ok, keys: [] });
  });

  it('of redundant LRUs have the files of each bus, and verify', async () => {
    const made = released(onThreeBuses());
    const at = folderOf(made.project);
    const x = await exported(ALL, { folder: at, baseline: made.baseline });
    for (const [bus, lru] of [['a', 'L'], ['b', 'C'], ['c', 'R']]) for (const end of ['codec.py', 'wireshark.lua']) {
      expect(x.paths).toContain(`codecs/icd_can_${bus}_${end}`);
      expect(readFileSync(join(x.at, `codecs/icd_can_${bus}_${end}`), 'utf8')).toContain(`AirData_Status from ADC-${lru}`);
    }
    expect(await check(x.at, at)).toEqual({ code: EXIT.ok, keys: [] });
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
    for (const [from, to, found] of [['members,raw', 'members,values', /not-reproduced:headers/], ['range,clip', 'range,refuse', /not-reproduced:codecs/], ['simulink,yes', 'simulink,no', /not-reproduced:simulink/], ['codecs,yes', 'codecs,no', /not-reproduced:codecs/], ['python,yes', 'python,no', /not-reproduced:codecs\/.*\.py/], ['wireshark,yes', 'wireshark,no', /not-reproduced:codecs\/.*\.lua/], ['simulation,yes', 'simulation,no', /not-reproduced:simulation/]] as const) {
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
    for (const mode of ['values', 'raw'] as const) for (const simulink of [true, false]) for (const simulation of [true, false]) for (const codecs of [undefined, ...(['refuse', 'clip'] as const).flatMap((outOfRange) => (['sent', 'number'] as const).flatMap((label) => [{ outOfRange, label }, { outOfRange, label, python: true as const }, { outOfRange, label, wireshark: true as const }]))]) {
      const o = { mode, simulink, simulation, ...(codecs ? { codecs } : {}) };
      expect(readOptions(optionsOf(o))).toEqual({ options: o, wrong: [] });
    }
  });
  it('that are not known or have no effect are refused by export', async () => {
    for (const option of ['colour=red', 'members=both', 'simulink', 'codec-label=number', 'codec-python=yes', 'toString=x']) expect(await json('export', folder, '--baseline', '2.4', '--option', option), option).toMatchObject({ code: EXIT.usage, out: { error: expect.stringMatching(/option/) } });
    expect((await json('export', folder, '--option', 'simulink=yes')).code).toBe(EXIT.usage);
  });
});
