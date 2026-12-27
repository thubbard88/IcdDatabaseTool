// @vitest-environment node
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { version } from '../package.json';
import { node, scratch } from './cliFolder';

/* Issue #405: the file that a release policy names by its sha256. The same sources give the same one, and it is started only when it is that one. */

const built = scratch();
const sumOf = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
const at = (name: string) => join(built, name);
let said = '';

beforeAll(() => {
  const r = node([resolve('scripts/buildChecker.mjs'), built]);
  expect(r.code, r.stderr).toBe(0);
  said = r.stdout;
}, 60_000);

/** The start script of this system. */
const start = (args: string[], folder = built) => {
  const env = { ...process.env, NODE: process.execPath, PGPASSWORD: 'x' };
  const r = process.platform === 'win32' ? spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(folder, 'start.ps1'), ...args], { encoding: 'utf8', env })
    : spawnSync('/bin/sh', [join(folder, 'start.sh'), ...args], { encoding: 'utf8', env });
  return { code: r.status, out: r.stdout + r.stderr };
};

describe('the built checker', () => {
  it('says its version and its sum, and is a program with its licences and guide', () => {
    expect(said).toContain(`version ${version}\nsha256  ${sumOf(at('icd-checker.js'))}`);
    expect(readdirSync(built).sort()).toEqual(['LICENSE', 'README.md', 'THIRD-PARTY-NOTICES.md', 'icd-checker.js', 'start.ps1', 'start.sh']);
    expect(readFileSync(at('THIRD-PARTY-NOTICES.md'), 'utf8')).toMatch(/^## pg$/m);
  });

  it('is the same file from another folder, with the packages elsewhere and other line ends', () => {
    const copy = scratch();
    for (const x of ['src', 'scripts', 'docs/checker.md', 'package.json', 'tsconfig.json', 'LICENSE', 'THIRD-PARTY-NOTICES.md']) cpSync(resolve(x), join(copy, x), { recursive: true });
    symlinkSync(resolve('node_modules'), join(copy, 'node_modules'), 'junction');
    for (const f of readdirSync(join(copy, 'src/checker')).filter((n) => n.endsWith('.ts'))) writeFileSync(join(copy, 'src/checker', f), readFileSync(join(copy, 'src/checker', f), 'utf8').replaceAll('\n', '\r\n'));
    const out = join(copy, 'out');
    const r = node([join(copy, 'scripts/buildChecker.mjs'), out], { cwd: scratch() });
    expect(r.code, r.stderr).toBe(0);
    expect(sumOf(join(out, 'icd-checker.js'))).toBe(sumOf(at('icd-checker.js')));
  }, 60_000);

  it('names no place on the computer it was built on', () => {
    const text = readFileSync(at('icd-checker.js'), 'utf8');
    expect(text).not.toContain(resolve('.'));
    expect(text).not.toMatch(/^\/\/ \.\.\//m);
  });

  it('runs with Node alone, writes no file, and knows its own sum', () => {
    const alone = scratch();
    cpSync(at('icd-checker.js'), join(alone, 'c.js'));
    const flags = [Number(process.versions.node.split('.')[0]) >= 24 ? '--permission' : '--experimental-permission', '--allow-fs-read=*'];
    expect(node([...flags, join(alone, 'c.js'), '--version', '--json'], { cwd: alone, env: {} })).toMatchObject({ code: 0, stdout: `${JSON.stringify({ version, sha256: sumOf(at('icd-checker.js')) })}\n` });
    // Nothing listens there, so it is the driver that says so.
    const r = node([join(alone, 'c.js'), '--host', '127.0.0.1', '--port', '1', '--database', 'icd', '--user', 'checker', '--json'], { cwd: alone, env: { PGPASSWORD: 'geheim-1' } });
    expect([r.code, JSON.parse(r.stdout).error]).toEqual([30, expect.stringContaining('could not be reached')]);
    expect(r.stdout + r.stderr).not.toContain('geheim-1');
  });
});

describe('the start script', () => {
  it('starts the file that the policy names, with all that follows', () => {
    expect(start([sumOf(at('icd-checker.js')), '--version'])).toEqual({ code: 0, out: expect.stringContaining(version) });
    expect(start([sumOf(at('icd-checker.js')), '--host', 'a b', '--nonsense'])).toEqual({ code: 2, out: expect.stringContaining('There is no option --nonsense') });
  }, 30_000);

  it('starts nothing when the file is another one, or no sum is given', () => {
    const changed = join(scratch(), 'changed');
    mkdirSync(changed);
    cpSync(built, changed, { recursive: true });
    writeFileSync(join(changed, 'icd-checker.js'), `console.log('started');\n${readFileSync(at('icd-checker.js'), 'utf8')}`);
    expect(start([sumOf(at('icd-checker.js')), '--version'], changed)).toEqual({ code: 30, out: expect.stringMatching(/^(?![^]*started\n)[^]*Nothing was started/) });
    expect(start(['--version'])).toEqual({ code: 2, out: expect.stringContaining('Nothing was started') });
  }, 30_000);
});
