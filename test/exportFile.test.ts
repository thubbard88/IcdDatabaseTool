// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exportFile, type FolderUi, type SaveUi } from '../src/extension/exportFile';
import { toBase64 } from '../src/webview/lib/saveFile';

let folder: string;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'icd-export-')); });
afterEach(() => rmSync(folder, { recursive: true, force: true }));
const ui = (change: Partial<SaveUi<string>> = {}): SaveUi<string> => ({ choose: async (name) => join(folder, name), write: (to, bytes) => writeFile(to, bytes), ...change });
const message = (bytes: Uint8Array, change = {}) => ({ type: 'exportBytes' as const, id: 7, name: 'r.pdf', base64: toBase64(bytes), size: bytes.length, ...change });

describe('host export', () => {
  it('writes every byte value exactly, however large the file', async () => {
    const bytes = Uint8Array.from({ length: 300_001 }, (_, i) => (i * 7 + (i >> 8)) & 0xff);
    // Through JSON, as strict a carrier as any editor uses.
    const answer = await exportFile(JSON.parse(JSON.stringify(message(bytes))), ui());
    expect(answer).toEqual({ type: 'exported', id: 7, outcome: 'saved' });
    expect(Buffer.compare(readFileSync(join(folder, 'r.pdf')), Buffer.from(bytes))).toBe(0);
  });
  it('still writes text exports as before', async () => {
    expect(await exportFile({ type: 'export', name: 'a.csv', text: 'é,−\r\n' }, ui())).toBeUndefined();
    expect(readFileSync(join(folder, 'a.csv'), 'utf8')).toBe('é,−\r\n');
    await expect(exportFile({ type: 'export', name: 'a.csv', text: '' }, ui({ write: async () => { throw new Error('disk full'); } }))).rejects.toThrow('disk full');
  });
  it('says when it was cancelled, and writes nothing', async () => {
    let wrote = false;
    const answer = await exportFile(message(new Uint8Array(3)), ui({ choose: async () => undefined, write: async () => { wrote = true; } }));
    expect(answer?.outcome).toBe('cancelled');
    expect(wrote).toBe(false);
  });
  it('gives the reason for a failure, and never writes a damaged file', async () => {
    expect(await exportFile(message(new Uint8Array(3)), ui({ write: async () => { throw new Error('The folder is read-only.'); } }))).toEqual({ type: 'exported', id: 7, outcome: 'failed', message: 'The folder is read-only.' });
    let asked = false;
    const short = await exportFile(message(new Uint8Array(3), { size: 4 }), ui({ choose: async () => { asked = true; return 'x'; } }));
    expect(short).toMatchObject({ outcome: 'failed', message: expect.stringContaining('3 of 4 bytes') });
    expect(asked).toBe(false);
  });
});

describe('several files into one folder', () => {
  const below = (): FolderUi => ({
    read: async (path) => { try { return readFileSync(join(folder, path)); } catch { return undefined; } },
    write: async (path, bytes) => { mkdirSync(dirname(join(folder, path)), { recursive: true }); await writeFile(join(folder, path), bytes); },
  });
  const never = ui({ choose: async () => { throw new Error('asked'); } });
  const put = (name: string, bytes: Uint8Array, id = 3) => exportFile(message(bytes, { name, folder: id }), never, (x) => (x === 3 ? below() : undefined));

  it('asks nothing, and says a file that is there already with the same content is saved', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    for (let i = 0; i < 2; i++) expect(await put('icd-release-2.4-r118/headers/icd_can_a.h', bytes)).toEqual({ type: 'exported', id: 7, outcome: 'saved' });
    expect([...readFileSync(join(folder, 'icd-release-2.4-r118/headers/icd_can_a.h'))]).toEqual([1, 2, 3]);
  });
  it('never replaces a file with other content', async () => {
    await put('a.csv', new Uint8Array([1]));
    expect(await put('a.csv', new Uint8Array([2]))).toMatchObject({ outcome: 'failed', message: expect.stringContaining('not replaced') });
    expect([...readFileSync(join(folder, 'a.csv'))]).toEqual([1]);
  });
  it('stays below the folder, and needs one that was chosen', async () => {
    for (const name of ['../a.csv', '/a.csv', 'x/../../a.csv', 'x\\a.csv', '']) expect(await put(name, new Uint8Array(1))).toMatchObject({ outcome: 'failed' });
    expect(await put('a.csv', new Uint8Array(1), 4)).toMatchObject({ outcome: 'failed', message: expect.stringContaining('Choose it again') });
  });
});
