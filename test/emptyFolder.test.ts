// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionHost } from '../src/extension/session';
import { FILES, fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named } from '../src/storage/names';
import { checked } from '../src/storage/checked';
import { JsonRepository } from '../src/storage/jsonRepository';
import type { FolderLocation } from '../src/storage/location';
import type { ToWebview } from '../src/storage/messages';
import { addBus } from '../src/webview/lib/busEdit';
import { release, candidateOf, releaseBlockers } from '../src/webview/lib/baselines';
import { changeId } from '../src/webview/lib/diff';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { emptyProject, isEmptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';

let folder: string;
let posts: ToWebview[];
let shown: (Project | undefined)[];
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'icd-empty-')); posts = []; shown = []; });
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const host = () => new SessionHost((at) => checked(new JsonRepository((at as FolderLocation).path)), { post: (m) => posts.push(m), ask: async () => undefined, error: () => {}, show: (p) => shown.push(p), reopen: () => {} }, { known: 'me', need: async () => 'me' });

describe('a folder without data', () => {
  it('is announced as holding nothing, and one edit and Save write no sample data', async () => {
    const h = host();
    await h.start({ kind: 'folder', path: folder });
    const opened = posts.find((m) => m.type === 'project')!;
    if (opened.type !== 'project') throw new Error();
    expect(opened.project).toBeUndefined();
    expect(readdirSync(folder)).toEqual([]);
    await h.receive({ type: 'save', session: opened.session, version: 1, base: opened.revision, project: addBus(emptyProject(), 'CAN-1', 'CAN') });
    expect(posts.at(-1)!.type).toBe('saved');
    expect(readdirSync(folder).sort()).toEqual(Object.keys(FILES).sort());
    const texts = Object.fromEntries(Object.keys(FILES).map((n) => [n, readFileSync(join(folder, n), 'utf8')]));
    expect(Object.values(texts).join('\n')).not.toMatch(/ICD-SIG-0611|FCC-A|r118/);
    const changes = JSON.parse(texts['changes.json']);
    expect([changes.history, changes.baselines, changes.committed.buses]).toEqual([[], [], []]);
    expect(named(fromFiles(texts)).buses.map((b) => b.name)).toEqual(['CAN-1']);
  });

  it('is not what a folder with some of the files, or damaged ones, is taken for', async () => {
    const files = toFiles(emptyProject());
    writeFileSync(join(folder, 'signals.json'), files['signals.json']);
    await host().start({ kind: 'folder', path: folder });
    expect(posts.map((m) => m.type)).toEqual(['error']);
    expect(posts[0]).toMatchObject({ message: expect.stringMatching(/was not loaded, and has not been changed\. .*is missing/) });
    for (const [n, t] of Object.entries(files)) writeFileSync(join(folder, n), t);
    writeFileSync(join(folder, 'devices.json'), '{ broken');
    posts = [];
    await host().start({ kind: 'folder', path: folder });
    expect(posts.map((m) => m.type)).toEqual(['error']);
    expect(posts[0]).toMatchObject({ message: expect.stringMatching(/devices\.json is not valid JSON/) });
    expect(shown).toEqual([]);
  });
});

describe('the empty project', () => {
  it('counts as empty only while there is nothing to lose', () => {
    expect(isEmptyProject(emptyProject())).toBe(true);
    expect(isEmptyProject(named(fromFiles(toFiles(emptyProject()))))).toBe(true);
    const e = emptyProject();
    const kept: Project[] = [
      sampleProject(), addBus(e, 'CAN-1', 'CAN'), { ...e, history: [{ rev: 'r1', message: 'x' }] }, { ...e, committed: addBus(e, 'CAN-1', 'CAN') },
      { ...e, commitDraft: 'half written' }, { ...e, baselineLabel: 'Ours' }, { ...e, approvals: ['Chief engineer'] },
      { ...e, deviceTypes: [{ id: 'T1', name: 'ADC', ports: [] }] },
    ];
    expect(kept.map(isEmptyProject)).toEqual(kept.map(() => false));
  });

  it('starts its own history at r1, and has nothing to release before that', () => {
    expect(releaseBlockers(emptyProject())).toEqual(['an empty design']);
    const edited = addBus(emptyProject(), 'CAN-1', 'CAN');
    expect(releaseBlockers(edited)).toEqual(['1 uncommitted change']);
    const done = commitChanges(edited, pendingChanges(edited).map(changeId), { message: 'First bus', author: 'me', date: '2026-01-01' });
    expect(done.history.map((h) => h.rev)).toEqual(['r1']);
    expect(releaseBlockers(done)).toEqual([]);
    expect(release(done, candidateOf(done), done.nextRelease, 'me', '2026-01-02').project.baselines.map((b) => b.label)).toEqual(['1.0']);
  });
});
