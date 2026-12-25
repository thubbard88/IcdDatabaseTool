// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXIT } from '../src/cli/result';
import { run } from '../src/cli/run';
import { baselineProject, candidateOf, release } from '../src/webview/lib/baselines';
import { releaseFiles } from '../src/webview/lib/releaseFiles';
import { simulationFiles } from '../src/webview/lib/simulation/files';
import { exampleProject } from '../src/webview/model/sample';
import { folderOf, held, released, scratch } from './cliFolder';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { faults } from './simulationSchema';

const json = async (...args: string[]) => { const r = await run([...args, '--json']); return { ...r, out: JSON.parse(r.stdout) }; };
const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe('the files for simulation of a project', () => {
  const project = released();
  const baseline = project.baselines[0];
  const folder = folderOf(project);
  const then = baselineProject(project, baseline)!;
  const ofRelease = releaseFiles(baseline, 'values', { simulation: true }).filter((f) => f.path.startsWith('simulation/'));

  it('are the whole system and each LRU, name the baseline, and follow the schema', () => {
    expect(ofRelease).toHaveLength(1 + then.devices.length);
    for (const f of ofRelease) {
      const made = JSON.parse(text(f.make()));
      expect(faults(made), f.path).toEqual([]);
      expect(made.source).toEqual({ kind: 'baseline', label: '2.4', id: baseline.id, revision: baseline.revision, checksum: baseline.checksum });
    }
  });
  it('of a baseline are the same on the Code screen and in the release, whatever was changed since', () => {
    expect(simulationFiles(then, baseline).map((f) => [`simulation/${f.name}`, f.make()])).toEqual(ofRelease.map((f) => [f.path, text(f.make())]));
  });
  it('have names that no file system takes for the same', () => {
    const p = exampleProject();
    p.devices[1].id = p.devices[0].id.toLowerCase();
    const names = simulationFiles(p).map((f) => f.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });
  it('are written by the tool, from a baseline as the release has them', async () => {
    const before = held(folder);
    const out = scratch();
    const r = await json('simulation', folder, '--baseline', '2.4', '--out', out);
    expect(r.code).toBe(EXIT.ok);
    expect(r.out.files).toMatchObject([{ key: 'simulation:system', path: 'icd-simulation.json', state: 'written' }]);
    expect(readFileSync(join(out, 'icd-simulation.json'), 'utf8')).toBe(text(ofRelease[0].make()));
    expect(held(folder)).toEqual(before);
  });
  it('are written by the tool for the LRUs that are named, from the working copy', async () => {
    const at = folderOf(redundantExample());
    const out = scratch();
    expect((await json('simulation', at, '--lru', 'FCC-2', '--lru', 'ADC-C', '--out', out)).code).toBe(EXIT.ok);
    expect(readdirSync(out).sort()).toEqual(['icd-simulation-lru-ADC-C.json', 'icd-simulation-lru-FCC-2.json']);
    const made = JSON.parse(readFileSync(join(out, 'icd-simulation-lru-FCC-2.json'), 'utf8'));
    expect(made.source).toMatchObject({ kind: 'working copy', checksum: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(made.lrus.filter((l: any) => !l.peer).map((l: any) => l.name)).toEqual(['FCC-2']);
    const [one, two] = [await json('simulation', at), await json('simulation', at)];
    expect(one.out.files).toMatchObject([{ state: 'made', sha256: two.out.files[0].sha256 }]);
  });
  it('are of another checksum when the working copy was changed', async () => {
    const p = released();
    const of = async (q: typeof p) => (await json('simulation', folderOf(q))).out.files[0].sha256;
    expect(await of({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, description: 'Other words.' })) })).not.toBe(await of(p));
  });
  it('are refused for an LRU that is not there', async () => {
    expect(await json('simulation', folder, '--lru', 'NOBODY')).toMatchObject({ code: EXIT.usage, out: { error: expect.stringMatching(/no LRU "NOBODY"\. There is .*FCC-A/) } });
  });
  it('of a baseline are the same each time, also after it was stored and read', () => {
    const p = redundantExample();
    const made = release(p, candidateOf(p), '9.9', 'someone', '2026-05-06T07:08:09Z');
    expect(made.error).toBeUndefined();
    const b = made.project.baselines[0];
    const [x, y] = [b, JSON.parse(JSON.stringify(b)) as typeof b].map((z) => releaseFiles(z, 'values', { simulation: true }).filter((f) => f.path.startsWith('simulation/')).map((f) => text(f.make())));
    expect(x).toEqual(y);
  });
});
