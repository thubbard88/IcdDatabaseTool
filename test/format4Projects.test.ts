// @vitest-environment node
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checksum } from '../src/model/keys';
import { checked } from '../src/storage/checked';
import { JsonRepository } from '../src/storage/jsonRepository';
import { converted, designOfStored } from '../src/storage/records';
import type { StoredProject } from '../src/storage/storedProject';
import { toInstances, toMessages } from '../src/webview/lib/instances/form';
import { release } from '../src/webview/lib/instances/revisions';
import type { Baseline, Revision } from '../src/webview/model/types';
import { copy, done, storedSample, threeAdcs } from './instances/fixtures';

/** Whole projects, opened from a folder of an earlier format, saved and opened again. */

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-projects-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

const tree = (under = ''): Record<string, string> => Object.assign({}, ...readdirSync(join(dir, under), { withFileTypes: true }).filter((e) => !e.name.startsWith('.'))
  .map((e) => { const name = under ? `${under}/${e.name}` : e.name; return e.isDirectory() ? tree(name) : { [name]: readFileSync(join(dir, name), 'utf8') }; }));
const repo = () => checked(new JsonRepository(dir));
const FIXTURES = join(__dirname, 'fixtures');
const FOLDERS: [string, string][] = [
  ['the folder from before analog', join(FIXTURES, 'before-analog')],
  ...['sample', 'worked', 'messy'].map((n): [string, string] => [`the ${n} folder of format 1`, join(FIXTURES, 'format1', n)]),
  // A folder of your own, which is only read.
  ...(process.env.ICD_TRY_FOLDER ? [['the folder to try', process.env.ICD_TRY_FOLDER] as [string, string]] : []),
];

describe('a project from an earlier format', () => {
  it.each(FOLDERS)('is the same after it was saved in the format of today: %s', async (_name, from) => {
    cpSync(from, dir, { recursive: true });
    const was = JSON.parse(tree()['changes.json'] ?? '{}') as { history?: Revision[]; baselines?: Baseline[] };
    const opened = (await repo().load())!;
    await repo().save(opened.project, opened.revision);
    const files = tree();
    expect(JSON.parse(files['project.json']).formatVersion).toBe(5);
    expect(Object.keys(files).filter((f) => ['changes.json', 'messages.json', 'devices.json', 'realizations.json', 'routing.json', 'software.json'].includes(f))).toEqual([]);

    const again = (await repo().load())!;
    expect(again.warning).toBeUndefined();
    expect(checksum(again.project)).toBe(checksum(opened.project));
    // And so is the way back to the form of before.
    for (const d of [designOfStored(again.project), again.project.committed]) expect(checksum(toInstances(toMessages(copy(d))))).toBe(checksum(d));

    // Releases to the letter, so their checksums stay right.
    expect(again.project.baselines).toEqual(was.baselines ?? []);
    for (const b of again.project.baselines) if (b.snapshot && b.checksum) expect(checksum(b.snapshot)).toBe(b.checksum);
    // Commits have an ID and parents since format 3, and all else as it was.
    expect(again.project.history.length).toBe((was.history ?? []).length);
    again.project.history.forEach((h, i) => expect(h).toMatchObject(was.history![i]));

    // Saved again, nothing is written.
    await repo().save(again.project, again.revision);
    expect(tree()).toEqual(files);
  });
});

it('takes the marks out of people.json that moved to the files of the records', async () => {
  cpSync(join(FIXTURES, 'before-analog'), dir, { recursive: true });
  const mark = { by: 'Ann', at: '2026-01-02T03:04:05.000Z' };
  writeFileSync(join(dir, 'people.json'), JSON.stringify({ 'roles/ICD-MSG-0142': mark, 'messages/ICD-MSG-0142': mark }));
  const opened = (await repo().load())!;
  await repo().save(opened.project, opened.revision);
  expect(tree()['people.json']).not.toContain('Ann');
  expect(JSON.parse(tree()['messages/ICD-MSG-0142.json']).changed).toMatchObject(mark);
  expect((await repo().load())!.project.lastChanged).toEqual(opened.project.lastChanged);
});

describe('a released revision', () => {
  const start = async (released = true) => {
    const s = threeAdcs({ released });
    await repo().save({ ...converted(storedSample()), ...copy(s.d), committed: copy(s.d) } as StoredProject, 'empty');
    return { s, file: Object.keys(tree()).find((f) => f.startsWith('definitions/') && f.includes('ICD-DEF-'))! };
  };

  it('has a file that no later save writes again', async () => {
    const { file } = await start();
    const text = readFileSync(join(dir, file), 'utf8');
    expect(JSON.parse(text)).toMatchObject({ sum: expect.any(String), revision: { state: 'released' } });
    const { project, revision } = (await repo().load())!;
    const more = copy(project);
    const { released: _released, ...first } = more.definitions[0].revisions[0];
    more.definitions[0].revisions.push({ ...first, id: `${more.definitions[0].id}-R77`, label: '9', state: 'working' });
    more.devices[0].title = 'Another title';
    await repo().save(more, revision);
    expect(readFileSync(join(dir, file), 'utf8')).toBe(text);
  });

  it('cannot be changed or taken away by a save, and the message names it', async () => {
    const { s } = await start();
    const { project, revision } = (await repo().load())!;
    const other = copy(project);
    other.definitions[0].revisions[0].description = 'Changed after release';
    await expect(repo().save(other, revision)).rejects.toThrow(s.definition.split('-R')[0]);
    const less = copy(project);
    less.definitions = [];
    await expect(repo().save(less, revision)).rejects.toThrow(s.definition.split('-R')[0]);
    expect((await repo().load())!.revision).toBe(revision);
  });

  it('is reported when its file was edited by hand', async () => {
    const { file } = await start();
    writeFileSync(join(dir, file), readFileSync(join(dir, file), 'utf8').replace('"name": "AirData_Status"', '"name": "AirData_Other"'));
    expect((await repo().load())!.warning).toContain(file);
  });

  it('is sealed when it is released later', async () => {
    const { s } = await start(false);
    const { project, revision } = (await repo().load())!;
    const d = done(release(designOfStored(project), s.definition, 'A. Reviewer', '2026-12-24'));
    await repo().save({ ...project, ...d, committed: copy(d) } as StoredProject, revision);
    const sealed = Object.values(tree()).map((t) => JSON.parse(t)).filter((x) => x.sum && x.revision);
    expect(sealed.map((x) => x.revision.id)).toEqual([s.definition, s.definition]);
    expect((await repo().load())!.warning).toBeUndefined();
  });
});
