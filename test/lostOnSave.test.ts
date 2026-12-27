// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { SessionHost } from '../src/extension/session';
import type { ToWebview } from '../src/storage/messages';
import { named } from '../src/core/stored/names';
import { keptDesign, received, withDesign } from '../src/core/stored/records';
import { sampleProject } from '../src/webview/model/sample';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import type { Project } from '../src/core/model/types';
import { readFolder } from './folder';
import { jsonRepository } from './present';

/** A save that would leave a reference that leads nowhere, whichever edit made it. After it, Undo cannot bring back what it led to. */

let dir: string;
let asked: string[];
const repo = () => jsonRepository(dir, { settleMs: 5 });
beforeEach(async () => { dir = mkdtempSync(join(tmpdir(), 'icd-lost-')); asked = []; await repo().save(redundantExample(), 'empty'); });
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

/** Pinned to a revision that is not there: no edit does this, which is the point. */
const lost = (p: Project): Project => withDesign(p, { ...keptDesign(p), devices: keptDesign(p).devices.map((d) => (d.name === 'ADC-C' ? { ...d, interfaceRevision: 'ICD-IFC-0001-R2' } : d)) });
const retitled = (title: string) => (p: Project): Project => ({ ...p, devices: p.devices.map((d, i) => (i ? d : { ...d, title })) });
async function open(answer: string | undefined, first = false) {
  const posts: ToWebview[] = [];
  const h = new SessionHost(repo, { post: (m) => posts.push(m), ask: async (m, d) => { asked.push(`${m} ${d}`); return answer; }, error: () => {}, show: () => {}, reopen: () => {} }, { known: 'me', need: async () => 'me' });
  await h.start({ kind: 'folder', path: dir });
  const at = posts.find((m) => m.type === 'project')!;
  return { h, posts, at, project: first ? sampleProject() : named(received(at.project!)) };
}
async function save(edit: (p: Project) => Project, answer?: string) {
  const { h, posts, at, project } = await open(answer);
  await h.receive({ type: 'save', session: at.session, version: 1, base: at.revision, project: edit(project) });
  return { h, last: posts.at(-1)! };
}

it('is asked about, and writes nothing unless told to', async () => {
  const before = readFolder(dir);
  const { h, last } = await save(lost);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatch(/references that lead nowhere.*ADC-C: Refers to description revision ICD-IFC-0001-R2, which does not exist/s);
  expect(last).toMatchObject({ type: 'saveFailed', message: expect.stringMatching(/^Nothing was written.*Your edits are still here/) });
  expect(readFolder(dir)).toEqual(before);
  expect(h.unsaved).toBe(true);
});
it('is written when somebody wants it, and is not asked about again', async () => {
  expect((await save(lost, 'Save anyway')).last).toMatchObject({ type: 'saved' });
  expect(asked).toHaveLength(1);
  expect((await save(retitled('Other'))).last).toMatchObject({ type: 'saved' });
  expect(asked).toHaveLength(1);
});
it('is nothing that an ordinary save is asked about', async () => {
  expect((await save(retitled('Other'))).last).toMatchObject({ type: 'saved' });
  expect(asked).toEqual([]);
});
it('is asked about at the first save as well', async () => {
  rmSync(dir, { recursive: true });
  dir = mkdtempSync(join(tmpdir(), 'icd-lost-'));
  const { h, posts, at } = await open(undefined, true);
  await h.receive({ type: 'save', session: at.session, version: 1, base: at.revision, project: lost(redundantExample()) });
  expect(posts.at(-1)).toMatchObject({ type: 'saveFailed' });
  await h.receive({ type: 'save', session: at.session, version: 2, base: at.revision, project: sampleProject() });
  expect(posts.at(-1)).toMatchObject({ type: 'saved' });
  expect(asked).toHaveLength(1);
});
