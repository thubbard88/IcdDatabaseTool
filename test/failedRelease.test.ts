// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { checked } from '../src/storage/checked';
import { fromFiles } from '../src/storage/jsonFiles';
import { named, stored } from '../src/storage/names';
import { setUpTables } from '../src/storage/postgresRepository';
import { candidateOf, exportProblem, release } from '../src/webview/lib/baselines';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { changeId } from '../src/webview/lib/diff';
import { embedded, postgresStorage } from './postgresServer';
import { jsonStorage, type AsyncStorage } from './storages';

/** A release is stored by a save like any other. This follows one that fails, from the project it is made of to its export. */
const dir = join(__dirname, 'fixtures/released/0.0.22');
const project = fromFiles(Object.fromEntries(readdirSync(dir).map((n) => [n, readFileSync(join(dir, n), 'utf8')])));

const places: [string, () => Promise<{ at: AsyncStorage; stop: () => Promise<void> }>][] = [
  ['a folder', async () => ({ at: jsonStorage(), stop: async () => {} })],
  ['a database', async () => { const server = await embedded(); const c = await server.connect(); await setUpTables(c); c.close(); return { at: postgresStorage(server), stop: () => server.stop() }; }],
];
it.each(places)('a release that could not be written to %s is not there, and is there once when it is saved again', async (_name, make) => {
  const { at, stop } = await make();
  try {
    await at.put(project);
    const { project: opened, revision } = (await checked(at.open()).load())!;
    const v = named(opened);
    const committed = commitChanges(v, pendingChanges(v).map(changeId), { message: 'Third commit', author: 'Test Engineer', date: '2026-12-04T09:00:00.000Z' });
    const made = release(committed, candidateOf(committed), 'T2', 'Test Engineer', '2026-12-05T09:00:00.000Z');
    expect(made.error).toBeUndefined();
    const before = await at.held();
    await expect(checked(at.openBroken()).save(stored(made.project), revision)).rejects.toThrow('disk full');
    expect(await at.held()).toEqual(before);
    expect((await checked(at.open()).load())!.project.baselines.map((b) => b.label)).not.toContain('T2');

    const r = checked(at.open());
    const again = await r.save(stored(made.project), revision);
    // Saved once more, as after an answer that got lost.
    expect(await r.save(stored(made.project), revision)).toBe(again);
    const back = named((await checked(at.open()).load())!.project);
    expect(back.baselines.filter((b) => b.label === 'T2')).toHaveLength(1);
    expect(back.baselines.find((b) => b.label === 'T1')!.state).toBe('Superseded');
    expect(back.baselines.map(exportProblem).slice(0, 2)).toEqual([undefined, undefined]);
  } finally {
    await at.dispose();
    await stop();
  }
}, 60_000);
