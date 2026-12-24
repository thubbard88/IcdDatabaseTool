import { spawnSync } from 'node:child_process';
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { candidateOf, release } from '../src/webview/lib/baselines';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import type { Project } from '../src/webview/model/types';
import { toFiles } from './present';
import { releasable } from './releaseFixture';

/** Data folders on disk for the tests of the command line tool. */

export const scratch = () => mkdtempSync(join(tmpdir(), 'icd-cli-'));

export function put(folder: string, files: Record<string, string | Uint8Array>): string {
  for (const [name, content] of Object.entries(files)) { mkdirSync(dirname(join(folder, name)), { recursive: true }); writeFileSync(join(folder, name), content); }
  return folder;
}
export const folderOf = (p: Project) => put(scratch(), toFiles(p));
export const fixture = (name: string) => { const to = scratch(); cpSync(resolve('test/fixtures', name), to, { recursive: true }); return to; };

/** Everything in a folder, hidden files too, with the times of the last change. */
export function held(folder: string, at = ''): Record<string, string> {
  return Object.fromEntries(readdirSync(join(folder, at)).sort().flatMap((n) => {
    const name = at ? `${at}/${n}` : n;
    const s = lstatSync(join(folder, name));
    return [[name, `${s.mtimeMs}`] as [string, string], ...(s.isDirectory() ? Object.entries(held(folder, name)) : [[`${name}:`, readFileSync(join(folder, name), 'base64')] as [string, string]])];
  }));
}

/** A link to a folder, of the kind that Windows lets everybody make. Elsewhere it is an ordinary link. */
export const link = (to: string, at: string) => symlinkSync(to, at, 'junction');

/** The projects the tool is held against the workbench with. */
export const PROJECTS: Record<string, () => string> = {
  sample: () => folderOf(sampleProject()),
  released: () => folderOf(released()),
  'redundant LRUs': () => folderOf(redundantExample()),
  'sample in format 1': () => fixture('format1/sample'),
  'worked in format 1': () => fixture('format1/worked'),
  'messy in format 1': () => fixture('format1/messy'),
  'from before analog links': () => fixture('before-analog'),
};

/** The sample released as 2.4, and then worked on. */
export function released(): Project {
  const p = releasable();
  const { project, error } = release(p, candidateOf(p), '2.4', 'someone', '2026-05-06T07:08:09Z');
  if (error) throw new Error(error);
  return { ...project, signals: project.signals.map((s) => (s.id === 'ICD-SIG-0611' ? { ...s, endToEndMs: 5 } : s)) };
}

export const node = (args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) => {
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 1e8, ...options });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
};
