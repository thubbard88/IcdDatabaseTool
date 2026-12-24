// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checked } from '../src/storage/checked';
import { named, stored } from '../src/storage/names';
import { opened } from '../src/storage/records';
import { PostgresRepository, setUpTables } from '../src/storage/postgresRepository';
import { ConflictError } from '../src/storage/repository';
import { converted } from '../src/storage/records';
import type { StoredProject } from '../src/storage/storedProject';
import { instanceFindings } from '../src/webview/lib/instances/findings';
import { mergeProjects } from '../src/webview/lib/commits';
import { designOfStored, kept } from '../src/storage/records';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { copy, storedSample, threeAdcs } from './instances/fixtures';
import { servers, type Server } from './postgresServer';

/** What supplier libraries store, in PostgreSQL. */
const library = { namespace: 'example-avionics-482137', supplier: 'Example Avionics' };
const origin = (id: string) => ({ id: `other-100001/${id}`, label: '1.2', supplier: 'Other', source: 'ICD-500', hash: 'ab' });
const marked = (d: InstanceDesign): InstanceDesign => {
  const next = copy(d);
  next.definitions[0].revisions[0].origin = origin('ICD-DEF-0142-R1');
  next.interfaces[0].revisions[0].origin = origin('ICD-IFC-0001-R1');
  next.signals[0].libraryIds = ['other-100001/ICD-SIG-0611', 'third-100002/ICD-SIG-0001'];
  next.deviceTypes![0].libraryIds = ['other-100001/ICD-LRU-0500'];
  return next;
};
const whole = (d: InstanceDesign, more = {}) => ({ ...converted(storedSample()), ...copy(d), committed: copy(d), ...more }) as StoredProject;
const read = (p: StoredProject) => named(opened(copy(p)));
const held = (p: StoredProject) => ({ library: p.library, ids: [...p.signals, ...p.deviceTypes!].map((x) => x.libraryIds).filter(Boolean), origins: [...p.definitions, ...p.interfaces].flatMap((x) => x.revisions.map((r) => r.origin?.id)) });

describe.each(servers)('the fields of supplier libraries, on %s', (_name, start) => {
  let server: Server;
  beforeAll(async () => { server = await start(); const c = await server.connect(); await setUpTables(c); c.close(); }, 60_000);
  afterAll(() => server?.stop());
  const repo = (name: string) => checked(new PostgresRepository(name, { connect: () => server.connect(), user: 'me' }));

  it('are there after a save, a load and another save', async () => {
    const p = whole(marked(threeAdcs({ released: false }).d), { library });
    const first = await repo('one').save(p, 'empty');
    const got = (await repo('one').load())!.project;
    expect(held(got)).toEqual(held(p));
    expect(held(got).library).toEqual(library);
    const second = await repo('one').save({ ...got, commitDraft: 'Later' }, first);
    expect(second).not.toBe(first);
    expect(held((await repo('one').load())!.project)).toEqual(held(p));
  }, 60_000);

  it('are there after two people save at the same time, whichever of them comes second', async () => {
    const s = threeAdcs({ released: false });
    for (const [name, ours] of [['ours', true], ['theirs', false]] as const) {
      const base = whole(s.d);
      const revision = await repo(name).save(base, 'empty');
      const [plain, with_] = [whole(s.d, { commitDraft: 'Ben' }), whole(marked(s.d), { library })];
      const [first, second] = ours ? [plain, with_] : [with_, plain];
      await repo(name).save(first, revision);
      const refused = await repo(name).save(second, revision).then(() => expect.fail('It was not refused.'), (e: unknown) => e as ConflictError<StoredProject>);
      expect(refused).toBeInstanceOf(ConflictError);
      const disk = (await repo(name).load())!;
      const { merged, conflicts } = mergeProjects(read(base), read(second), read(disk.project));
      expect(conflicts).toEqual([]);
      await repo(name).save(kept(stored(merged) as never) as never, disk.revision);
      const got = (await repo(name).load())!.project;
      expect(held(got)).toEqual(held(with_));
      expect(got.commitDraft).toBe('Ben');
      expect(instanceFindings(designOfStored(got)).filter((f) => f.level === 'Error')).toEqual([]);
    }
  }, 60_000);
});
