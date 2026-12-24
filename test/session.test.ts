// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionHost } from '../src/extension/session';
import { toFiles } from '../src/storage/jsonFiles';
import { JsonRepository } from '../src/storage/jsonRepository';
import type { ToWebview } from '../src/storage/messages';
import type { ProjectRepository } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';

let root: string;
let A: string;
let B: string;
let posts: ToWebview[];
let errors: string[];
let asked: string[][];
let answer: (choices: string[]) => string | undefined | Promise<string | undefined>;
let reopened: number;
let wrap: (folder: string, r: ProjectRepository) => ProjectRepository;

const labelled = (baselineLabel: string): Project => ({ ...sampleProject(), baselineLabel });
const fill = (folder: string, p: Project) => Object.entries(toFiles(p)).forEach(([n, t]) => writeFileSync(join(folder, n), t));
const read = (folder: string) => Object.fromEntries(readdirSync(folder).sort().map((n) => [n, readFileSync(join(folder, n), 'utf8')]));
const label = (folder: string) => JSON.parse(readFileSync(join(folder, 'project.json'), 'utf8')).baselineLabel;
const last = <T extends ToWebview['type']>(type: T) => posts.filter((m): m is Extract<ToWebview, { type: T }> => m.type === type).pop()!;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'icd-session-'));
  A = mkdtempSync(join(root, 'a-'));
  B = mkdtempSync(join(root, 'b-'));
  fill(A, labelled('A'));
  fill(B, labelled('B'));
  posts = []; errors = []; asked = []; reopened = 0;
  answer = () => undefined;
  wrap = (_f, r) => r;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const host = () => new SessionHost((f) => wrap(f, new JsonRepository(f)), {
  post: (m) => posts.push(m), ask: async (_m, _d, ...choices) => { asked.push(choices); return answer(choices); },
  error: (m) => errors.push(m), show: () => {}, reopen: () => { reopened += 1; },
}, 'me');

/** Opens A and leaves an unsaved edit in it. */
async function editing(folder = A) {
  const h = host();
  await h.start(folder);
  const { session, revision } = last('project');
  await h.receive({ type: 'draft', session, version: 1, base: revision, project: labelled('A edited') });
  return { h, session, base: revision };
}

describe('saving', () => {
  it('confirms the exact version, and keeps a later edit unsaved', async () => {
    const { h, session, base } = await editing();
    const saving = h.receive({ type: 'save', session, version: 1, base, project: labelled('A edited') });
    await h.receive({ type: 'draft', session, version: 2, base, project: labelled('A edited twice') });
    await saving;
    expect(last('saved')).toMatchObject({ session, version: 1 });
    expect(label(A)).toBe('A edited');
    expect(h.unsaved).toBe(true);
    await h.receive({ type: 'draft', session, version: 3, base: last('saved').revision });
    expect(h.unsaved).toBe(false);
  });
  it('fails, and keeps warning, with no folder or a failed write', async () => {
    const h = host();
    await h.start(undefined);
    const { session, revision } = last('project');
    await h.receive({ type: 'save', session, version: 1, base: revision, project: labelled('x') });
    expect(last('saveFailed').message).toMatch(/No data folder is set/);
    expect(h.unsaved).toBe(true);

    wrap = (_f, r) => ({ load: () => r.load(), save: async () => { throw new Error('disk full'); } });
    const e = await editing();
    await e.h.receive({ type: 'save', session: e.session, version: 1, base: e.base, project: labelled('x') });
    expect(last('saveFailed')).toMatchObject({ version: 1, message: 'disk full' });
    expect(e.h.unsaved).toBe(true);
  });
  it('reports a conflict with what is stored now', async () => {
    const { h, session, base } = await editing();
    fill(A, labelled('someone else'));
    await h.receive({ type: 'save', session, version: 1, base, project: labelled('A edited') });
    expect(last('conflict').project!.baselineLabel).toBe('someone else');
    expect(label(A)).toBe('someone else');
    expect(h.unsaved).toBe(true);
  });
});

describe('changing folder', () => {
  it('offers to save to A first, and leaves B untouched', async () => {
    const { h } = await editing();
    const before = read(B);
    answer = () => 'Save';
    expect(await h.switchTo(B)).toBe(true);
    expect(asked).toEqual([['Save', 'Discard']]);
    expect(label(A)).toBe('A edited');
    expect(read(B)).toEqual(before);
    expect(last('project')).toMatchObject({ folder: B, reason: 'load' });
    expect(h.unsaved).toBe(false);
  });
  it('discards, or stays put', async () => {
    const { h } = await editing();
    const [a, b] = [read(A), read(B)];
    expect(await h.switchTo(B)).toBe(false);
    expect(h.folder).toBe(A);
    expect(h.unsaved).toBe(true);
    answer = () => 'Discard';
    expect(await h.switchTo(B)).toBe(true);
    expect(read(A)).toEqual(a);
    expect(read(B)).toEqual(b);
  });
  it('stays on A when B cannot be read, and never writes to B', async () => {
    const { h, session, base } = await editing();
    writeFileSync(join(B, 'signals.json'), '{"oops":');
    const before = read(B);
    expect(await h.switchTo(B)).toBe(false);
    expect(errors[0]).toMatch(/was not opened, and has not been changed.*signals\.json is not valid JSON/);
    await h.receive({ type: 'save', session, version: 1, base, project: labelled('A edited') });
    expect(label(A)).toBe('A edited');
    expect(read(B)).toEqual(before);
  });
  it('stays on A when saving to it fails', async () => {
    wrap = (f, r) => (f === A ? { load: () => r.load(), save: async () => { throw new Error('disk full'); } } : r);
    const { h } = await editing();
    answer = () => 'Save';
    expect(await h.switchTo(B)).toBe(false);
    expect(h.folder).toBe(A);
    expect(h.unsaved).toBe(true);
    expect(errors[0]).toMatch(/disk full/);
  });
  it('opens an empty B without writing to it, and refuses a late save from A', async () => {
    const empty = mkdtempSync(join(root, 'c-'));
    const { h, session, base } = await editing();
    answer = () => 'Discard';
    expect(await h.switchTo(empty)).toBe(true);
    expect(last('project').project).toBeUndefined();
    await h.receive({ type: 'save', session, version: 1, base, project: labelled('A edited') });
    await h.receive({ type: 'draft', session, version: 2, base, project: labelled('A edited') });
    expect(last('saveFailed').session).toBe(session);
    expect(readdirSync(empty)).toEqual([]);
    expect(label(A)).toBe('A');
    expect(h.unsaved).toBe(false);
  });
  it('only the last of two quick switches wins, however slow the first', async () => {
    let release = () => {};
    wrap = (f, r) => (f === B ? { load: async () => { await new Promise<void>((d) => { release = d; }); return r.load(); }, save: (p, b) => r.save(p, b) } : r);
    const C = mkdtempSync(join(root, 'c-'));
    fill(C, labelled('C'));
    const h = host();
    await h.start(A);
    const slow = h.switchTo(B);
    expect(await h.switchTo(C)).toBe(true);
    release();
    expect(await slow).toBe(false);
    expect(h.folder).toBe(C);
    expect(last('project').project!.baselineLabel).toBe('C');
  });
  it('treats the same folder as a refresh and keeps the edits', async () => {
    const { h, session } = await editing();
    fill(A, labelled('A from git'));
    expect(await h.switchTo(A)).toBe(true);
    expect(asked).toEqual([]);
    expect(last('project')).toMatchObject({ reason: 'external', session });
    expect(h.unsaved).toBe(true);
  });
});

describe('closing', () => {
  it('saves to the folder the edits belong to, even in the middle of a switch', async () => {
    let release = () => {};
    wrap = (f, r) => (f === B ? { load: async () => { await new Promise<void>((d) => { release = d; }); return r.load(); }, save: (p, b) => r.save(p, b) } : r);
    const { h } = await editing();
    const before = read(B);
    answer = () => 'Save';
    const moving = h.switchTo(B);
    await h.closed();
    release();
    expect(await moving).toBe(false);
    expect(label(A)).toBe('A edited');
    expect(read(B)).toEqual(before);
  });
  it('reopens on the version the edits were made on, then brings in what changed since', async () => {
    const { h } = await editing();
    fill(A, labelled('someone else'));
    answer = () => 'Save';
    await h.closed();
    expect(reopened).toBe(1);
    expect(label(A)).toBe('someone else');
    posts = [];
    await h.start(B);
    expect(posts.map((m) => (m.type === 'project' ? `${m.reason} ${m.project!.baselineLabel} ${m.folder === A}` : m.type === 'restore' ? `restore ${m.project.baselineLabel}` : m.type))).toEqual(['load A true', 'restore A edited', 'external someone else true']);
    expect(h.unsaved).toBe(true);
  });
  it('asks nothing when all is saved', async () => {
    const h = host();
    await h.start(A);
    await h.closed();
    expect(asked).toEqual([]);
  });
});

it('shows nothing, and writes nothing, when the folder cannot be read at the start', async () => {
  writeFileSync(join(A, 'buses.json'), 'null');
  const before = read(A);
  const h = host();
  await h.start(A);
  expect(posts.map((m) => m.type)).toEqual(['error']);
  expect(last('error').message).toMatch(/buses\.json: expected .*found null/);
  fill(A, labelled('mended'));
  await h.refresh();
  expect(last('project')).toMatchObject({ reason: 'load' });
  expect(last('project').project!.baselineLabel).toBe('mended');
  expect(Object.keys(before)).toHaveLength(11);
  expect(existsSync(join(A, '.icd-lock'))).toBe(false);
});
