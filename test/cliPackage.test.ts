// @vitest-environment node
import { copyFileSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { version } from '../package.json';
import { folderOf, held, node, PROJECTS, put, released, scratch } from './cliFolder';

/* Issue #183: the built file runs with Node and nothing else, and cannot write to the data. */

const built = scratch();
const alone = scratch();
const tool = join(alone, 'icd.js');
/** No module of the repository can be found from there, and nothing is taken from the environment. */
const cli = (args: string[], flags: string[] = []) => node([...flags, tool, ...args], { cwd: alone, env: {} });
/** Node itself then refuses every write, whatever part of the tool tries one. */
const NO_WRITES = [Number(process.versions.node.split('.')[0]) >= 24 ? '--permission' : '--experimental-permission', '--allow-fs-read=*'];

beforeAll(() => {
  const r = node([resolve('scripts/buildCli.mjs'), built]);
  expect(r.code, r.stderr).toBe(0);
  copyFileSync(join(built, 'icd-workbench.js'), tool);
}, 60_000);

describe('the command line package', () => {
  it('holds one program, its description and the licence, and cannot be published by mistake', () => {
    expect(readdirSync(built).sort()).toEqual(['LICENSE', 'README.md', 'THIRD-PARTY-NOTICES.md', 'icd-workbench.js', 'package.json']);
    const manifest = JSON.parse(readFileSync(join(built, 'package.json'), 'utf8'));
    expect(manifest).toMatchObject({ version, private: true, bin: { 'icd-workbench': 'icd-workbench.js' } });
    expect(manifest.dependencies).toBeUndefined();
    // Windows has no such right. There npm makes a command that calls Node.
    if (process.platform !== 'win32') expect(statSync(join(built, 'icd-workbench.js')).mode & 0o111).toBeTruthy();
  });

  it('runs every command with Node alone and without the right to write', () => {
    const folder = folderOf(released());
    const out = scratch();
    expect(cli(['export', folder, '--baseline', '2.4', '--out', out]).code).toBe(0);
    const release = join(out, readdirSync(out)[0]);
    const before = held(folder);
    for (const [args, code] of [
      [['--version'], 0], [['validate', folder], 20], [['timing', folder], 20], [['diff', folder], 0], [['impact', folder], 0], [['generate', folder, '--fail-on', 'none'], 0], [['export', folder], 0], [['export', folder, '--baseline', '2.4'], 0],
      [['validate', folder, '--baseline', '2.4', '--fail-on', 'none'], 0], [['diff', folder, '--against', folder], 0], [['release', 'verify', release, '--project', folder], 0], [['validate', PROJECTS['messy in format 1'](), '--fail-on', 'none'], 0],
    ] as [string[], number][]) {
      const r = cli(args, NO_WRITES);
      expect([r.code, r.stdout.includes('ERR_ACCESS_DENIED')], `${args.join(' ')}\n${r.stderr}`).toEqual([code, false]);
      expect(r.stdout).not.toBe('');
    }
    expect(held(folder)).toEqual(before);
  }, 60_000);

  it('does not try to finish an interrupted save, which Node would refuse here', () => {
    const folder = put(folderOf(released()), { '.icd-journal.json': '{"format":1,"direction":"forward","files":{}}' });
    const before = held(folder);
    const r = cli(['validate', folder, '--json'], NO_WRITES);
    expect(r.code).toBe(30);
    expect(JSON.parse(r.stdout).error).toMatch(/interrupted/);
    expect(held(folder)).toEqual(before);
  });

  it('holds the driver for PostgreSQL, to read the audit history of a governed project', () => {
    const file = join(scratch(), 'history.json');
    // Nothing listens there, so it is the driver that says so.
    const r = node([tool, 'govern', 'history', 'Demo', '--database', 'postgresql://ann@127.0.0.1:1/icd', '--out', file, '--json'], { cwd: alone, env: { ICD_WORKBENCH_PASSWORD: 'x' } });
    expect([r.code, JSON.parse(r.stdout).error]).toEqual([30, expect.stringContaining('could not be reached')]);
    expect(readFileSync(join(built, 'THIRD-PARTY-NOTICES.md'), 'utf8')).toMatch(/^## pg$/m);
  });

  it('ends with the code of a fault when a write is refused', () => {
    const r = cli(['generate', folderOf(released()), '--out', scratch(), '--json'], NO_WRITES);
    expect(r.code).toBe(1);
  });
});
