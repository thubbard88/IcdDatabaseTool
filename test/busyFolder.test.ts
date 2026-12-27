// @vitest-environment node
import { closeSync, constants, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stored } from '../src/core/stored/names';
import { patiently } from '../src/storage/patiently';
import { ConflictError } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import { writeFolder } from './folder';
import { jsonRepository, toFiles } from './present';

/** A data folder that others use at the same time: a second editor, a virus scanner, a Git that ends lines as Windows does. */

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-busy-')); writeFolder(dir, files); });
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 20 }));
const old = stored(sampleProject());
const files = toFiles(old);

it('two programs that save in turns, while a third reads, get every save through', async () => {
  const save = async (who: string) => {
    const r = jsonRepository(dir, { lockWaitMs: 20_000 });
    let { project, revision } = (await r.load())!;
    for (let i = 0; i < 15; i++) {
      for (;;) {
        try {
          revision = await r.save({ ...project, nextRelease: `${project.nextRelease}${who}` }, revision);
          ({ project } = (await r.load())!);
          break;
        } catch (e) {
          if (!(e instanceof ConflictError)) throw e;
          ({ project, revision } = e.stored!);
        }
      }
    }
  };
  let busy = true;
  const reading = (async () => { while (busy) for (const n of Object.keys(files)) JSON.parse(readFileSync(join(dir, n), 'utf8')) && await new Promise(setImmediate); })();
  await Promise.all([save('a'), save('b')]).finally(() => { busy = false; });
  await reading;
  const { nextRelease } = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')) as { nextRelease: string };
  const added = nextRelease.slice(old.nextRelease.length);
  expect([added.length, added.replaceAll('a', '').length]).toEqual([30, 15]);
  expect(readdirSync(dir).filter((n) => n.startsWith('.icd'))).toEqual([]);
}, 60_000);

describe.runIf(process.platform === 'win32')('on Windows', () => {
  // Held by this process, as Windows makes no difference: how long is then up to the test, and not to how fast a program starts and ends.
  /** Of Node on Windows: nobody else may open the file. Its types do not know it. */
  const EXLOCK = 0x10000000;
  // 'r': others may do with the file what they want, and still it cannot be replaced. With EXLOCK they may not even read it.
  const HOW = { 'to read it': 'r', 'for itself alone': EXLOCK | constants.O_RDWR };
  const project = () => JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')) as { nextRelease: string };
  it.each(Object.entries(HOW))('a save waits for a program that has a file open for a moment %s', async (_name, how) => {
    const r = jsonRepository(dir);
    const { revision } = (await r.load())!;
    const held = openSync(join(dir, 'project.json'), how);
    let open = true;
    const saved = r.save({ ...old, nextRelease: 'x' }, revision).then(() => expect(open).toBe(false));
    await new Promise((done) => setTimeout(done, 500));
    open = false;
    closeSync(held);
    await saved;
    expect(project().nextRelease).toBe('x');
  }, 30_000);
  it('a save says so when a program keeps a file open, changes nothing, and works once that has ended', async () => {
    const r = jsonRepository(dir);
    const { revision } = (await r.load())!;
    const held = openSync(join(dir, 'project.json'), 'r');
    const began = performance.now();
    try {
      await expect(r.save({ ...old, nextRelease: 'x' }, revision)).rejects.toThrow(/^project\.json could not be written: E.*The stored files are as they were\.$/s);
    } finally {
      closeSync(held);
    }
    expect(performance.now() - began).toBeLessThan(10_000);
    expect(project().nextRelease).toBe(old.nextRelease);
    expect(readdirSync(dir).filter((n) => n.startsWith('.icd'))).toEqual([]);
    await r.save({ ...old, nextRelease: 'x' }, revision);
    expect(project().nextRelease).toBe('x');
  }, 30_000);
});

it('opens and saves files whose lines end as on Windows, and leaves those it does not change', async () => {
  const crlf = (t: string) => t.replaceAll('\n', '\r\n');
  for (const [n, t] of Object.entries(files)) writeFileSync(join(dir, n), crlf(t));
  const r = jsonRepository(dir);
  const { project, revision } = (await r.load())!;
  expect(project).toEqual(old);
  await r.save({ ...project, nextRelease: 'x' }, revision);
  for (const [n, t] of Object.entries(files)) if (n !== 'project.json') expect(readFileSync(join(dir, n), 'utf8')).toBe(crlf(t));
});

describe('a file that another program has open', () => {
  const refused = (times: number, code = 'EPERM') => { let n = 0; return async () => { if (n++ < times) throw Object.assign(new Error(code), { code }); return n; }; };
  it('is tried again on Windows until the other is done', async () => expect(await patiently(refused(3), true)).toBe(4));
  it('is not waited for when the reason is another', async () => expect(patiently(refused(1, 'ENOSPC'), true)).rejects.toThrow('ENOSPC'));
  it('is not waited for on other systems, where it means that access is denied', async () => expect(patiently(refused(1), false)).rejects.toThrow('EPERM'));
  it('fails in the end', async () => expect(patiently(refused(Infinity), true)).rejects.toThrow('EPERM'));
});
