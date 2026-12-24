// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checksum } from '../src/model/keys';
import { checked } from '../src/storage/checked';
import { PostgresRepository, setUpTables } from '../src/storage/postgresRepository';
import { SCHEMA } from '../src/storage/postgresTables';
import { converted, designOfStored } from '../src/storage/records';
import type { StoredProject } from '../src/storage/storedProject';
import { setValue } from '../src/webview/lib/instances/installations';
import { reviseFrom } from '../src/webview/lib/instances/revisions';
import { copy, dice, done, giver, randomOld, storedSample, threeAdcs, withConfiguration } from './instances/fixtures';
import { servers, type Server } from './postgresServer';

/** Projects with interfaces and several instances of one definition, in the tables of form 3. */
describe.each(servers)('projects in format 4, on %s', (_name, start) => {
  let server: Server;
  beforeAll(async () => { server = await start(); const c = await server.connect(); await setUpTables(c); c.close(); }, 60_000);
  afterAll(() => server?.stop());
  const repo = (name: string) => checked(new PostgresRepository(name, { connect: () => server.connect(), user: 'me' }));
  const whole = (d: ReturnType<typeof threeAdcs>['d']) => ({ ...converted(storedSample()), ...copy(d), committed: copy(d) }) as StoredProject;
  const ask = (name: string, sql: string) => server.sql(sql.replace(/(from|join) /g, `$1 ${SCHEMA}.`).replace('where', `where project_id = (select id from ${SCHEMA}.projects where name = '${name}') and`));

  it('come out as they went in, and saved again change no row', async () => {
    const projects = [whole(threeAdcs().d), whole(withConfiguration().d), ...[1, 2, 3, 4, 5].map((seed) => { const d = randomOld(dice(seed)); return converted({ ...storedSample(), ...d, committed: copy(d) }); })];
    for (const [i, p] of projects.entries()) {
      const revision = await repo(`p${i}`).save(p, 'empty');
      const got = (await repo(`p${i}`).load())!;
      expect(checksum(got.project), `project ${i}`).toBe(checksum(copy(p)));
      const rows = () => ask(`p${i}`, 'select record, xmin::text as written from messages where true order by record, copy');
      const was = await rows();
      expect(await repo(`p${i}`).save(got.project, revision)).toBe(revision);
      expect(await rows()).toEqual(was);
    }
  }, 60_000);

  it('answer in the views with each LRU that sends, and what it sets for itself', async () => {
    const s = threeAdcs();
    const frame = s.d.realizations.find((r) => r.messageId === s.messages[1])!.frames[0].id;
    const d = done(setValue(s.d, frame, 'address', { address: '0x19F' }));
    await repo('adcs').save(whole(done(reviseFrom(d, s.definition, '1.3', giver(8000)))), 'empty');
    expect(await ask('adcs', "select message_id, count(*)::int as receivers from routing where role = 'S' group by message_id order by 1")).toEqual(s.messages.map((message_id) => ({ message_id, receivers: 2 })));
    expect(await ask('adcs', "select device_name from routing where role = 'P' order by message_id")).toEqual(['ADC-L', 'ADC-C', 'ADC-R'].map((device_name) => ({ device_name })));
    expect((await ask('adcs', 'select address from frames where true order by message_id')).map((x) => x.address)).toEqual(['0x18F', '0x19F', '0x18F']);
    expect(await ask('adcs', 'select distinct name from published_messages where true')).toEqual([{ name: 'AirData_Status' }]);
    expect((await ask('adcs', 'select label, state from definition_revisions where true order by position'))).toEqual([{ label: '1.2', state: 'released' }, { label: '1.3', state: 'working' }]);
    expect(designOfStored((await repo('adcs').load())!.project).interfaces).toHaveLength(1);
  });
});
