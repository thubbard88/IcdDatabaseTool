// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { labelOf, sameLocation } from '../src/storage/location';
import type { ProjectRepository, Stored } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import { repositoryContract } from './repositoryContract';
import { jsonStorage, memoryStorage } from './storages';
import { checked } from './present';

repositoryContract('JsonRepository', jsonStorage);
repositoryContract('A repository in memory', memoryStorage);

const holding = (project: unknown): ProjectRepository => ({ load: async () => ({ project, revision: 'r' }) as Stored, save: async () => 'r' });

it('brings older data up to date for a backend that does not', async () => {
  const { committed: _c, removedIds: _r, ...rest } = sampleProject();
  const [first, ...others] = rest.realizations;
  const { id: _id, ...frame } = first.frames[0];
  const stored = (await checked(holding({ ...rest, realizations: [{ ...first, frames: [frame] }, ...others], changes: [] })).load())!;
  expect(stored.project.realizations[0].frames[0].id).toBe(`${first.id}-F1`);
  expect(stored.project.removedIds).toEqual({});
  expect(stored.project.committed.signals).toEqual(rest.signals);
  expect(stored.project).not.toHaveProperty('changes');
});

it('names what is missing, and what is not a project at all', async () => {
  const { buses: _b, ...rest } = sampleProject();
  await expect(checked(holding(rest)).load()).rejects.toThrow('The stored project has no "buses".');
  await expect(checked(holding('x')).load()).rejects.toThrow('The stored project: expected an object, found string "x".');
});

it('does not say that a backend watches when it does not', () => {
  expect(checked(holding({})).watch).toBeUndefined();
});

it('tells locations apart by what they are, not by which object says so', () => {
  const a = { kind: 'folder', path: '/a' } as const;
  expect(sameLocation(a, { ...a })).toBe(true);
  expect(sameLocation(a, { ...a, path: '/b' })).toBe(false);
  expect(sameLocation(a, undefined)).toBe(false);
  expect(sameLocation(undefined, undefined)).toBe(true);
  expect(labelOf(a)).toBe('/a');
});

it('storage names nothing of the webview', () => {
  const folder = join(__dirname, '../src/storage');
  expect(readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((n) => n.endsWith('.ts') && /from '[^']*webview/.test(readFileSync(join(folder, n), 'utf8')))).toEqual([]);
});
