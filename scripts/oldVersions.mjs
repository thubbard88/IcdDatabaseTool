// Runs the storage code of versions that were handed out, taken from the history of this repository.
//   node scripts/oldVersions.mjs write            makes test/fixtures/released again: a folder as each of them wrote it
//   node scripts/oldVersions.mjs open <folder>    has each of them open a copy of a data folder and save an edit to it, and says what came of it
//   node scripts/oldVersions.mjs open <folder> <old folder>    the same, but it had the old folder open, and that became the other one before it saves
// Needs the whole history (git fetch --unshallow) and node_modules.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
/** The commit that gave each version its number. There was no 0.0.17 or 0.0.19. */
const VERSIONS = {
  '0.0.10': 'a133118', '0.0.11': '7e6eee8', '0.0.12': '365f1d3', '0.0.13': 'ac7687b', '0.0.14': '372679b', '0.0.15': '1b5b887',
  '0.0.16': '5eea1e8', '0.0.18': '1f18924', '0.0.20': '168388a', '0.0.21': '962d9fd', '0.0.22': 'd780b05', '0.0.23': 'f288a19',
  '0.0.24': '6c8d784c', '0.0.25': 'de26c721', '0.0.26': '9c539d00', '0.0.27': '401a9139', '0.0.28': 'bf504d24',
};
/** The others write the files with the code of the one before: 0.0.11 that of 0.0.10, 0.0.13 and 0.0.14 that of 0.0.12, 0.0.21 that of 0.0.20, 0.0.23 that of 0.0.22, 0.0.25 and 0.0.26 that of 0.0.24, 0.0.28 that of 0.0.27. */
const WRITES = ['0.0.10', '0.0.12', '0.0.15', '0.0.16', '0.0.18', '0.0.20', '0.0.22', '0.0.24', '0.0.27'];

/** Up to 0.0.14 storage was part of the editor's side and commits could not be made, so there only the code for the files is used. */
const DRIVER = `
import * as fs from 'node:fs';
import { join } from 'node:path';
import * as files from './src/storage/jsonFiles';
import { sampleProject } from './src/webview/model/sample';
import * as storage from './src/storage/jsonRepository';
import * as changes from './src/webview/lib/changes';
import * as baselines from './src/webview/lib/baselines';
import * as approvals from './src/webview/lib/approvals';
import * as edits from './src/webview/lib/bindings/edit';
import * as fresh from './src/webview/lib/newNumbers';
import * as diff from './src/webview/lib/diff';
import * as names from './src/storage/names';
import * as memory from './src/storage/inMemory';
import * as records from './src/storage/records';
// Format 4 keeps records, and the screens work on what is read of them. A change made past the records makes them anew.
const plain = (p) => { const { committed, ...rest } = records.asRead(p); return { ...rest, committed: committed && records.asRead(committed) }; };
const close = (p) => { try { return records.kept(p); } catch (e) { return records.kept(plain(names.stored(p))); } };
const folder = () => { const r = new storage.JsonRepository(dir, {}); return records.asRead ? memory.inMemory(r, records.opened, close) : r; };
const [how, dir, next] = process.argv.slice(2);
const put = (p) => { for (const [n, t] of Object.entries(files.toFiles(p))) fs.writeFileSync(join(dir, n), t); };
const signal = (i, description) => (p) => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description } : s)) });
// 0.0.20 gave the whole way a limit of its own.
const longer = (s) => (s.endToEndMs ? { ...s, endToEndMs: s.endToEndMs * 10 } : s.latencyMs ? { ...s, latencyMs: s.latencyMs * 10 } : s);
async function write() {
  fs.mkdirSync(dir, { recursive: true });
  let p = sampleProject();
  // New in 0.0.12.
  if (!changes.commitChanges && files.FILES['project.json'].includes('samplingMethods')) p = { ...p, samplingMethods: [{ id: 'own', label: 'Own method', summary: 'Made in the old version.', delay: { nominal: 1, worst: 2 }, error: { order: 1, nominal: 0.5, worst: 1 }, custom: true }] };
  if (!changes.commitChanges) return put(signal(1, 'Edited in the old version.')(p));
  const repo = folder();
  // From 0.0.20 on devices and buses go by name on the screens and by ID in the files.
  const kept = (x) => (names.stored ? names.stored(x) : x);
  let rev = await repo.save(kept(p), 'empty');
  const save = async (next) => { p = next; rev = await repo.save(kept(p), rev); };
  const commit = async (message, date, edit) => {
    await save(edit(p));
    await save(changes.commitChanges(p, changes.pendingChanges(p).map(diff.changeId), { message, author: 'Test Engineer', date }));
  };
  await commit('First commit', '2026-12-01T09:00:00.000Z', signal(0, 'First edit.'));
  // What the checks of the sample find, so that it can be released.
  await commit('Second commit', '2026-12-02T09:00:00.000Z', (x) => {
    const { EICAS: _gone, ...others } = x.roles['ICD-MSG-0150'];
    return { ...x, roles: { ...x.roles, 'ICD-MSG-0150': others }, signals: x.signals.map(longer) };
  });
  // The folder of 0.0.24 was the first in format 4. Its release has approvals.
  if (names.FORM >= 4) for (const role of p.approvals) {
    const got = approvals.approve(p, baselines.candidateOf(p), role, 'Test Approver', '2026-12-02T12:00:00.000Z');
    if (got.error) throw new Error(got.error);
    await save(got.project);
  }
  const { project, error } = baselines.release(p, baselines.candidateOf(p), 'T1', 'Test Engineer', '2026-12-03T09:00:00.000Z');
  if (error) throw new Error(error);
  await save(project);
  await save(signal(1, 'Not committed.')(p));
  // Targets, bindings and configurations are new in 0.0.27.
  if (edits.addTarget) {
    let n = 0;
    const give = fresh.numbers(() => (n += 7919) % 900000);
    const made = (e) => { if (e.refused !== undefined) throw new Error(e.refused); return e; };
    const hil = made(edits.addTarget(kept(p), { key: 'hil', name: 'Bench HIL', kind: 'software', names: 'target' }, give));
    const m = hil.project.mappings[0];
    const bound = made(edits.addBinding(hil.project, { target: hil.id, device: m.device, signalId: m.signalId, ...(m.subscriptionId ? { subscriptionId: m.subscriptionId } : {}), path: 'HIL_1', type: 'float32' }, give));
    rev = await repo.save(made(edits.addConfiguration(bound.project, { name: 'Bench 01', default: 'hardware', lrus: { [m.device]: hil.id }, observers: [] }, give)).project, rev);
  }
}
async function open() {
  if (!storage.JsonRepository) {
    const p = files.fromFiles(Object.fromEntries(Object.keys(files.FILES).filter((n) => fs.existsSync(join(dir, n))).map((n) => [n, fs.readFileSync(join(dir, n), 'utf8')])));
    return put(signal(1, 'By an old version.')(p));
  }
  const repo = folder();
  const { project, revision } = await repo.load();
  if (next) { fs.rmSync(dir, { recursive: true }); fs.cpSync(next, dir, { recursive: true }); }
  await repo.save(signal(1, 'By an old version.')(project), revision);
}
(how === 'write' ? write() : open()).catch((e) => { console.log(e.message); process.exitCode = 1; });
`;

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'icd-old-'));
async function programOf(version) {
  const dir = path.join(work, version);
  fs.mkdirSync(dir);
  fs.writeFileSync(`${dir}.tar`, execFileSync('git', ['archive', VERSIONS[version], 'src', 'package.json'], { cwd: root, maxBuffer: 1e9 }));
  execFileSync('tar', ['-xf', `${dir}.tar`, '-C', dir]);
  for (const x of ['src/storage/jsonRepository.ts', 'src/storage/names.ts', 'src/webview/lib/changes.ts', 'src/webview/lib/baselines.ts', 'src/webview/lib/diff.ts', 'src/storage/inMemory.ts', 'src/storage/records.ts', 'src/webview/lib/approvals.ts', 'src/webview/lib/bindings/edit.ts', 'src/webview/lib/newNumbers.ts']) if (!fs.existsSync(path.join(dir, x))) { fs.mkdirSync(path.dirname(path.join(dir, x)), { recursive: true }); fs.writeFileSync(path.join(dir, x), 'export {};'); }
  fs.writeFileSync(path.join(dir, 'driver.ts'), DRIVER);
  await build({ entryPoints: [path.join(dir, 'driver.ts')], outfile: `${dir}.cjs`, bundle: true, platform: 'node', format: 'cjs', nodePaths: [path.join(root, 'node_modules')], logLevel: 'error', logOverride: { 'import-is-undefined': 'silent' } });
  return (...args) => { try { execFileSync(process.execPath, [`${dir}.cjs`, ...args], { encoding: 'utf8' }); return undefined; } catch (e) { return e.stdout.trim() || e.message; } };
}
const contentOf = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).sort().map((f) => [path.relative(dir, f), fs.readFileSync(f, 'latin1')]));

const [how, folder, old] = process.argv.slice(2);
try {
  if (how === 'write') {
    for (const v of WRITES) {
      const to = path.join(root, 'test/fixtures/released', v);
      fs.rmSync(to, { recursive: true, force: true });
      const failed = (await programOf(v))('write', to);
      if (failed) throw new Error(`${v}: ${failed}`);
      console.log(`${v} wrote ${fs.readdirSync(to).length} files`);
    }
  } else if (how === 'open' && folder) {
    const before = contentOf(folder);
    for (const v of Object.keys(VERSIONS)) {
      // Before that the editor's side wrote the files, and what it did is not repeated here.
      if (old && /^0\.0\.1[0-4]$/.test(v)) continue;
      const copy = path.join(work, `${v}-copy`);
      fs.cpSync(old ?? folder, copy, { recursive: true });
      const failed = (await programOf(v))('open', copy, ...(old ? [folder] : []));
      const after = contentOf(copy);
      const touched = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((n) => before[n] !== after[n]);
      console.log(`${v}: ${failed ? `refused. ${failed.split('\n')[0]}` : 'opened and saved.'} ${touched.length ? `Changed ${touched.join(', ')}` : 'Nothing was written.'}`);
    }
  } else { console.error('Say "write", or "open" and a folder.'); process.exitCode = 1; }
} finally { fs.rmSync(work, { recursive: true, force: true }); }
